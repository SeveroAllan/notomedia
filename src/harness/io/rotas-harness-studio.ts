/**
 * Roteador HTTP do Harness Studio: expõe a interface React-Flow-style (`/studio`),
 * stream SSE por thread, execução manual para testes rápidos com NVIDIA Ultra
 * e endpoint de webhook ligado ao container Evolution Docker.
 */

import { montarPainelProativo } from '../regras/painel-proativo.js';
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import { fileURLToPath } from 'node:url';
import { RepositorioPedidosGrafo } from './pedidos-grafo-studio.js';
import type { BufferBaloesWhatsapp } from './buffer-baloes-whatsapp.js';
import type { CheckpointerHarness } from './checkpointer-harness.js';
import {
  configurarWebhookEvolutionDocker,
  extrairBalaoWebhookEvolution,
  extrairPresencaWebhookEvolution,
  listarInstanciasEvolutionDocker,
  type PortaCanalEvolution
} from './adaptador-evolution-docker.js';
import {
  GrafoCustomizadoSchema,
  RepositorioGrafoStudio
} from './repositorio-grafo-studio.js';
import { lerArquivosDaEtapa } from './leitor-arquivos-etapa.js';
import { executarHarnessFluxo, type DependenciasExecutarHarness } from '../fluxos/executar-harness-fluxo.js';
import type { TurnoEntrada } from '../regras/harness-schemas.js';
import { autorizarRemetente } from '../regras/guardrails-entrada.js';
import { CENARIOS, resumirTaxas, rodarBateriaPlanner, type ResultadoCenarioBateria, type TaxaCenario } from '../avaliacao/bateria-planner.js';

export interface DependenciasRotasHarnessStudio {
  readonly checkpointer: CheckpointerHarness;
  readonly bufferBaloes: BufferBaloesWhatsapp;
  readonly depsFluxo: Omit<DependenciasExecutarHarness, 'checkpointer'>;
  readonly canalEvolution?: PortaCanalEvolution;
  readonly evolutionUrlBase?: string;
  readonly evolutionApiKey?: string;
  readonly portaStudio?: number;
}

function responderJson(res: http.ServerResponse, status: number, corpo: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(corpo));
}

function lerBodyJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw) as Record<string, unknown>);
      } catch {
        reject(new Error('JSON inválido no corpo da requisição.'));
      }
    });
    req.on('error', reject);
  });
}

let estadoBateria: { rodando: boolean; iniciado_em?: string; finalizado_em?: string; erro?: string; resultados: ResultadoCenarioBateria[]; taxas?: TaxaCenario[] } = {
  rodando: false,
  resultados: []
};

export function criarManipuladorRotasHarnessStudio(deps: DependenciasRotasHarnessStudio) {
  const htmlPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'studio', 'studio-harness.html');
  const repoGrafo = new RepositorioGrafoStudio();
  const repoPedidos = new RepositorioPedidosGrafo();

  return async function tratarRequisicao(req: http.IncomingMessage, res: http.ServerResponse): Promise<boolean> {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const metodo = req.method || 'GET';

    if (metodo === 'GET' && (url.pathname === '/' || url.pathname === '/studio')) {
      const html = fs.readFileSync(htmlPath, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return true;
    }

    if (metodo === 'GET' && url.pathname === '/api/harness/graph') {
      responderJson(res, 200, { ...repoGrafo.carregar(), fonte: 'regras/topologia-harness.ts' });
      return true;
    }

    const matchArquivosEtapa = /^\/api\/harness\/etapas\/([^/]+)\/arquivos$/.exec(url.pathname);
    if (metodo === 'GET' && matchArquivosEtapa) {
      const nodeId = decodeURIComponent(matchArquivosEtapa[1]!);
      responderJson(res, 200, { node_id: nodeId, arquivos: lerArquivosDaEtapa(nodeId) });
      return true;
    }

    if (metodo === 'POST' && url.pathname === '/api/harness/graph/posicoes') {
      const body = await lerBodyJson(req);
      const bruto = (body['posicoes'] ?? {}) as Record<string, { x?: unknown; y?: unknown }>;
      const posicoes: Record<string, { x: number; y: number }> = {};
      for (const [id, v] of Object.entries(bruto)) if (typeof v?.x === 'number' && typeof v?.y === 'number') posicoes[id] = { x: v.x, y: v.y };
      repoGrafo.salvarPosicoes(posicoes);
      responderJson(res, 200, { ok: true });
      return true;
    }

    if (metodo === 'GET' && url.pathname === '/api/harness/graph/pedidos') {
      responderJson(res, 200, { ok: true, pedidos: repoPedidos.listar() });
      return true;
    }

    const matchPedido = /^\/api\/harness\/graph\/pedidos\/([^/]+)$/.exec(url.pathname);
    if (metodo === 'GET' && matchPedido) {
      const achado = repoPedidos.obter(decodeURIComponent(matchPedido[1]!));
      if (!achado) { responderJson(res, 404, { ok: false, erro: 'Pedido não encontrado.' }); return true; }
      responderJson(res, 200, { ok: true, ...achado });
      return true;
    }

    if (metodo === 'POST' && url.pathname === '/api/harness/graph/pedidos') {
      const body = await lerBodyJson(req);
      try {
        const pedido = repoPedidos.criar({ mudancas: body['mudancas'] });
        responderJson(res, 200, { ok: true, pedido });
      } catch (e) {
        responderJson(res, 400, { ok: false, erro: 'Cada mudança precisa de "por que" e "o que significa" (mín. 3 caracteres) e dados válidos.' });
      }
      return true;
    }

    if (metodo === 'POST' && url.pathname === '/api/harness/graph/salvar') {
      const body = await lerBodyJson(req);
      const motivo = String(body['motivo'] || '').trim();
      if (!motivo) {
        responderJson(res, 400, { ok: false, erro: 'Informe o motivo ("por quê?") dessa alteração.' });
        return true;
      }
      const grafo = GrafoCustomizadoSchema.parse(body['grafo']);
      const salvo = repoGrafo.salvar(grafo, motivo);
      responderJson(res, 200, { ok: true, ...salvo });
      return true;
    }

    if (metodo === 'GET' && url.pathname === '/api/harness/bateria/cenarios') {
      responderJson(res, 200, { ok: true, cenarios: CENARIOS.map(c => ({ id: c.id, titulo: c.titulo, turnos: c.turnos.length })) });
      return true;
    }

    if (metodo === 'GET' && url.pathname === '/api/harness/bateria/resultado') {
      responderJson(res, 200, { ok: true, ...estadoBateria });
      return true;
    }

    if (metodo === 'POST' && url.pathname === '/api/harness/bateria/planner') {
      if (estadoBateria.rodando) {
        responderJson(res, 409, { ok: false, erro: 'Bateria já em execução.' });
        return true;
      }
      const body = await lerBodyJson(req);
      const ids = Array.isArray(body['cenarios']) ? (body['cenarios'] as unknown[]).map(String) : [];
      estadoBateria = { rodando: true, iniciado_em: new Date().toISOString(), resultados: [] };
      void rodarBateriaPlanner(
        {
          modelo: deps.depsFluxo.modelo,
          plannerMd: deps.depsFluxo.prompts.plannerMd,
          modeloNome: deps.depsFluxo.modeloPlannerExecutor ?? 'nvidia/nemotron-3-ultra-550b-a55b',
          checkpointer: deps.checkpointer
        },
        ids,
        2,
        Math.min(10, Math.max(1, Number(body['repeticoes']) || 1))
      )
        .then(resultados => {
          estadoBateria = { rodando: false, iniciado_em: estadoBateria.iniciado_em, finalizado_em: new Date().toISOString(), resultados, taxas: resumirTaxas(resultados) };
        })
        .catch(erro => {
          estadoBateria = { rodando: false, iniciado_em: estadoBateria.iniciado_em, erro: String(erro), resultados: [] };
        });
      responderJson(res, 202, { ok: true, iniciado: true, consulte: '/api/harness/bateria/resultado' });
      return true;
    }

    if (metodo === 'GET' && url.pathname === '/api/harness/proativo') {
      const id = url.searchParams.get('thread') ?? '';
      const c = deps.checkpointer;
      if (!c.listarThreads().some(t => t.thread_id === id)) { responderJson(res, 404, { erro: 'thread desconhecida' }); return true; }
      const est = c.obterOuCriar(id);
      responderJson(res, 200, montarPainelProativo({
        thread_id: id, agora: new Date(), seguimentos: c.obterSeguimentos(id), config: c.obterConfigSeguimentos(id), envios: c.obterEnviosSeguimentos(id),
        semResposta: c.obterSemRespostaSeguimentos(id), memoria: c.obterMemoria(id),
        apagamento: { pendente: est.apagamento_pendente === true, apagar_apos: est.apagar_apos ?? null },
        conta: { whatsapp_web_conectado: est.estado_conta.whatsapp_web_conectado, modo_conexao_preferido: est.estado_conta.modo_conexao_preferido, identidade_definida: Boolean(est.identidade_usuario) }
      }));
      return true;
    }

    if (metodo === 'GET' && url.pathname === '/api/harness/threads') {
      responderJson(res, 200, { threads: deps.checkpointer.listarThreads() });
      return true;
    }

    if (metodo === 'GET' && url.pathname === '/api/harness/evolution/status') {
      const base = (deps.evolutionUrlBase || 'http://127.0.0.1:8080').replace(/\/+$/, '');
      try {
        const ping = await fetch(base, { signal: AbortSignal.timeout(2000) });
        const instancias = await listarInstanciasEvolutionDocker({
          urlBase: base,
          apiKey: deps.evolutionApiKey
        });
        responderJson(res, 200, {
          ok: ping.ok,
          url: base,
          instancias_abertas: instancias.filter(i => i.connectionStatus === 'open')
        });
      } catch {
        responderJson(res, 200, { ok: false, url: base, instancias_abertas: [] });
      }
      return true;
    }

    if (metodo === 'POST' && url.pathname === '/api/harness/evolution/conectar-webhook') {
      const body = await lerBodyJson(req);
      const instancia = String(body['instancia'] || '').trim();
      if (!instancia) {
        responderJson(res, 400, { ok: false, erro: 'Informe a instância Evolution.' });
        return true;
      }
      const porta = deps.portaStudio ?? 38950;
      const webhookUrl = `http://host.docker.internal:${porta}/api/harness/webhook/evolution`;
      const resultado = await configurarWebhookEvolutionDocker({
        urlBase: deps.evolutionUrlBase,
        apiKey: deps.evolutionApiKey,
        instancia,
        webhookUrl
      });
      responderJson(res, resultado.ok ? 200 : 502, { ...resultado, webhookUrl, instancia });
      return true;
    }

    const matchStream = /^\/api\/harness\/threads\/([^/]+)\/stream$/.exec(url.pathname);
    if (metodo === 'GET' && matchStream) {
      const threadId = decodeURIComponent(matchStream[1]!);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive'
      });
      const inicial = deps.checkpointer.obterOuCriar(threadId);
      res.write(`data: ${JSON.stringify(inicial)}\n\n`);
      const cancelar = deps.checkpointer.assinar(threadId, estado => {
        res.write(`data: ${JSON.stringify(estado)}\n\n`);
      });
      req.on('close', cancelar);
      return true;
    }

    const matchThread = /^\/api\/harness\/threads\/([^/]+)$/.exec(url.pathname);
    if (metodo === 'GET' && matchThread) {
      const threadId = decodeURIComponent(matchThread[1]!);
      responderJson(res, 200, deps.checkpointer.obterOuCriar(threadId));
      return true;
    }

    const matchExec = /^\/api\/harness\/threads\/([^/]+)\/executar$/.exec(url.pathname);
    if (metodo === 'POST' && matchExec) {
      const threadId = decodeURIComponent(matchExec[1]!);
      const body = await lerBodyJson(req);
      const texto = String(body['texto'] || '').trim();
      if (!texto) {
        responderJson(res, 400, { ok: false, erro: 'Campo "texto" obrigatório.' });
        return true;
      }
      const turno: TurnoEntrada = {
        thread_id: threadId,
        tenant_id: String(body['tenant_id'] || 'clinica-local'),
        remetente_whatsapp: String(body['telefone'] || '5551993904763'),
        mensagens_acumuladas: [
          {
            message_id: String(body['message_id'] || `manual-${Date.now()}`),
            timestamp: new Date().toISOString(),
            texto,
            tipo: 'texto'
          }
        ],
        texto_consolidado: texto
      };
      const resultado = await executarHarnessFluxo(turno, {
        ...deps.depsFluxo,
        checkpointer: deps.checkpointer,
        canalEvolution: body['enviar_evolution'] === true ? deps.canalEvolution : undefined
      });
      responderJson(res, 200, { ok: resultado.ok, resultado, estado: deps.checkpointer.obterOuCriar(threadId) });
      return true;
    }

    const matchInterrupt = /^\/api\/harness\/threads\/([^/]+)\/interrupts\/([^/]+)\/resolver$/.exec(url.pathname);
    if (metodo === 'POST' && matchInterrupt) {
      const threadId = decodeURIComponent(matchInterrupt[1]!);
      const interruptId = decodeURIComponent(matchInterrupt[2]!);
      const body = await lerBodyJson(req);
      const atualizado = deps.checkpointer.resolverInterrupt(threadId, interruptId, body['aprovado'] === true);
      responderJson(res, atualizado ? 200 : 404, { ok: Boolean(atualizado), interrupt: atualizado });
      return true;
    }

    const matchConta = /^\/api\/harness\/threads\/([^/]+)\/conta$/.exec(url.pathname);
    if (metodo === 'POST' && matchConta) {
      const threadId = decodeURIComponent(matchConta[1]!);
      const body = await lerBodyJson(req);
      const atualizado = deps.checkpointer.atualizarEstadoConta(threadId, {
        ...(typeof body['whatsapp_web_conectado'] === 'boolean'
          ? { whatsapp_web_conectado: body['whatsapp_web_conectado'] }
          : {}),
        ...(body['modo_conexao_preferido'] === 'qr' || body['modo_conexao_preferido'] === 'codigo'
          ? { modo_conexao_preferido: body['modo_conexao_preferido'] }
          : {})
      });
      const ctxPatch = body['contexto_usuario'];
      const contexto =
        ctxPatch && typeof ctxPatch === 'object'
          ? deps.checkpointer.atualizarContextoUsuario(threadId, ctxPatch as Record<string, never>)
          : deps.checkpointer.obterOuCriar(threadId).contexto_usuario;
      responderJson(res, 200, { ok: true, estado_conta: atualizado, contexto_usuario: contexto });
      return true;
    }

    if (metodo === 'POST' && url.pathname === '/api/harness/webhook/evolution') {
      const body = await lerBodyJson(req);
      const instancia = String(body['instance'] || 'local');
      const presenca = extrairPresencaWebhookEvolution(body, instancia);
      const opcoesAcesso = deps.depsFluxo.opcoesGuardrails ?? {};
      // Remetente fora da allowlist é descartado ANTES de fila, classificador, modelo, checkpoint e resposta.
      if (presenca && !autorizarRemetente({ tenant_id: presenca.tenantId, remetente_whatsapp: presenca.remetenteWhatsapp }, opcoesAcesso)) {
        responderJson(res, 200, { ok: true, ignorado: true, motivo: 'remetente_nao_autorizado' });
        return true;
      }
      if (presenca) {
        deps.bufferBaloes.registrarPresencaDigitando(
          presenca.tenantId,
          presenca.remetenteWhatsapp,
          presenca.digitando
        );
        responderJson(res, 200, { ok: true, presenca: presenca.digitando });
        return true;
      }
      const balao = extrairBalaoWebhookEvolution(body, instancia);
      if (!balao) {
        responderJson(res, 200, { ok: true, ignorado: true });
        return true;
      }
      if (!autorizarRemetente({ tenant_id: balao.tenantId, remetente_whatsapp: balao.remetenteWhatsapp }, opcoesAcesso)) {
        console.log('[Noto Harness Studio] Webhook descartado: remetente fora da allowlist (conteúdo não lido)');
        responderJson(res, 200, { ok: true, ignorado: true, motivo: 'remetente_nao_autorizado' });
        return true;
      }
      const enfileirado = deps.bufferBaloes.enfileirar(balao);
      if (enfileirado.aceito) {
        deps.checkpointer.registrarRecebida(`${balao.tenantId}:${balao.remetenteWhatsapp}`, { id: balao.messageId, remoteJid: balao.remoteJid }, balao.texto);
      }
      responderJson(res, 202, { ok: true, ...enfileirado, thread_id: `${balao.tenantId}:${balao.remetenteWhatsapp}` });
      return true;
    }

    return false;
  };
}
