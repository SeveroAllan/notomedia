import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import type { SupabaseClient } from '@supabase/supabase-js';
import { criarRouterMcp } from '../src/mcp/server.js';
import type { EmissaoApiRepositorio } from '../src/api/nfse/emissao-api-repositorio.js';
import type { AdnNfseClient } from '../src/io/fiscal/adn-nfse-client.js';
import type { PostgresCadastro } from '../src/cadastro/postgres-cadastro.js';
import type { criarCofreContas } from '../src/cofre/router.js';
import { validarUrlPublicaObscura } from '../src/desenvolvedor/obscura-browser.js';

const medicoId = '11111111-1111-4111-8111-111111111111';
const usuarioId = '22222222-2222-4222-8222-222222222222';

let servidor: Server;
let baseUrl: string;
let linkSolicitado: { medicoId: string; agenda: string } | null = null;
let certLinkSolicitado: string | null = null;
let preferenciaSalva: boolean | null = null;
const solicitacoes = new Map<string, { id: string; ref: string; valorCentavos: number }>();

async function chamarMcp(body: unknown, token = 'sessao-valida', extras: Record<string, string> = {}) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...extras
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  const texto = await res.text();
  if (res.headers.get('content-type')?.includes('text/event-stream')) {
    const linhaData = texto.split('\n').find(l => l.startsWith('data: '));
    return { status: res.status, json: linhaData ? JSON.parse(linhaData.slice(6)) : null };
  }
  return { status: res.status, json: texto ? JSON.parse(texto) : null };
}

beforeAll(async () => {
  const pool = {
    async query(sql: string, valores: unknown[]) {
      if (sql.includes('from medicos m')) {
        if (valores[0] === 'auth-valido' || valores[0] === medicoId) {
          return { rows: [{ medico_id: medicoId, usuario_id: usuarioId }] };
        }
        return { rows: [] };
      }
      if (sql.includes('solicitar_cpf_direto_paciente')) {
        preferenciaSalva = Boolean(valores[1]);
        return { rows: [{ solicitar_cpf_direto_paciente: preferenciaSalva }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }
  } as unknown as pg.Pool;

  const emissaoApiRepo: EmissaoApiRepositorio = {
    async buscarPorReferencia(m, ref) {
      const s = solicitacoes.get(ref);
      if (!s) return null;
      return {
        id: s.id, medicoId: m, referenciaExterna: s.ref, status: 'aguardando_envio',
        fila: 'emissao', erro: null, criadoEm: new Date(), notaFiscal: null
      };
    },
    async buscarPerfilFiscalMedico(m) {
      return {
        medicoId: m, nomeCompleto: 'Dr. Teste', especialidade: 'Cardiologia',
        crm: '12345', rqe: null, ctribNacPadrao: '040101', configuracaoCompleta: true
      };
    },
    async buscarOuCriarPaciente() {
      return { id: 'pac-1' };
    },
    async enfileirarSolicitacao(entrada) {
      const id = 'sol-1';
      solicitacoes.set(entrada.ref, { id, ref: entrada.ref, valorCentavos: entrada.valorServicoCentavos });
      return { id };
    }
  };

  const cofres = {
    links: {
      async solicitarLinkCofre(id: string, agenda: string) {
        linkSolicitado = { medicoId: id, agenda };
        return { ok: true, motivo: 'enviado' };
      }
    },
    async statusAgendas() {
      return {
        tribemd: { salvo: true, conectada: true, consentimentoEm: '2026-10-01T00:00:00Z' },
        amplimed: { salvo: false, conectada: false, consentimentoEm: null }
      };
    },
    async statusAgenda() { return { nome: 'tribemd', conectada: true }; }
  } as unknown as ReturnType<typeof criarCofreContas>;

  const app = express();
  app.use(express.json());
  app.use('/mcp', criarRouterMcp({
    pool,
    supabase: {} as SupabaseClient,
    emissaoApiRepo,
    cadastroRepo: {} as PostgresCadastro,
    adnNfseClient: {} as AdnNfseClient,
    cofres,
    linksCertificado: {
      async solicitarLink(id: string) {
        certLinkSolicitado = id;
        return { ok: true, motivo: 'enviado' };
      }
    },
    harnessMcpToken: 'harness-secret-token',
    config: {
      encryptionKey: '0'.repeat(64),
      appPepper: 'pepper',
      preparacaoFiscalAtiva: true,
      evolutionApiUrl: 'http://localhost',
      evolutionGlobalApiKey: 'key',
      evolutionWebhookSecret: 'sec',
      appWebhookUrl: 'http://localhost'
    },
    retomarDadosProfissionais: async () => {},
    autenticar: async token => (token === 'sessao-valida' ? 'auth-valido' : token === 'sessao-sem-conta' ? 'auth-inativo' : null)
  }));

  servidor = createServer(app);
  await new Promise<void>(r => servidor.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((res, rej) => servidor.close(err => err ? rej(err) : res()));
});

describe('Servidor MCP do Noto', () => {
  it('exige autenticação Bearer válida e conta médica ativa', async () => {
    const semToken = await chamarMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, '');
    expect(semToken.status).toBe(401);

    const tokenInvalido = await chamarMcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, 'invalido');
    expect(tokenInvalido.status).toBe(401);

    const semConta = await chamarMcp({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, 'sessao-sem-conta');
    expect(semConta.status).toBe(403);
  });

  it('lista tools de negócio e exclui login/OTP, senha, e-mail e certificado direto', async () => {
    const { status, json } = await chamarMcp({ jsonrpc: '2.0', id: 10, method: 'tools/list' });
    expect(status).toBe(200);
    const tools: Array<{ name: string; inputSchema?: { properties?: Record<string, unknown> } }> = json.result.tools;
    const nomes = tools.map(t => t.name);

    expect(nomes).toContain('nfse_emitir');
    expect(nomes).toContain('nfse_consultar');
    expect(nomes).toContain('cofre_enviar_link_acesso');
    expect(nomes).toContain('cofre_status_agendas');
    expect(nomes).toContain('whatsapp_conectar');
    expect(nomes).toContain('onboarding_buscar_referencia_adn');

    // Nunca expõe login/OTP nem acesso direto a credenciais/certificado
    expect(nomes.some(n => n.includes('otp') || n.includes('login'))).toBe(false);
    expect(nomes).not.toContain('onboarding_enviar_certificado');
    expect(nomes).not.toContain('cofre_tribemd_conectar');
    expect(nomes).not.toContain('cofre_amplimed_conectar');

    const perfilTool = tools.find(t => t.name === 'conta_atualizar_perfil');
    expect(perfilTool?.inputSchema?.properties?.email).toBeUndefined();
  });

  it('envia link seguro do cofre sem vazar token ou credenciais', async () => {
    const { status, json } = await chamarMcp({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'cofre_enviar_link_acesso', arguments: { agenda: 'tribemd' } }
    });
    expect(status).toBe(200);
    expect(linkSolicitado).toEqual({ medicoId, agenda: 'tribemd' });
    const retorno = JSON.parse(json.result.content[0].text);
    expect(retorno).toEqual({ ok: true, agenda: 'tribemd', enviado: true, motivo: 'enviado' });
    expect(JSON.stringify(retorno)).not.toContain('/c/');
  });

  it('emite e consulta NFS-e via tools MCP', async () => {
    const emitir = await chamarMcp({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: {
        name: 'nfse_emitir',
        arguments: {
          ref: 'mcp-ref-1',
          valor: 350,
          paciente: { cpf: '52998224725', nome: 'Maria Silva' }
        }
      }
    });
    expect(emitir.status).toBe(200);
    expect(emitir.json.result.isError).toBeUndefined();
    expect(JSON.parse(emitir.json.result.content[0].text).status).toBe('processando_autorizacao');

    const consultar = await chamarMcp({
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'nfse_consultar', arguments: { ref: 'mcp-ref-1' } }
    });
    expect(consultar.status).toBe(200);
    expect(JSON.parse(consultar.json.result.content[0].text).ref).toBe('mcp-ref-1');
  });

  it('atualiza preferências do médico e consulta status de agendas', async () => {
    const pref = await chamarMcp({
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: { name: 'conta_atualizar_preferencias', arguments: { solicitarCpfDiretoPaciente: true } }
    });
    expect(pref.status).toBe(200);
    expect(preferenciaSalva).toBe(true);

    const agendas = await chamarMcp({
      jsonrpc: '2.0',
      id: 15,
      method: 'tools/call',
      params: { name: 'cofre_status_agendas', arguments: {} }
    });
    expect(agendas.status).toBe(200);
    const dados = JSON.parse(agendas.json.result.content[0].text);
    expect(dados.ativa.nome).toBe('tribemd');
  });

  it('suporta autenticação serviço-a-serviço do harness e envia link de certificado A1 sem vazar token', async () => {
    const semHeader = await chamarMcp({ jsonrpc: '2.0', id: 16, method: 'tools/list' }, 'harness-secret-token');
    expect(semHeader.status).toBe(400);

    const cert = await chamarMcp(
      {
        jsonrpc: '2.0',
        id: 17,
        method: 'tools/call',
        params: { name: 'onboarding_enviar_link_certificado', arguments: {} }
      },
      'harness-secret-token',
      { 'x-noto-medico-id': medicoId }
    );
    expect(cert.status).toBe(200);
    expect(certLinkSolicitado).toBe(medicoId);
    const retorno = JSON.parse(cert.json.result.content[0].text);
    expect(retorno).toEqual({ ok: true, enviado: true, motivo: 'enviado' });
    expect(JSON.stringify(retorno)).not.toContain('/cert/');
  });

  it('expõe navegador_consultar_pagina e oportunidades_analisar no MCP e bloqueia SSRF no Obscura', async () => {
    const { json } = await chamarMcp({ jsonrpc: '2.0', id: 18, method: 'tools/list' });
    const nomes = (json.result.tools as Array<{ name: string }>).map(t => t.name);
    expect(nomes).toContain('navegador_consultar_pagina');
    expect(nomes).toContain('oportunidades_analisar');

    expect(() => validarUrlPublicaObscura('http://127.0.0.1:9222')).toThrow();
    expect(() => validarUrlPublicaObscura('http://localhost:3000')).toThrow();
    expect(() => validarUrlPublicaObscura('http://10.0.0.5')).toThrow();
    expect(() => validarUrlPublicaObscura('http://192.168.1.1')).toThrow();
    expect(validarUrlPublicaObscura('https://example.com').hostname).toBe('example.com');
  });
});
