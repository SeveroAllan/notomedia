/**
 * Emissor não-bloqueante de eventos NDJSON para o Mapa Visual do Harness (`pecaId`).
 * Fica isolado em um módulo sem dependências de banco, Express ou provedores para
 * que qualquer peça de `src/agente` possa usar `instrumentar` sem criar ciclos.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export type TipoEventoMapaHarness = 'inicio' | 'fim' | 'erro' | 'ferramenta' | 'decisao';

export interface TokensEventoMapaHarness {
  readonly entrada: number;
  readonly saida: number;
}

export interface EventoMapaHarness {
  readonly id: string;
  readonly execucao: string;
  readonly turno: number;
  readonly pecaId: string;
  readonly tipo: TipoEventoMapaHarness;
  readonly de?: string;
  readonly ts: string;
  readonly duracaoMs?: number;
  readonly entrada?: unknown;
  readonly saida?: unknown;
  readonly tokens?: TokensEventoMapaHarness;
  readonly erro?: string;
  readonly truncado: boolean;
}

export interface ContextoExecucaoHarness {
  readonly execucao: string;
  readonly turno: number;
  ultimaPeca?: string;
}

export interface OpcoesInstrumentarHarness<TArgs extends unknown[], TResult> {
  readonly tipo?: 'padrao' | 'ferramenta' | 'decisao';
  readonly resumirEntrada?: (...args: TArgs) => unknown;
  readonly resumirSaida?: (resultado: Awaited<TResult>) => unknown;
  readonly extrairTokens?: (resultado: Awaited<TResult>) => TokensEventoMapaHarness | undefined;
}

export interface ConfigEmissorHarness {
  readonly diretorioEventos?: string | null;
  readonly coletorUrl?: string | null;
  readonly payloadsAtivos?: boolean;
  readonly maxArquivosExecucao?: number;
  readonly coletorToken?: string | null;
}

const LIMITE_CAMPO_BYTES = 8 * 1024;
const MAX_EXECUCOES_RETIDAS = 200;
const CHAVES_SENSIVEIS =
  /^(?:senha|password|token|api[_-]?key|secret|authorization|cookie|private[_-]?key|pfx|passphrase|nvapi|openai|jwt|refresh[_-]?token)$/i;

const PADROES_SEGREDO: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._\-+/=]{8,}/gi,
  /\b(?:sk-[A-Za-z0-9_-]{16,}|nvapi-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,})\b/g,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g,
  /(?:\+?55\s?)?(?:\(?\d{2}\)?[\s.-]?)?9?\d{4}[-\s.]?\d{4}\b|\b55\d{10,11}(?:@s\.whatsapp\.net|@lid)?\b/g,
  /(?:postgres(?:ql)?|redis|https?):\/\/[^\s:"'@]+:[^\s@]+@[^\s"']+/gi,
  /(?<![A-Za-z0-9_/-])[A-Za-z0-9+/]{44,}={0,2}(?![A-Za-z0-9_/-])/g
];

const contextoAsync = new AsyncLocalStorage<ContextoExecucaoHarness>();
let sequenciaEvento = 0;
let sequenciaExecucao = 0;
let totalErrosInternos = 0;
let configuracaoManual: ConfigEmissorHarness | null = null;

const filaEscrita: EventoMapaHarness[] = [];
let drenandoFila = false;
let contadorPodas = 0;

function ehAmbienteTesteSemOverrides(): boolean {
  if (configuracaoManual) return false;
  if (process.env['HARNESS_MAP_FORCAR_GRAVACAO'] === '1') return false;
  return process.env['NODE_ENV'] === 'test' || process.env['VITEST'] === 'true';
}

function resolverPayloadsAtivos(): boolean {
  if (configuracaoManual && configuracaoManual.payloadsAtivos !== undefined) {
    return configuracaoManual.payloadsAtivos;
  }
  const flag = (process.env['HARNESS_MAP_PAYLOADS'] ?? '').trim().toLowerCase();
  return flag !== 'off' && flag !== '0' && flag !== 'false';
}

function resolverDiretorioEventos(): string | null {
  if (ehAmbienteTesteSemOverrides()) return null;
  if (configuracaoManual && configuracaoManual.diretorioEventos !== undefined) {
    return configuracaoManual.diretorioEventos;
  }
  const envDir = process.env['HARNESS_MAP_LOG_DIR']?.trim();
  if (envDir === 'off') return null;
  return envDir ? resolve(envDir) : resolve(process.cwd(), '.harness-eventos');
}

function resolverColetorUrl(): string | null {
  if (ehAmbienteTesteSemOverrides()) return null;
  if (configuracaoManual && configuracaoManual.coletorUrl !== undefined) {
    return configuracaoManual.coletorUrl;
  }
  const url = process.env['HARNESS_MAP_COLLECTOR_URL']?.trim();
  if (url === 'off') return null;
  return url || 'http://127.0.0.1:4321/eventos';
}

export function configurarEmissorHarness(config: ConfigEmissorHarness | null): void {
  configuracaoManual = config;
}

export function obterErrosInternosEmissorHarness(): number {
  return totalErrosInternos;
}

export function resetarEmissorHarnessParaTeste(): void {
  configuracaoManual = null;
  totalErrosInternos = 0;
  filaEscrita.length = 0;
  drenandoFila = false;
  sequenciaEvento = 0;
}

export function redigirTextoSensivel(texto: string): string {
  let limpo = texto;
  for (const padrao of PADROES_SEGREDO) {
    padrao.lastIndex = 0;
    limpo = limpo.replace(padrao, '▮▮▮');
  }
  return limpo;
}

export function sanitizarValorEvento(
  valor: unknown,
  profundidade = 0,
  vistos = new WeakSet<object>()
): unknown {
  if (valor === null || valor === undefined) return valor;
  if (typeof valor === 'string') return redigirTextoSensivel(valor);
  if (typeof valor === 'number' || typeof valor === 'boolean') return valor;
  if (typeof valor === 'bigint') return valor.toString();
  if (typeof valor === 'function') return '[Função]';
  if (valor instanceof Date) return valor.toISOString();
  if (valor instanceof Error) {
    return { nome: valor.name, mensagem: redigirTextoSensivel(valor.message) };
  }
  if (Buffer.isBuffer(valor)) return `[Buffer ${valor.byteLength}B]`;
  if (profundidade >= 4) return '[Recorte]';
  if (typeof valor !== 'object') return String(valor);
  if (vistos.has(valor)) return '[Circular]';
  vistos.add(valor);

  if (Array.isArray(valor)) {
    return valor.slice(0, 30).map(item => sanitizarValorEvento(item, profundidade + 1, vistos));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(valor as Record<string, unknown>).slice(0, 40)) {
    out[k] = CHAVES_SENSIVEIS.test(k) ? '▮▮▮' : sanitizarValorEvento(v, profundidade + 1, vistos);
  }
  return out;
}

function limitarTamanhoCampo(valor: unknown): { readonly valor: unknown; readonly truncado: boolean } {
  if (valor === undefined) return { valor: undefined, truncado: false };
  const sanitizado = sanitizarValorEvento(valor);
  let json = '';
  try {
    json = JSON.stringify(sanitizado) ?? '';
  } catch {
    return { valor: '[Inserializável]', truncado: true };
  }
  if (Buffer.byteLength(json, 'utf8') <= LIMITE_CAMPO_BYTES) {
    return { valor: sanitizado, truncado: false };
  }
  const corte = json.slice(0, LIMITE_CAMPO_BYTES - 48);
  return {
    valor: `${corte}...[TRUNCADO:${Buffer.byteLength(json, 'utf8')}B]`,
    truncado: true
  };
}

function gerarIdExecucao(): string {
  const agora = new Date();
  const data = agora.toISOString().slice(0, 10);
  sequenciaExecucao += 1;
  return `exec-${data}-${String(sequenciaExecucao).padStart(4, '0')}`;
}

export function executarNoContextoHarness<T>(
  opcoes: { readonly execucao?: string; readonly turno?: number; readonly pecaInicial?: string },
  fn: () => T
): T {
  const atual = contextoAsync.getStore();
  const ctx: ContextoExecucaoHarness = {
    execucao: opcoes.execucao?.trim() || atual?.execucao || gerarIdExecucao(),
    turno: opcoes.turno ?? atual?.turno ?? 1,
    ultimaPeca: opcoes.pecaInicial ?? atual?.ultimaPeca
  };
  return contextoAsync.run(ctx, fn);
}

export function obterContextoHarnessAtual(): ContextoExecucaoHarness | undefined {
  return contextoAsync.getStore();
}

async function podarArquivosAntigos(diretorio: string, limite: number): Promise<void> {
  const arquivos = (await readdir(diretorio))
    .filter(nome => nome.endsWith('.ndjson'))
    .sort();
  if (arquivos.length <= limite) return;
  const remover = arquivos.slice(0, arquivos.length - limite);
  await Promise.all(remover.map(nome => unlink(join(diretorio, nome)).catch(() => undefined)));
}

async function despacharEventoUnico(ev: EventoMapaHarness): Promise<void> {
  const dir = resolverDiretorioEventos();
  const url = resolverColetorUrl();
  const limiteArquivos = configuracaoManual?.maxArquivosExecucao ?? MAX_EXECUCOES_RETIDAS;

  if (dir) {
    await mkdir(dir, { recursive: true });
    const seguroExec = ev.execucao.replace(/[^A-Za-z0-9._-]/g, '_');
    await appendFile(join(dir, `${seguroExec}.ndjson`), `${JSON.stringify(ev)}\n`, 'utf8');
    contadorPodas += 1;
    if (contadorPodas % 50 === 0) {
      await podarArquivosAntigos(dir, limiteArquivos);
    }
  }

  if (url) {
    const token = configuracaoManual?.coletorToken ?? process.env['HARNESS_MAP_COLLECTOR_TOKEN']?.trim();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['X-Harness-Token'] = token;
    await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(ev),
      signal: AbortSignal.timeout(400)
    });
  }
}

async function drenarFilaEventos(): Promise<void> {
  if (drenandoFila) return;
  drenandoFila = true;
  try {
    while (filaEscrita.length > 0) {
      const lote = filaEscrita.splice(0, 20);
      for (const ev of lote) {
        try {
          await despacharEventoUnico(ev);
        } catch {
          totalErrosInternos += 1;
        }
      }
    }
  } finally {
    drenandoFila = false;
    if (filaEscrita.length > 0) {
      void drenarFilaEventos();
    }
  }
}

export async function descarregarEventosHarness(): Promise<void> {
  while (drenandoFila || filaEscrita.length > 0) {
    await drenarFilaEventos();
    await new Promise(resolveTimeout => setTimeout(resolveTimeout, 10));
  }
}

export function emitirEventoMapaHarness(entrada: {
  readonly pecaId: string;
  readonly tipo: TipoEventoMapaHarness;
  readonly de?: string;
  readonly duracaoMs?: number;
  readonly entrada?: unknown;
  readonly saida?: unknown;
  readonly tokens?: TokensEventoMapaHarness;
  readonly erro?: string;
  readonly execucao?: string;
  readonly turno?: number;
}): EventoMapaHarness | null {
  try {
    const ctx = contextoAsync.getStore();
    sequenciaEvento += 1;
    const payloads = resolverPayloadsAtivos();
    const entLim = payloads ? limitarTamanhoCampo(entrada.entrada) : { valor: undefined, truncado: false };
    const saiLim = payloads ? limitarTamanhoCampo(entrada.saida) : { valor: undefined, truncado: false };
    const deResolvido = entrada.de ?? (ctx?.ultimaPeca && ctx.ultimaPeca !== entrada.pecaId ? ctx.ultimaPeca : undefined);

    if (ctx) {
      ctx.ultimaPeca = entrada.pecaId;
    }

    const registro: EventoMapaHarness = {
      id: `ev-${String(sequenciaEvento).padStart(6, '0')}`,
      execucao: entrada.execucao ?? ctx?.execucao ?? 'exec-avulsa',
      turno: entrada.turno ?? ctx?.turno ?? 1,
      pecaId: entrada.pecaId,
      tipo: entrada.tipo,
      ...(deResolvido ? { de: deResolvido } : {}),
      ts: new Date().toISOString(),
      ...(typeof entrada.duracaoMs === 'number' ? { duracaoMs: Math.max(0, Math.round(entrada.duracaoMs)) } : {}),
      ...(entLim.valor !== undefined ? { entrada: entLim.valor } : {}),
      ...(saiLim.valor !== undefined ? { saida: saiLim.valor } : {}),
      ...(entrada.tokens ? { tokens: entrada.tokens } : {}),
      ...(entrada.erro ? { erro: redigirTextoSensivel(entrada.erro) } : {}),
      truncado: entLim.truncado || saiLim.truncado
    };

    if (resolverDiretorioEventos() !== null || resolverColetorUrl() !== null) {
      filaEscrita.push(registro);
      queueMicrotask(() => {
        void drenarFilaEventos();
      });
    }
    return registro;
  } catch {
    totalErrosInternos += 1;
    return null;
  }
}

function finalizarSucesso<TArgs extends unknown[], TResult>(
  pecaId: string,
  inicioMs: number,
  resultado: Awaited<TResult>,
  opcoes?: OpcoesInstrumentarHarness<TArgs, TResult>
): Awaited<TResult> {
  const tipoFinal: TipoEventoMapaHarness =
    opcoes?.tipo === 'ferramenta' ? 'ferramenta' : opcoes?.tipo === 'decisao' ? 'decisao' : 'fim';
  emitirEventoMapaHarness({
    pecaId,
    tipo: tipoFinal,
    duracaoMs: Date.now() - inicioMs,
    saida: opcoes?.resumirSaida ? opcoes.resumirSaida(resultado) : resultado,
    tokens: opcoes?.extrairTokens ? opcoes.extrairTokens(resultado) : undefined
  });
  return resultado;
}

function registrarErroPeca(pecaId: string, inicioMs: number, erro: unknown): never {
  const mensagem = erro instanceof Error ? erro.message : String(erro);
  emitirEventoMapaHarness({
    pecaId,
    tipo: 'erro',
    duracaoMs: Date.now() - inicioMs,
    erro: mensagem
  });
  throw erro;
}

/**
 * Envolve qualquer função de peça do harness com eventos `inicio`, `fim`/`ferramenta`/`decisao`
 * e `erro`, mantendo assinatura, contexto `AsyncLocalStorage` e retorno idênticos.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function instrumentar<TFn extends (...args: any[]) => any>(
  pecaId: string,
  funcao: TFn,
  opcoes?: OpcoesInstrumentarHarness<Parameters<NoInfer<TFn>>, ReturnType<NoInfer<TFn>>>
): TFn {
  const envolvida = function (this: unknown, ...args: Parameters<TFn>): ReturnType<TFn> {
    const inicioMs = Date.now();
    const entrada = opcoes?.resumirEntrada
      ? opcoes.resumirEntrada(...args)
      : args.length === 1
        ? args[0]
        : args.length > 1
          ? args
          : undefined;
    emitirEventoMapaHarness({ pecaId, tipo: 'inicio', entrada });

    try {
      const retorno = funcao.apply(this, args);
      if (retorno && typeof (retorno as Promise<unknown>).then === 'function') {
        return (retorno as Promise<unknown>).then(
          resolvido => finalizarSucesso(pecaId, inicioMs, resolvido as Awaited<ReturnType<TFn>>, opcoes),
          erro => registrarErroPeca(pecaId, inicioMs, erro)
        ) as ReturnType<TFn>;
      }
      return finalizarSucesso(pecaId, inicioMs, retorno as Awaited<ReturnType<TFn>>, opcoes) as ReturnType<TFn>;
    } catch (erro) {
      return registrarErroPeca(pecaId, inicioMs, erro);
    }
  };
  return envolvida as TFn;
}
