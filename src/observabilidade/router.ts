import { Router, type Request, type Response, type NextFunction } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';

export interface ObservabilidadeRouterDeps {
  pool: pg.Pool;
  autenticar: (token: string) => Promise<string | null>;
  adminToken?: string;
}

const JANELAS_HORAS: Record<string, number> = {
  '1h': 1,
  '24h': 24,
  '7d': 24 * 7,
  '30d': 24 * 30
};

function tokenIgual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

const novoHarnessSchema = z.object({
  slug: z.string().trim().min(2).max(60).regex(/^[a-z0-9-]+$/),
  nome: z.string().trim().min(2).max(120),
  descricao: z.string().trim().max(300).optional(),
  urlBase: z.string().trim().max(250).optional()
});

const novoEventoSchema = z.object({
  harnessSlug: z.string().trim().min(2).max(60),
  assinanteId: z.string().uuid().optional(),
  tipo: z.enum(['llm_call', 'mcp_call', 'eval', 'erro', 'proatividade', 'emissao']),
  nome: z.string().trim().min(1).max(160),
  status: z.enum(['ok', 'erro', 'follow_up', 'silencio']).optional(),
  duracaoMs: z.number().int().min(0).optional(),
  tokensIn: z.number().int().min(0).optional(),
  tokensOut: z.number().int().min(0).optional(),
  custoUsd: z.number().min(0).optional(),
  detalhe: z.record(z.unknown()).optional()
});

const controleAssinanteSchema = z.object({
  valvula: z.enum(['aberta', 'retida', 'fechada']).optional(),
  killSwitchAtivo: z.boolean().optional()
});

async function garantirEsquemaObservabilidade(pool: pg.Pool) {
  await pool.query(`
    create table if not exists harnesses_registrados (
      id uuid primary key default gen_random_uuid(),
      slug text not null unique,
      nome text not null,
      descricao text not null default '',
      url_base text not null default '',
      status text not null default 'ativo',
      criado_em timestamptz not null default now(),
      ultimo_ping_em timestamptz not null default now()
    );
    insert into harnesses_registrados (slug, nome, descricao, status)
    values ('noto-fiscal', 'Noto Fiscal Harness', 'Agente proativo ponta a ponta para notas fiscais de profissionais da saúde', 'ativo')
    on conflict (slug) do nothing;
    create table if not exists obs_eventos (
      id uuid primary key default gen_random_uuid(),
      harness_slug text not null default 'noto-fiscal',
      assinante_id uuid,
      tipo text not null,
      nome text not null,
      status text not null default 'ok',
      duracao_ms integer not null default 0,
      tokens_in integer not null default 0,
      tokens_out integer not null default 0,
      custo_usd double precision not null default 0,
      detalhe jsonb not null default '{}'::jsonb,
      criado_em timestamptz not null default now()
    );
  `).catch(() => {});
}

export async function montarResumoObservabilidade(
  pool: pg.Pool,
  harnessSlug = 'noto-fiscal',
  janela = '24h'
) {
  const horas = JANELAS_HORAS[janela] ?? 24;
  const desde = new Date(Date.now() - horas * 3_600_000);

  const safeQuery = async <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> => {
    try {
      const r = await pool.query<T>(sql, params);
      return r.rows;
    } catch {
      return [];
    }
  };

  const [
    harnesses,
    kpisRows,
    serieRows,
    modelosRows,
    toolsRows,
    evalsRows,
    errosRows,
    requisicoesRows,
    usuariosRows,
    nfseRows
  ] = await Promise.all([
    safeQuery(`select slug, nome, descricao, url_base, status, ultimo_ping_em from harnesses_registrados order by criado_em asc`),
    safeQuery(
      `select
        count(*) filter (where tipo in ('llm_call', 'mcp_call'))::int as total_requisicoes,
        count(*) filter (where tipo = 'llm_call')::int as chamadas_llm,
        count(*) filter (where tipo = 'mcp_call')::int as chamadas_mcp,
        count(*) filter (where tipo = 'erro' or status = 'erro')::int as total_erros,
        count(*) filter (where tipo = 'eval')::int as total_evals,
        count(*) filter (where tipo = 'eval' and status = 'ok')::int as evals_aprovados_1a,
        count(*) filter (where tipo = 'eval' and status = 'follow_up')::int as evals_follow_up,
        coalesce(sum(tokens_in), 0)::bigint as tokens_in,
        coalesce(sum(tokens_out), 0)::bigint as tokens_out,
        coalesce(sum(custo_usd), 0)::double precision as custo_total_usd,
        coalesce(round(avg(duracao_ms))::int, 0) as latencia_media_ms,
        coalesce(round(percentile_cont(0.95) within group (order by duracao_ms))::int, 0) as latencia_p95_ms
       from obs_eventos
       where harness_slug = $1 and criado_em >= $2`,
      [harnessSlug, desde]
    ),
    safeQuery(
      `select
        to_char(date_trunc('hour', criado_em), 'HH24:00') as rotulo,
        date_trunc('hour', criado_em) as bucket,
        count(*) filter (where tipo in ('llm_call', 'mcp_call'))::int as requisicoes,
        count(*) filter (where tipo = 'erro' or status = 'erro')::int as erros,
        coalesce(sum(custo_usd), 0)::double precision as custo_usd
       from obs_eventos
       where harness_slug = $1 and criado_em >= $2
       group by bucket, rotulo
       order by bucket asc`,
      [harnessSlug, desde]
    ),
    safeQuery(
      `select
        nome as modelo,
        count(*)::int as chamadas,
        count(*) filter (where status = 'ok')::int as sucessos,
        coalesce(sum(tokens_in), 0)::bigint as tokens_in,
        coalesce(sum(tokens_out), 0)::bigint as tokens_out,
        coalesce(sum(custo_usd), 0)::double precision as custo_usd,
        coalesce(round(avg(duracao_ms))::int, 0) as latencia_media_ms
       from obs_eventos
       where harness_slug = $1 and tipo = 'llm_call' and criado_em >= $2
       group by nome
       order by custo_usd desc, chamadas desc`,
      [harnessSlug, desde]
    ),
    safeQuery(
      `select
        nome as tool,
        count(*)::int as chamadas,
        count(*) filter (where status = 'erro')::int as erros,
        coalesce(round(avg(duracao_ms))::int, 0) as latencia_media_ms
       from obs_eventos
       where harness_slug = $1 and tipo = 'mcp_call' and criado_em >= $2
       group by nome
       order by chamadas desc`,
      [harnessSlug, desde]
    ),
    safeQuery(
      `select id, assinante_id, nome, status, detalhe, criado_em
       from obs_eventos
       where harness_slug = $1 and tipo = 'eval' and criado_em >= $2
       order by criado_em desc
       limit 30`,
      [harnessSlug, desde]
    ),
    safeQuery(
      `select id, assinante_id, tipo, nome, status, duracao_ms, detalhe, criado_em
       from obs_eventos
       where harness_slug = $1 and (tipo = 'erro' or status = 'erro') and criado_em >= $2
       order by criado_em desc
       limit 40`,
      [harnessSlug, desde]
    ),
    safeQuery(
      `select id, assinante_id, tipo, nome, status, duracao_ms, tokens_in, tokens_out, custo_usd, criado_em
       from obs_eventos
       where harness_slug = $1 and criado_em >= $2
       order by criado_em desc
       limit 50`,
      [harnessSlug, desde]
    ),
    safeQuery(
      `select
        a.id,
        a.nome,
        a.valvula,
        a.n_emissoes_confirmadas,
        a.kill_switch_ativo,
        ec.etapa_onboarding,
        ta.proxima_checagem_em,
        coalesce((select sum(custo_usd) from obs_eventos oe where oe.assinante_id = a.id), 0)::double precision as custo_usd
       from assinantes a
       left join estado_conversa ec on ec.assinante_id = a.id
       left join tarefas_agendadas ta on ta.assinante_id = a.id and ta.tipo = 'acompanhar_onboarding'
       order by a.atualizado_em desc
       limit 100`
    ),
    safeQuery(
      `select
        count(*)::int as total_notas,
        count(*) filter (where status = 'autorizado')::int as autorizadas,
        count(*) filter (where status in ('aguardando_envio', 'processando_autorizacao'))::int as em_fila,
        count(*) filter (where status = 'erro')::int as com_erro
       from solicitacoes_emissao
       where criado_em >= $1`,
      [desde]
    )
  ]);

  const k = kpisRows[0] ?? {
    total_requisicoes: 0,
    chamadas_llm: 0,
    chamadas_mcp: 0,
    total_erros: 0,
    total_evals: 0,
    evals_aprovados_1a: 0,
    evals_follow_up: 0,
    tokens_in: 0,
    tokens_out: 0,
    custo_total_usd: 0,
    latencia_media_ms: 0,
    latencia_p95_ms: 0
  };

  const nfse = nfseRows[0] ?? { total_notas: 0, autorizadas: 0, em_fila: 0, com_erro: 0 };

  const grafo = [
    { id: 'entrada', titulo: 'WhatsApp / Eventos', subtitulo: 'Porta + Debounce', contagem: Number(k.chamadas_llm), status: 'ativo' },
    { id: 'planejador', titulo: 'Planejador + Rubrica', subtitulo: 'Metas & Subtarefas', contagem: Number(k.total_evals), status: 'ativo' },
    { id: 'subagentes', titulo: 'Subagentes MCP', subtitulo: 'Tools + Obscura', contagem: Number(k.chamadas_mcp), status: Number(k.total_erros) > 0 ? 'atencao' : 'ativo' },
    { id: 'validador', titulo: 'Validador (Modelo Menor)', subtitulo: 'Rubrica + Follow-up', contagem: Number(k.evals_aprovados_1a) + Number(k.evals_follow_up), status: 'ativo' },
    { id: 'fiscal', titulo: 'Emissão NFS-e', subtitulo: 'Fila + SEFIN/ADN', contagem: Number(nfse.total_notas), status: Number(nfse.com_erro) > 0 ? 'atencao' : 'ativo' },
    { id: 'proatividade', titulo: 'Proatividade (3 Decisões)', subtitulo: 'Objetivo / Despertar / Alerta', contagem: usuariosRows.length, status: 'ativo' }
  ];

  return {
    atualizadoEm: new Date().toISOString(),
    harnessAtivo: harnessSlug,
    janela,
    harnesses: harnesses.length
      ? harnesses
      : [{ slug: 'noto-fiscal', nome: 'Noto Fiscal Harness', descricao: 'Agente proativo de notas fiscais', url_base: '', status: 'ativo', ultimo_ping_em: new Date().toISOString() }],
    kpis: {
      totalRequisicoes: Number(k.total_requisicoes),
      chamadasLlm: Number(k.chamadas_llm),
      chamadasMcp: Number(k.chamadas_mcp),
      totalErros: Number(k.total_erros),
      totalEvals: Number(k.total_evals),
      evalsAprovadosPrimeira: Number(k.evals_aprovados_1a),
      evalsFollowUp: Number(k.evals_follow_up),
      tokensIn: Number(k.tokens_in),
      tokensOut: Number(k.tokens_out),
      custoTotalUsd: Number(k.custo_total_usd),
      latenciaMediaMs: Number(k.latencia_media_ms),
      latenciaP95Ms: Number(k.latencia_p95_ms),
      usuariosAtivos: usuariosRows.length,
      nfse
    },
    grafo,
    serieTemporal: serieRows,
    modelos: modelosRows,
    tools: toolsRows,
    evals: evalsRows,
    erros: errosRows,
    requisicoes: requisicoesRows,
    usuarios: usuariosRows
  };
}

export function criarRouterObservabilidade(deps: ObservabilidadeRouterDeps): Router {
  const router = Router();
  let esquemaGarantido: Promise<void> | undefined;

  const middlewareAuth = async (req: Request, res: Response, next: NextFunction) => {
    const header = req.header('authorization') || '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const obsHeader = (req.header('x-observabilidade-token') || req.query['token'] || '').toString().trim();
    const token = bearer || obsHeader;

    if (deps.adminToken && token && tokenIgual(token, deps.adminToken)) {
      next();
      return;
    }
    if (bearer) {
      const userId = await deps.autenticar(bearer).catch(() => null);
      if (userId) {
        next();
        return;
      }
    }
    res.status(401).json({ ok: false, detalhe: 'Autenticação necessária para acessar a observabilidade.' });
  };

  router.use(middlewareAuth);

  router.get('/resumo', async (req: Request, res: Response) => {
    const harness = String(req.query['harness'] || 'noto-fiscal');
    const janela = String(req.query['janela'] || '24h');
    const resumo = await montarResumoObservabilidade(deps.pool, harness, janela);
    res.json({ ok: true, ...resumo });
  });

  router.get('/stream', async (req: Request, res: Response) => {
    const harness = String(req.query['harness'] || 'noto-fiscal');
    const janela = String(req.query['janela'] || '24h');
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });
    res.flushHeaders?.();

    const enviar = async () => {
      const resumo = await montarResumoObservabilidade(deps.pool, harness, janela);
      res.write(`data: ${JSON.stringify(resumo)}\n\n`);
    };

    await enviar();
    const timer = setInterval(() => {
      void enviar().catch(() => {});
    }, 2500);
    req.on('close', () => clearInterval(timer));
  });

  router.post('/harnesses', async (req: Request, res: Response) => {
    try {
      if (!esquemaGarantido) esquemaGarantido = garantirEsquemaObservabilidade(deps.pool);
      await esquemaGarantido;
      const dados = novoHarnessSchema.parse(req.body);
      const { rows } = await deps.pool.query(
        `insert into harnesses_registrados (slug, nome, descricao, url_base, status)
         values ($1, $2, $3, $4, 'ativo')
         on conflict (slug) do update set nome = excluded.nome, descricao = excluded.descricao, url_base = excluded.url_base, ultimo_ping_em = now()
         returning *`,
        [dados.slug, dados.nome, dados.descricao || '', dados.urlBase || '']
      );
      res.status(201).json({ ok: true, harness: rows[0] });
    } catch (err: any) {
      res.status(400).json({ ok: false, detalhe: err?.message || 'Dados inválidos para registrar harness.' });
    }
  });

  router.post('/eventos', async (req: Request, res: Response) => {
    try {
      if (!esquemaGarantido) esquemaGarantido = garantirEsquemaObservabilidade(deps.pool);
      await esquemaGarantido;
      const ev = novoEventoSchema.parse(req.body);
      await deps.pool.query(
        `insert into obs_eventos (harness_slug, assinante_id, tipo, nome, status, duracao_ms, tokens_in, tokens_out, custo_usd, detalhe)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          ev.harnessSlug,
          ev.assinanteId ?? null,
          ev.tipo,
          ev.nome,
          ev.status ?? 'ok',
          ev.duracaoMs ?? 0,
          ev.tokensIn ?? 0,
          ev.tokensOut ?? 0,
          ev.custoUsd ?? 0,
          JSON.stringify(ev.detalhe ?? {})
        ]
      );
      await deps.pool.query(
        `update harnesses_registrados set ultimo_ping_em = now(), status = 'ativo' where slug = $1`,
        [ev.harnessSlug]
      ).catch(() => {});
      res.status(201).json({ ok: true });
    } catch (err: any) {
      res.status(400).json({ ok: false, detalhe: err?.message || 'Evento de observabilidade inválido.' });
    }
  });

  router.post('/assinantes/:id/controle', async (req: Request, res: Response) => {
    try {
      const id = z.string().uuid().parse(req.params['id']);
      const dados = controleAssinanteSchema.parse(req.body);
      const { rows } = await deps.pool.query(
        `update assinantes
         set valvula = coalesce($2, valvula),
             kill_switch_ativo = coalesce($3, kill_switch_ativo),
             atualizado_em = now()
         where id = $1
         returning id, nome, valvula, kill_switch_ativo`,
        [id, dados.valvula ?? null, dados.killSwitchAtivo ?? null]
      );
      if (!rows[0]) {
        res.status(404).json({ ok: false, detalhe: 'Assinante não encontrado.' });
        return;
      }
      res.json({ ok: true, assinante: rows[0] });
    } catch (err: any) {
      res.status(400).json({ ok: false, detalhe: err?.message || 'Não foi possível atualizar controle do assinante.' });
    }
  });

  return router;
}
