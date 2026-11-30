/**
 * Rotas HTTP somente-localhost do Harness de Visualização de Solicitações
 * (`/dev/harness` e `/api/dev/harness/*`). Bloqueia acessos via túnel/rede
 * externa (`cf-connecting-ip` ou IP não-loopback) para nunca expor telemetria
 * interna a clientes finais.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Express, Request, Response } from 'express';
import type pg from 'pg';
import type {
  BarramentoEventosHarness,
  StatusEventoHarness,
  TagEventoHarness
} from './barramento-eventos-harness.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export interface RegistrarRotasHarnessDevDeps {
  readonly app: Express;
  readonly pool: pg.Pool;
  readonly barramento: BarramentoEventosHarness;
  readonly info: {
    readonly instanciaAgente: string;
    readonly numeroAgente: string;
    readonly modeloTexto: string;
    readonly modeloPesquisa: string;
  };
}

function apenasLocalhost(req: Request, res: Response): boolean {
  const ip = req.socket.remoteAddress ?? '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip) || req.headers['cf-connecting-ip']) {
    res.status(403).json({ ok: false, motivo: 'APENAS_LOCALHOST' });
    return false;
  }
  return true;
}

async function consultarJobsBanco(pool: pg.Pool) {
  const [trabalhosRes, agendamentosRes] = await Promise.all([
    pool.query(
      `select id, gatilho, estado, erro_motivo, escopo->>'promptOriginal' as objetivo, atualizado_em
         from public.noto_trabalhos_investigacao
        order by atualizado_em desc
        limit 10`
    ).catch(() => ({ rows: [] as any[] })),
    pool.query(
      `select id, tipo, motivo, estado, execucoes_realizadas, max_execucoes,
              ultimo_erro, objetivo, proxima_execucao_em, atualizado_em
         from public.noto_acoes_agendadas
        order by atualizado_em desc
        limit 10`
    ).catch(() => ({ rows: [] as any[] }))
  ]);

  return {
    trabalhos: trabalhosRes.rows.map(r => ({
      id: String(r.id),
      gatilho: String(r.gatilho),
      estado: String(r.estado),
      erroMotivo: r.erro_motivo ? String(r.erro_motivo) : null,
      objetivo: r.objetivo ? String(r.objetivo).slice(0, 140) : null,
      atualizadoEm: new Date(r.atualizado_em).toISOString()
    })),
    agendamentos: agendamentosRes.rows.map(r => ({
      id: String(r.id),
      tipo: String(r.tipo),
      motivo: String(r.motivo),
      estado: String(r.estado),
      execucoesRealizadas: Number(r.execucoes_realizadas ?? 0),
      maxExecucoes: Number(r.max_execucoes ?? 0),
      ultimoErro: r.ultimo_erro ? String(r.ultimo_erro).slice(0, 160) : null,
      objetivo: r.objetivo ? String(r.objetivo).slice(0, 140) : null,
      proximaExecucaoEm: new Date(r.proxima_execucao_em).toISOString(),
      atualizadoEm: new Date(r.atualizado_em).toISOString()
    }))
  };
}

export function registrarRotasHarnessDev(deps: RegistrarRotasHarnessDevDeps): void {
  const htmlPainel = readFileSync(join(__dirname, 'ui-harness-solicitacoes.html'), 'utf8');

  deps.app.get('/dev/harness', (req: Request, res: Response) => {
    if (!apenasLocalhost(req, res)) return;
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(htmlPainel);
  });

  deps.app.get('/api/dev/harness/eventos', async (req: Request, res: Response) => {
    if (!apenasLocalhost(req, res)) return;
    res.setHeader('Cache-Control', 'no-store');
    const tag = typeof req.query['tag'] === 'string' && req.query['tag'] ? (req.query['tag'] as TagEventoHarness) : null;
    const status = typeof req.query['status'] === 'string' && req.query['status'] ? (req.query['status'] as StatusEventoHarness) : null;
    const traceId = typeof req.query['traceId'] === 'string' && req.query['traceId'] ? req.query['traceId'] : null;
    const limite = Number(req.query['limite'] ?? 200) || 200;
    const eventos = deps.barramento.listar({ tag, status, traceId, limite });
    const jobs = await consultarJobsBanco(deps.pool);
    return res.json({ ok: true, info: deps.info, eventos, jobs });
  });

  deps.app.get('/api/dev/harness/stream', (req: Request, res: Response) => {
    if (!apenasLocalhost(req, res)) return;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const cancelar = deps.barramento.inscrever(ev => {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    });
    const ping = setInterval(() => {
      res.write(': ping\n\n');
    }, 15_000);
    ping.unref?.();

    req.on('close', () => {
      clearInterval(ping);
      cancelar();
    });
  });

  deps.app.post('/api/dev/harness/limpar', (req: Request, res: Response) => {
    if (!apenasLocalhost(req, res)) return;
    deps.barramento.limpar();
    return res.json({ ok: true });
  });
}
