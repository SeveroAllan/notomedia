import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { ScriptedModel, assistantMessage } from '@openai/agents/testing';
import {
  COOLDOWN_CODIGO_CONEXAO_MS,
  decidirAcaoCadastroDiretoWhatsapp,
  formatarBaloesCodigoConexaoWhatsapp,
  formatarCodigoConexaoVisual,
  normalizarTelefoneCadastroWhatsapp
} from '../src/onboarding/regras/cadastro-direto-whatsapp-regras.js';
import {
  criarServicoCadastroDiretoWhatsapp,
  type EstadoContaCadastroDireto,
  type GeradorCodigoConexaoWhatsapp,
  type RepositorioCadastroDiretoWhatsapp
} from '../src/onboarding/fluxos/cadastro-direto-whatsapp.js';
import {
  resolverDestinoAutorizado,
  telefonePermitidoNaAllowlist
} from '../src/agente/regras/autorizar-telefone-webhook.js';
import { criarRouterWebhookAgente } from '../src/agente/webhook.js';
import { enviarBoasVindasAposPareamento } from '../src/agente/boas-vindas-pareamento.js';

function criarEstadoEmMemoria() {
  const contas = new Map<string, EstadoContaCadastroDireto>();
  const repositorio: RepositorioCadastroDiretoWhatsapp = {
    async buscarEstadoContaPorTelefone(telefone) {
      return contas.get(telefone) ?? null;
    },
    async garantirMedicoPrincipal(contaId) {
      for (const [tel, estado] of contas.entries()) {
        if (estado.contaId === contaId) {
          const medicoId = estado.medicoId ?? `med-${contaId}`;
          contas.set(tel, { ...estado, medicoId });
          return medicoId;
        }
      }
      return `med-${contaId}`;
    }
  };
  const cadastrarNovoMedico = vi.fn(async ({ telefone }: { telefone: string; nomePadrao?: string }) => {
    const existente = contas.get(telefone);
    if (existente) {
      return {
        usuarioId: existente.usuarioId,
        medicoId: existente.medicoId ?? undefined,
        authUserId: `auth-${telefone}`,
        papel: 'medico' as const,
        ehNovoUsuario: false
      };
    }
    const contaId = `conta-${telefone}`;
    const usuarioId = `user-${telefone}`;
    const medicoId = `med-${telefone}`;
    contas.set(telefone, { contaId, usuarioId, medicoId, whatsappConectado: false });
    return {
      usuarioId,
      medicoId,
      authUserId: `auth-${telefone}`,
      papel: 'medico' as const,
      ehNovoUsuario: true
    };
  });
  return { contas, repositorio, cadastrarNovoMedico };
}

async function comServidor(
  app: ReturnType<typeof express>,
  fn: (postar: (body: unknown) => Promise<Response>) => Promise<void>
) {
  const server = createServer(app);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const endereco = server.address() as AddressInfo;
  const postar = (body: unknown) => fetch(
    `http://127.0.0.1:${endereco.port}/webhook/evolution`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-webhook-secret': 'segredo-teste' },
      body: JSON.stringify(body)
    }
  );
  try {
    await fn(postar);
  } finally {
    await new Promise<void>((r, j) => server.close(e => (e ? j(e) : r())));
  }
}

describe('regras puras do cadastro direto pelo WhatsApp', () => {
  it('normaliza telefones brasileiros e recusa entradas invalidas ou internacionais', () => {
    expect(normalizarTelefoneCadastroWhatsapp('(51) 98168-0978')).toBe('5551981680978');
    expect(normalizarTelefoneCadastroWhatsapp('5551981680978')).toBe('5551981680978');
    expect(normalizarTelefoneCadastroWhatsapp('16508702892')).toBeNull();
    expect(normalizarTelefoneCadastroWhatsapp('12345')).toBeNull();
  });

  it('formata codigo visual de 8 caracteres e mantem baloes calibrados sem cliches', () => {
    expect(formatarCodigoConexaoVisual('ab12cd34')).toBe('AB12-CD34');
    expect(formatarCodigoConexaoVisual('ABCD-1234')).toBe('ABCD-1234');

    const baloes = formatarBaloesCodigoConexaoWhatsapp({ pairingCode: 'ab12cd34', contaNova: true });
    expect(baloes).toHaveLength(3);
    expect(baloes[1]).toBe('AB12-CD34');
    const tudo = baloes.join(' ');
    expect(tudo).not.toMatch(/!|—|Claro|Perfeito|Ótimo/);
  });

  it('respeita modos de autorizacao piloto_unico, allowlist e aberto', () => {
    expect(telefonePermitidoNaAllowlist({
      variantes: ['5551981680978', '555181680978'],
      allowlist: []
    })).toBe(false);
    expect(telefonePermitidoNaAllowlist({
      variantes: ['5551981680978'],
      allowlist: [],
      modo: 'allowlist'
    })).toBe(false);
    expect(telefonePermitidoNaAllowlist({
      variantes: ['555181680978'],
      allowlist: ['5511999990000', '5551981680978'],
      modo: 'allowlist'
    })).toBe(true);
    expect(telefonePermitidoNaAllowlist({
      variantes: ['5551981680978'],
      allowlist: [],
      modo: 'aberto'
    })).toBe(true);
    expect(resolverDestinoAutorizado({
      telefone: '51981680978',
      allowlist: [],
      modo: 'aberto'
    })).toBe('5551981680978');
  });

  it('decide cooldown e reenvio sem regressao', () => {
    expect(decidirAcaoCadastroDiretoWhatsapp({
      contaRecemCriada: true,
      whatsappConectado: false,
      textoMensagem: 'Oi',
      ultimoEnvioEmMs: null,
      agoraMs: 1000
    })).toBe('enviar_inicial');

    expect(decidirAcaoCadastroDiretoWhatsapp({
      contaRecemCriada: false,
      whatsappConectado: false,
      textoMensagem: 'oi?',
      ultimoEnvioEmMs: 1000,
      agoraMs: 1000 + COOLDOWN_CODIGO_CONEXAO_MS - 1
    })).toBe('em_cooldown');

    expect(decidirAcaoCadastroDiretoWhatsapp({
      contaRecemCriada: false,
      whatsappConectado: false,
      textoMensagem: 'expirou, manda outro',
      ultimoEnvioEmMs: 1000,
      agoraMs: 1000 + COOLDOWN_CODIGO_CONEXAO_MS
    })).toBe('reenviar_codigo');
  });
});

describe('caso de uso cadastro direto via WhatsApp', () => {
  it('cria conta Auth sem pushName, envia codigo isolado, respeita cooldown e reenvia depois', async () => {
    let relogio = 10_000;
    const { contas, repositorio, cadastrarNovoMedico } = criarEstadoEmMemoria();
    let seq = 0;
    const geradorCodigo: GeradorCodigoConexaoWhatsapp = {
      gerarCodigo: vi.fn(async () => {
        seq++;
        return {
          ok: true,
          jaConectado: false,
          pairingCode: seq === 1 ? 'ABCD1234' : 'WXYZ5678',
          nomeInstancia: 'medico_teste'
        };
      })
    };
    const aoCriarConta = vi.fn();
    const servico = criarServicoCadastroDiretoWhatsapp({
      repositorio,
      authAdminService: { cadastrarNovoMedico },
      geradorCodigo,
      painelUrl: 'https://noto.example.test',
      agora: () => relogio,
      aoCriarConta
    });

    const primeiro = await servico({ telefone: '5551981680978', textoMensagem: 'Oi Noto' });
    expect(primeiro.tratado).toBe(true);
    expect(primeiro.contaNova).toBe(true);
    expect(primeiro.baloes[1]).toBe('ABCD-1234');
    expect(cadastrarNovoMedico).toHaveBeenCalledExactlyOnceWith({ telefone: '5551981680978' });
    expect(aoCriarConta).toHaveBeenCalledOnce();
    expect(contas.get('5551981680978')).toBeTruthy();

    // Mensagem dentro do cooldown nao gera codigo novo nem recria conta
    relogio += 5_000;
    const emCooldown = await servico({ telefone: '5551981680978', textoMensagem: 'como faço?' });
    expect(emCooldown.tratado).toBe(true);
    expect(emCooldown.baloes[0]).toContain('código que acabei de mandar');
    expect(geradorCodigo.gerarCodigo).toHaveBeenCalledTimes(1);

    // Apos cooldown, reenvia codigo novo reutilizando a mesma conta
    relogio += COOLDOWN_CODIGO_CONEXAO_MS;
    const reenvio = await servico({ telefone: '5551981680978', textoMensagem: 'expirou, manda outro' });
    expect(reenvio.tratado).toBe(true);
    expect(reenvio.contaNova).toBe(false);
    expect(reenvio.baloes[1]).toBe('WXYZ-5678');
    expect(cadastrarNovoMedico).toHaveBeenCalledTimes(1);
    expect(geradorCodigo.gerarCodigo).toHaveBeenCalledTimes(2);
  });

  it('passa direto para o agente quando o WhatsApp ja esta conectado', async () => {
    const { contas, repositorio, cadastrarNovoMedico } = criarEstadoEmMemoria();
    contas.set('5551981680978', {
      contaId: 'conta-1',
      usuarioId: 'user-1',
      medicoId: 'med-1',
      whatsappConectado: true
    });
    const geradorCodigo: GeradorCodigoConexaoWhatsapp = { gerarCodigo: vi.fn() };
    const aoAssumirAtendimento = vi.fn();
    const servico = criarServicoCadastroDiretoWhatsapp({
      repositorio,
      authAdminService: { cadastrarNovoMedico },
      geradorCodigo
    });

    const r = await servico({
      telefone: '5551981680978',
      textoMensagem: 'Quero emitir uma nota',
      aoAssumirAtendimento
    });
    expect(r).toEqual({ tratado: false, contaId: 'conta-1', baloes: [] });
    expect(aoAssumirAtendimento).not.toHaveBeenCalled();
    expect(cadastrarNovoMedico).not.toHaveBeenCalled();
    expect(geradorCodigo.gerarCodigo).not.toHaveBeenCalled();
  });

  it('oferece fallback com link do painel quando Evolution nao gera codigo', async () => {
    const { repositorio, cadastrarNovoMedico } = criarEstadoEmMemoria();
    const geradorCodigo: GeradorCodigoConexaoWhatsapp = {
      gerarCodigo: vi.fn(async () => ({ ok: false, pairingCode: null }))
    };
    const servico = criarServicoCadastroDiretoWhatsapp({
      repositorio,
      authAdminService: { cadastrarNovoMedico },
      geradorCodigo,
      painelUrl: 'https://noto.example.test'
    });

    const r = await servico({ telefone: '5551981680978', textoMensagem: 'Oi' });
    expect(r.tratado).toBe(true);
    expect(r.baloes[0]).toContain('Criei sua conta no Noto');
    expect(r.baloes[2]).toBe('https://noto.example.test');
  });
});

describe('integracao HTTP no webhook do agente + boas-vindas pos-pareamento', () => {
  it('cria conta e envia codigo direto no WhatsApp sem chamar IA; apos parear, passa a conversa ao agente', async () => {
    const { contas, repositorio, cadastrarNovoMedico } = criarEstadoEmMemoria();
    const boasVindasReservadas = new Set<string>();
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('distinct conta_id')) {
        const variantes = (params[0] as string[]) ?? [];
        for (const v of variantes) {
          const estado = contas.get(v);
          if (estado) return { rows: [{ conta_id: estado.contaId }] };
        }
        return { rows: [] };
      }
      if (sql.includes('from medicos')) {
        return { rows: [{ id: 'med-5551981680978', nome_completo: 'Dra. Carla Lima' }] };
      }
      if (/^select w\.conta_id, u\.nome, u\.telefone/.test(sql)) {
        const estado = contas.get('5551981680978');
        if (!estado?.whatsappConectado) return { rows: [] };
        return { rows: [{ conta_id: estado.contaId, nome: 'Médico 0978', telefone: '5551981680978' }] };
      }
      if (/^insert into noto_boas_vindas_pareamento/.test(sql)) {
        const contaId = String(params[1]);
        if (boasVindasReservadas.has(contaId)) return { rows: [] };
        boasVindasReservadas.add(contaId);
        return { rows: [{ conta_id: contaId }] };
      }
      if (/^update noto_boas_vindas_pareamento/.test(sql)) {
        return { rows: [] };
      }
      throw new Error(`SQL nao previsto: ${sql}`);
    });

    const geradorCodigo: GeradorCodigoConexaoWhatsapp = {
      gerarCodigo: vi.fn(async () => ({
        ok: true,
        jaConectado: false,
        pairingCode: 'PQRS9876',
        nomeInstancia: 'medico_555198168097'
      }))
    };
    const cadastroDiretoWhatsapp = criarServicoCadastroDiretoWhatsapp({
      repositorio,
      authAdminService: { cadastrarNovoMedico },
      geradorCodigo,
      painelUrl: 'https://noto.example.test'
    });
    const enviar = vi.fn().mockResolvedValue(true);
    const modeloTeste = new ScriptedModel([[assistantMessage('Me diz qual agenda voce usa.')]]);
    const app = express();
    app.use(express.json());
    app.use('/webhook/evolution', criarRouterWebhookAgente({
      pool: { query } as unknown as pg.Pool,
      ativo: true,
      envioAtivo: true,
      segredo: 'segredo-teste',
      instancia: 'noto_assistente',
      allowlist: [],
      modoAutorizacao: 'aberto',
      cadastroDiretoWhatsapp,
      modeloTeste,
      consultarStatus: async () => ({
        tribemd: { salvo: false, conectada: false },
        amplimed: { salvo: false, conectada: false }
      }),
      enviar
    }));

    const msg1 = {
      instance: 'noto_assistente',
      event: 'messages.upsert',
      data: {
        key: { id: 'msg-novo-1', remoteJid: '5551981680978@s.whatsapp.net', fromMe: false },
        message: { conversation: 'Oi, quero usar o Noto' }
      }
    };

    await comServidor(app, async postar => {
      const r1 = await postar(msg1);
      expect(r1.status).toBe(200);
      expect(modeloTeste.calls).toHaveLength(0);
      expect(enviar.mock.calls.map(c => c[1])).toEqual([
        expect.stringContaining('Criei sua conta no Noto'),
        'PQRS-9876',
        expect.stringContaining('Se o código expirar')
      ]);

      // Entrega duplicada do mesmo webhook nao reenvia codigo
      const r1Dup = await postar(msg1);
      expect(r1Dup.status).toBe(200);
      expect(enviar).toHaveBeenCalledTimes(3);

      // Usuario conclui o pareamento -> boas-vindas pos-pareamento em modo aberto
      const atual = contas.get('5551981680978')!;
      contas.set('5551981680978', { ...atual, whatsappConectado: true });
      const enviarBoasVindas = vi.fn().mockResolvedValue(true);
      const okBoasVindas = await enviarBoasVindasAposPareamento({
        pool: { query } as unknown as pg.Pool,
        ativo: true,
        nomeInstancia: 'medico_555198168097',
        allowlist: [],
        modoAutorizacao: 'aberto',
        enviar: enviarBoasVindas
      });
      expect(okBoasVindas).toBe(true);
      expect(enviarBoasVindas).toHaveBeenCalledOnce();

      // Mensagem seguinte ja cai normalmente no agente de IA
      const msg2 = {
        instance: 'noto_assistente',
        event: 'messages.upsert',
        data: {
          key: { id: 'msg-pos-pareamento-2', remoteJid: '5551981680978@s.whatsapp.net', fromMe: false },
          message: { conversation: 'Uso TribeMD' }
        }
      };
      const r2 = await postar(msg2);
      expect(r2.status).toBe(200);
      expect(modeloTeste.calls).toHaveLength(1);
    });
  });

  it('mantem fail-closed quando modoAutorizacao eh allowlist vazia ou piloto_unico', async () => {
    const enviar = vi.fn().mockResolvedValue(true);
    const cadastroDiretoWhatsapp = vi.fn();
    const app = express();
    app.use(express.json());
    app.use('/webhook/evolution', criarRouterWebhookAgente({
      pool: { query: vi.fn() } as unknown as pg.Pool,
      ativo: true,
      envioAtivo: true,
      segredo: 'segredo-teste',
      instancia: 'olheiro_noto',
      allowlist: [],
      modoAutorizacao: 'allowlist',
      cadastroDiretoWhatsapp,
      consultarStatus: async () => ({
        tribemd: { salvo: false, conectada: false },
        amplimed: { salvo: false, conectada: false }
      }),
      enviar
    }));

    await comServidor(app, async postar => {
      const r = await postar({
        instance: 'olheiro_noto',
        event: 'messages.upsert',
        data: {
          key: { id: 'msg-contato-pessoal', remoteJid: '5551999991111@s.whatsapp.net', fromMe: false },
          message: { conversation: 'Oi, tudo bem?' }
        }
      });
      expect(r.status).toBe(204);
    });
    expect(cadastroDiretoWhatsapp).not.toHaveBeenCalled();
    expect(enviar).not.toHaveBeenCalled();
  });
});
