import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import { criarRouterObservabilidade } from '../src/observabilidade/router.js';

const assinanteId = '11111111-1111-4111-8111-111111111111';
let servidor: Server;
let baseUrl: string;
let ultimoControle: { id: string; valvula: string | null; kill: boolean | null } | null = null;
let eventoInserido = false;
let harnessRegistrado: string | null = null;

beforeAll(async () => {
  const pool = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('from harnesses_registrados')) {
        return { rows: [{ slug: 'noto-fiscal', nome: 'Noto Fiscal Harness', descricao: 'Fiscal', url_base: '', status: 'ativo', ultimo_ping_em: new Date().toISOString() }] };
      }
      if (sql.includes('total_requisicoes')) {
        return {
          rows: [{
            total_requisicoes: 12, chamadas_llm: 8, chamadas_mcp: 4, total_erros: 1,
            total_evals: 3, evals_aprovados_1a: 2, evals_follow_up: 1,
            tokens_in: 4200, tokens_out: 900, custo_total_usd: 0.0042,
            latencia_media_ms: 310, latencia_p95_ms: 720
          }]
        };
      }
      if (sql.includes('insert into harnesses_registrados')) {
        harnessRegistrado = String(params[0]);
        return { rows: [{ slug: params[0], nome: params[1], status: 'ativo' }] };
      }
      if (sql.includes('insert into obs_eventos')) {
        eventoInserido = true;
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('update assinantes')) {
        ultimoControle = { id: String(params[0]), valvula: params[1] as string | null, kill: params[2] as boolean | null };
        return { rows: [{ id: params[0], nome: 'Dra. Ana', valvula: params[1] ?? 'aberta', kill_switch_ativo: Boolean(params[2]) }] };
      }
      return { rows: [] };
    }
  } as unknown as pg.Pool;

  const app = express();
  app.use(express.json());
  app.use('/api/observabilidade', criarRouterObservabilidade({
    pool,
    adminToken: 'obs-secret',
    autenticar: async t => (t === 'user-jwt' ? 'auth-1' : null)
  }));

  servidor = createServer(app);
  await new Promise<void>(r => servidor.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((res, rej) => servidor.close(err => err ? rej(err) : res()));
});

describe('Centro de Observabilidade Multi-Harness', () => {
  it('exige autenticação no /api/observabilidade', async () => {
    const r = await fetch(`${baseUrl}/api/observabilidade/resumo`);
    expect(r.status).toBe(401);
  });

  it('retorna resumo em tempo real com KPIs e grafo do harness', async () => {
    const r = await fetch(`${baseUrl}/api/observabilidade/resumo?harness=noto-fiscal&janela=24h`, {
      headers: { authorization: 'Bearer obs-secret' }
    });
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.ok).toBe(true);
    expect(body.kpis.totalRequisicoes).toBe(12);
    expect(body.kpis.custoTotalUsd).toBeCloseTo(0.0042);
    expect(body.grafo).toHaveLength(6);
    expect(body.harnesses[0].slug).toBe('noto-fiscal');
  });

  it('permite registrar novos harnesses, ingerir eventos e controlar válvulas de usuário', async () => {
    const reg = await fetch(`${baseUrl}/api/observabilidade/harnesses`, {
      method: 'POST',
      headers: { authorization: 'Bearer obs-secret', 'content-type': 'application/json' },
      body: JSON.stringify({ slug: 'cobranca-agente', nome: 'Agente de Cobrança' })
    });
    expect(reg.status).toBe(201);
    expect(harnessRegistrado).toBe('cobranca-agente');

    const ev = await fetch(`${baseUrl}/api/observabilidade/eventos`, {
      method: 'POST',
      headers: { authorization: 'Bearer obs-secret', 'content-type': 'application/json' },
      body: JSON.stringify({ harnessSlug: 'cobranca-agente', tipo: 'llm_call', nome: 'gpt-4o-mini', tokensIn: 100, tokensOut: 40, custoUsd: 0.0001 })
    });
    expect(ev.status).toBe(201);
    expect(eventoInserido).toBe(true);

    const ctrl = await fetch(`${baseUrl}/api/observabilidade/assinantes/${assinanteId}/controle`, {
      method: 'POST',
      headers: { authorization: 'Bearer user-jwt', 'content-type': 'application/json' },
      body: JSON.stringify({ valvula: 'retida', killSwitchAtivo: true })
    });
    expect(ctrl.status).toBe(200);
    expect(ultimoControle).toEqual({ id: assinanteId, valvula: 'retida', kill: true });
  });
});
