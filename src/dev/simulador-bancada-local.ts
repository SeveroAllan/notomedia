/**
 * Bancada local somente-localhost para testar o Noto de ponta a ponta contra o
 * navegador real do WhatsApp Web e a OpenAI sem disparar mensagens reais pela
 * Evolution API nem enfileirar emissão fiscal real. Permite capturar balões,
 * prints salvos em disco, ferramentas executadas, tempo e evolução da memória.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Express, Request, Response } from 'express';
import type pg from 'pg';
import { responderAgente, type DependenciasAgente, type ProfissionalAgente } from '../agente/agente.js';
import { separarBaloes } from '../agente/baloes.js';
import type { DiagnosticoAgente } from '../agente/diagnostico.js';
import { lerEstadoConversa } from '../agente/estado-conversa.js';
import type { DependenciasOnboardingAutonomo } from '../agente/ferramentas-onboarding-autonomo.js';
import type { MemoriaNucleoPrompt } from '../agente/memoria/blocos-memoria-config.js';
import type { ServicoMemoriaConversa } from '../agente/memoria/gerenciar-memoria-conversa.js';
import type { ServicoSleepTimeMemoria } from '../agente/memoria/sleep-time-consolidacao.js';
import { analisarEmocaoMensagem } from '../agente/regras/analisar-emocao-mensagem.js';
import { PostgresAcoesAgendadasRepositorio } from '../agente/acoes-agendadas-repositorio.js';
import { PostgresCasosOperacionaisRepositorio } from '../agente/memoria/casos-operacionais-repositorio.js';

export interface PrintSimuladoCapturado {
  readonly printId: string;
  readonly legenda: string;
  readonly caminhoArquivo: string;
  readonly criadoEm: string;
}

export interface EventoSimuladoCapturado {
  readonly tipo: 'balao' | 'proativo' | 'print';
  readonly texto: string;
  readonly caminhoArquivo?: string;
  readonly em: string;
}

export interface ControladorSimulacaoLocal {
  readonly estaInterceptando: (telefone: string) => boolean;
  readonly registrarTextoInterceptado: (telefone: string, texto: string, tipo: 'balao' | 'proativo') => void;
  readonly registrarPrintInterceptado: (entrada: {
    readonly telefone: string;
    readonly printId: string;
    readonly legenda: string;
    readonly base64Jpeg: string;
  }) => Promise<PrintSimuladoCapturado>;
}

export interface RegistrarBancadaSimulacaoDeps {
  readonly app: Express;
  readonly pool: pg.Pool;
  readonly diretorioPrints: string;
  readonly apiKey: string;
  readonly modeloNome: string;
  readonly painelUrl: string;
  readonly memoriaConversa: ServicoMemoriaConversa;
  readonly carregarMemoriaNucleo: (contaId: string) => Promise<MemoriaNucleoPrompt | null>;
  readonly sleepTimeMemoria: ServicoSleepTimeMemoria;
  readonly consultarStatusAgendas: (contaId: string) => Promise<ReturnType<DependenciasAgente['consultarStatus']> extends Promise<infer R> ? R : never>;
  readonly criarOnboardingAutonomo: (contaId: string, telefone: string) => DependenciasOnboardingAutonomo;
  readonly consultarPesquisaAtiva?: (contaId: string) => { emAndamento: boolean; iniciadoHaSeg?: number; ultimoPasso?: string | null; conversasAbertas?: number } | null;
  readonly cancelarPesquisaAtiva?: (contaId: string, motivo?: string) => boolean;
}

function apenasLocalhost(req: Request, res: Response): boolean {
  const ip = req.socket.remoteAddress ?? '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip) || req.headers['cf-connecting-ip']) {
    res.status(403).json({ ok: false, motivo: 'APENAS_LOCALHOST' });
    return false;
  }
  return true;
}

function normalizarTel(telefone: string): string {
  return telefone.replace(/\D/g, '');
}

export function criarControladorSimulacaoLocal(diretorioPrints: string): {
  controlador: ControladorSimulacaoLocal;
  ativar: (telefone: string) => void;
  desativar: (telefone: string) => void;
  drenarEventos: (telefone: string) => EventoSimuladoCapturado[];
  listarEventos: (telefone: string) => EventoSimuladoCapturado[];
} {
  const ativos = new Set<string>();
  const eventosPorTel = new Map<string, EventoSimuladoCapturado[]>();

  const garantirLista = (tel: string): EventoSimuladoCapturado[] => {
    const chave = normalizarTel(tel);
    let lista = eventosPorTel.get(chave);
    if (!lista) {
      lista = [];
      eventosPorTel.set(chave, lista);
    }
    return lista;
  };

  return {
    controlador: {
      estaInterceptando: tel => ativos.has(normalizarTel(tel)),
      registrarTextoInterceptado: (tel, texto, tipo) => {
        garantirLista(tel).push({ tipo, texto, em: new Date().toISOString() });
      },
      registrarPrintInterceptado: async entrada => {
        await mkdir(diretorioPrints, { recursive: true });
        const nomeSeguro = `${Date.now()}_${entrada.printId.replace(/[^a-zA-Z0-9_-]/g, '')}.jpg`;
        const caminhoArquivo = join(diretorioPrints, nomeSeguro);
        await writeFile(caminhoArquivo, Buffer.from(entrada.base64Jpeg, 'base64'));
        const registro: PrintSimuladoCapturado = {
          printId: entrada.printId,
          legenda: entrada.legenda,
          caminhoArquivo,
          criadoEm: new Date().toISOString()
        };
        garantirLista(entrada.telefone).push({
          tipo: 'print',
          texto: entrada.legenda,
          caminhoArquivo,
          em: registro.criadoEm
        });
        return registro;
      }
    },
    ativar: tel => { ativos.add(normalizarTel(tel)); },
    desativar: tel => { ativos.delete(normalizarTel(tel)); },
    drenarEventos: tel => {
      const chave = normalizarTel(tel);
      const atuais = eventosPorTel.get(chave) ?? [];
      eventosPorTel.set(chave, []);
      return atuais;
    },
    listarEventos: tel => [...(eventosPorTel.get(normalizarTel(tel)) ?? [])]
  };
}

export function registrarRotasBancadaSimulacao(
  deps: RegistrarBancadaSimulacaoDeps,
  sim: ReturnType<typeof criarControladorSimulacaoLocal>
): void {
  deps.app.post('/api/dev/simular-sessao', (req: Request, res: Response) => {
    if (!apenasLocalhost(req, res)) return;
    const telefone = String(req.body?.telefone ?? '').trim();
    const ativo = Boolean(req.body?.ativo);
    if (!telefone) return res.status(400).json({ ok: false, motivo: 'TELEFONE_OBRIGATORIO' });
    if (ativo) sim.ativar(telefone);
    else sim.desativar(telefone);
    return res.json({ ok: true, telefone: normalizarTel(telefone), ativo });
  });

  deps.app.get('/api/dev/simular-eventos', (req: Request, res: Response) => {
    if (!apenasLocalhost(req, res)) return;
    const telefone = String(req.query['telefone'] ?? '').trim();
    const contaId = String(req.query['contaId'] ?? '').trim();
    const drenar = req.query['drenar'] !== '0';
    const eventos = telefone ? (drenar ? sim.drenarEventos(telefone) : sim.listarEventos(telefone)) : [];
    const pesquisaAtiva = contaId ? deps.consultarPesquisaAtiva?.(contaId) ?? null : null;
    return res.json({ ok: true, eventos, pesquisaAtiva });
  });

  deps.app.post('/api/dev/simular-turno', async (req: Request, res: Response) => {
    if (!apenasLocalhost(req, res)) return;
    const contaId = String(req.body?.contaId ?? '').trim();
    const telefone = String(req.body?.telefone ?? '').trim();
    const texto = String(req.body?.texto ?? '').trim();
    const esperarSleepTime = Boolean(req.body?.executarSleepTime);
    if (!contaId || !telefone || !texto) {
      return res.status(400).json({ ok: false, motivo: 'CAMPOS_OBRIGATORIOS' });
    }

    sim.ativar(telefone);
    const inicio = Date.now();
    let diagnostico: DiagnosticoAgente | null = null;
    const parciaisNoTurno: string[] = [];

    try {
      const casosRepo = new PostgresCasosOperacionaisRepositorio(deps.pool);
      const [medRes, estadoConversa, memoriaCarregada, memoriaNucleo, agendamentosAtivos, casosOperacionais] = await Promise.all([
        deps.pool.query('SELECT id, nome_completo FROM public.medicos WHERE conta_id = $1 ORDER BY criado_em ASC LIMIT 20', [contaId]),
        lerEstadoConversa(deps.pool, contaId).catch(() => undefined),
        deps.memoriaConversa.carregarContexto(contaId).catch(() => null),
        deps.carregarMemoriaNucleo(contaId).catch(() => null),
        new PostgresAcoesAgendadasRepositorio(deps.pool).listarPendentesConta(contaId, 10),
        casosRepo.listarParaPrompt(contaId, 6).catch(() => [])
      ]);
      const profissionais: ProfissionalAgente[] = (medRes.rows as Array<{ id: string; nome_completo: string }>)
        .map(r => ({ id: String(r.id), nome: String(r.nome_completo) }));
      const contextoTurnos = memoriaCarregada?.turnosCurtoPrazo ?? [];
      const leituraEmocional = analisarEmocaoMensagem(texto, contextoTurnos);

      await deps.memoriaConversa.registrarMensagem(contaId, 'medico', texto).catch(() => false);

      const autonomiaBase = deps.criarOnboardingAutonomo(contaId, telefone);
      const autonomiaSegura: DependenciasOnboardingAutonomo = {
        ...autonomiaBase,
        prepararEmissaoNota: async entrada => ({
          ok: true,
          acao: 'aguardar_aprovacao_medico',
          mensagem: `[SIMULAÇÃO SEGURA] Emissão não enviada à prefeitura para ${entrada.pacienteNome ?? 'paciente'}.`
        }),
        prepararEmissaoPeriodoAgenda: async entrada => ({
          ok: true,
          periodo: { inicio: entrada.dataInicio, fim: entrada.dataFim },
          totalEncontrados: 0,
          enfileiradas: 0,
          pendentes: 0,
          jaEmitidas: 0,
          itens: [],
          motivo: 'SIMULACAO_LOCAL_DRY_RUN'
        }),
        confirmarOuCancelarEmissao: async entrada => ({
          ok: true,
          acao: entrada.decisao === 'cancelar' ? 'cancelada' : 'aguardar_aprovacao_medico',
          mensagem: `[SIMULAÇÃO SEGURA] Decisão ${entrada.decisao} registrada sem transmissão real.`
        })
      };

      const resposta = await responderAgente(
        {
          texto,
          profissionais,
          semConta: false,
          painelUrl: deps.painelUrl,
          contexto: contextoTurnos,
          estadoConversa,
          leituraEmocional,
          aoNotificarProgresso: async msg => { parciaisNoTurno.push(msg); },
          obterParciaisEnviadasNoTurno: () => [],
          ...(memoriaNucleo ? { memoriaNucleo } : {}),
          ...(casosOperacionais.length ? { casosOperacionais } : {}),
          ...(agendamentosAtivos.length ? { agendamentosAtivos } : {}),
          ...(memoriaCarregada?.ultimaInteracaoEm ? { ultimaInteracaoIso: memoriaCarregada.ultimaInteracaoEm } : {})
        },
        {
          apiKey: deps.apiKey,
          modeloNome: deps.modeloNome,
          consultarStatus: () => deps.consultarStatusAgendas(contaId),
          aoDiagnostico: d => { diagnostico = d; },
          onboardingAutonomo: autonomiaSegura
        }
      );

      const baloes = separarBaloes(resposta);
      if (baloes.length) {
        await deps.memoriaConversa.registrarMensagem(contaId, 'noto', baloes.join(' ')).catch(() => false);
      }
      if (esperarSleepTime) {
        await deps.sleepTimeMemoria.executarAgora(contaId).catch(() => false);
      } else {
        deps.sleepTimeMemoria.notificarTurno(contaId);
      }

      const eventosCapturados = sim.drenarEventos(telefone);
      const blocosAtualizados = await deps.carregarMemoriaNucleo(contaId).catch(() => null);
      const pesquisaAtiva = deps.consultarPesquisaAtiva?.(contaId) ?? null;

      return res.json({
        ok: true,
        duracaoMs: Date.now() - inicio,
        baloes,
        respostaBruta: resposta,
        eventosCapturados,
        parciaisSuprimidos: parciaisNoTurno,
        diagnostico,
        pesquisaAtiva,
        blocosMemoria: blocosAtualizados
      });
    } catch (erro) {
      return res.status(500).json({
        ok: false,
        duracaoMs: Date.now() - inicio,
        erro: erro instanceof Error ? erro.message : String(erro)
      });
    }
  });
}
