import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { mensagemBoasVindasPareamento } from '../src/agente/boas-vindas-pareamento.js';
import {
  criarServicoCadastroDiretoWhatsapp,
  type EstadoContaCadastroDireto,
  type RepositorioCadastroDiretoWhatsapp
} from '../src/onboarding/fluxos/cadastro-direto-whatsapp.js';
import { classificarRespostaAgendaInicial } from '../src/onboarding/regras/classificar-agenda-inicial.js';
import { criarRoteadorCanalWhatsapp } from '../src/whatsapp/roteador-canal-whatsapp.js';
import {
  classificarAnexoDomWweb,
  ehInstanciaWhatsappWeb,
  formatarCodigo8Digitos,
  nomeInstanciaWhatsappWeb,
  parseDataIdWhatsappWeb,
  parseTimestampPrePlainText
} from '../src/whatsapp-web/whatsapp-web-parser.js';
import type { CanalWhatsappClinica } from '../src/whatsapp-web/whatsapp-web-tipos.js';

describe('classificarRespostaAgendaInicial', () => {
  it('identifica agendas digitais conhecidas e roteia para Evolution API', () => {
    expect(classificarRespostaAgendaInicial('Uso TribeMD no consultório')).toMatchObject({
      definida: true,
      usaAgendaFisica: false,
      nomeAgenda: 'TribeMD',
      canalWhatsapp: 'evolution'
    });
    expect(classificarRespostaAgendaInicial('amplimed')).toMatchObject({
      definida: true,
      usaAgendaFisica: false,
      nomeAgenda: 'Amplimed',
      canalWhatsapp: 'evolution'
    });
    expect(classificarRespostaAgendaInicial('Tenho iClinic')).toMatchObject({
      definida: true,
      usaAgendaFisica: false,
      nomeAgenda: 'iClinic',
      canalWhatsapp: 'evolution'
    });
  });

  it('identifica consultório sem agenda digital e roteia apenas ele para WhatsApp Web', () => {
    expect(classificarRespostaAgendaInicial('Não uso agenda, faço tudo direto no WhatsApp')).toMatchObject({
      definida: true,
      usaAgendaFisica: true,
      canalWhatsapp: 'whatsapp_web'
    });
    expect(classificarRespostaAgendaInicial('Agenda física de papel')).toMatchObject({
      definida: true,
      usaAgendaFisica: true,
      canalWhatsapp: 'whatsapp_web'
    });
    expect(classificarRespostaAgendaInicial('WhatsApp')).toMatchObject({
      definida: true,
      usaAgendaFisica: true,
      canalWhatsapp: 'whatsapp_web'
    });
  });

  it('mantém indefinida quando a mensagem é apenas saudação genérica', () => {
    expect(classificarRespostaAgendaInicial('Oi, quero emitir notas')).toEqual({ definida: false });
  });
});

describe('cadastroDiretoWhatsapp com pergunta prévia de agenda', () => {
  function criarContextoTeste() {
    let estadoAtual: EstadoContaCadastroDireto | null = null;
    const chamadasEvolution: string[] = [];
    const chamadasWweb: string[] = [];
    let agoraMs = 1_700_000_000_000;

    const repositorio: RepositorioCadastroDiretoWhatsapp = {
      async buscarEstadoContaPorTelefone() {
        return estadoAtual;
      },
      async garantirMedicoPrincipal() {
        return 'medico-uuid-1';
      },
      async salvarEscolhaAgendaInicial({ usaAgendaFisica, nomeAgenda }) {
        if (!estadoAtual) return;
        estadoAtual = {
          ...estadoAtual,
          agendaInicialInformada: true,
          usaAgendaFisica,
          nomeAgendaInformada: nomeAgenda ?? null
        };
      }
    };

    const servico = criarServicoCadastroDiretoWhatsapp({
      repositorio,
      exigirAgendaAntesConexao: true,
      painelUrl: 'https://app.noto.test',
      agora: () => agoraMs,
      authAdminService: {
        async cadastrarNovoMedico() {
          estadoAtual = {
            contaId: 'conta-uuid-1',
            usuarioId: 'usuario-uuid-1',
            medicoId: 'medico-uuid-1',
            whatsappConectado: false,
            agendaInicialInformada: false,
            usaAgendaFisica: false,
            nomeAgendaInformada: null
          };
          return {
            usuarioId: 'usuario-uuid-1',
            medicoId: 'medico-uuid-1',
            authUserId: 'auth-1',
            papel: 'medico',
            ehNovoUsuario: true
          };
        }
      },
      geradorCodigo: {
        async gerarCodigo({ telefone }) {
          chamadasEvolution.push(telefone);
          return { ok: true, pairingCode: 'EVOL1234', nomeInstancia: 'medico_1' };
        }
      },
      geradorCodigoWhatsappWeb: {
        async gerarCodigo({ telefone }) {
          chamadasWweb.push(telefone);
          return { ok: true, pairingCode: 'WWEB5678', nomeInstancia: 'wweb_1' };
        }
      }
    });

    return {
      servico,
      chamadasEvolution,
      chamadasWweb,
      avancarMs: (ms: number) => {
        agoraMs += ms;
      }
    };
  }

  it('pergunta qual agenda usa antes de conectar e encaminha sem agenda digital para WhatsApp Web sem sofrer cooldown', async () => {
    const ctx = criarContextoTeste();
    const r1 = await ctx.servico({ telefone: '5511999990001', textoMensagem: 'Oi, quero começar' });
    expect(r1.tratado).toBe(true);
    expect(r1.contaNova).toBe(true);
    expect(r1.baloes.join(' ')).toContain('qual agenda você usa');
    expect(ctx.chamadasEvolution).toHaveLength(0);
    expect(ctx.chamadasWweb).toHaveLength(0);

    ctx.avancarMs(2_000);
    const r2 = await ctx.servico({
      telefone: '5511999990001',
      textoMensagem: 'Não tenho agenda, é só pelo WhatsApp'
    });
    expect(r2.tratado).toBe(true);
    expect(r2.pairingCode).toBe('WWEB5678');
    expect(r2.baloes.join(' ')).toContain('WWEB-5678');
    expect(r2.baloes.join(' ')).toContain('https://app.noto.test');
    expect(ctx.chamadasWweb).toHaveLength(1);
    expect(ctx.chamadasEvolution).toHaveLength(0);
  });

  it('encaminha quem informa agenda digital para Evolution API e economiza navegador virtual', async () => {
    const ctx = criarContextoTeste();
    await ctx.servico({ telefone: '5511999990002', textoMensagem: 'Olá' });
    ctx.avancarMs(2_000);
    const r2 = await ctx.servico({ telefone: '5511999990002', textoMensagem: 'Uso TribeMD' });

    expect(r2.tratado).toBe(true);
    expect(r2.pairingCode).toBe('EVOL1234');
    expect(r2.baloes.join(' ')).toContain('EVOL-1234');
    expect(ctx.chamadasEvolution).toHaveLength(1);
    expect(ctx.chamadasWweb).toHaveLength(0);
  });
});

describe('whatsapp-web-parser', () => {
  it('gera e identifica prefixo wweb_ exclusivo do navegador virtual', () => {
    const inst = nomeInstanciaWhatsappWeb('abcdef12-3456-7890-abcd-ef1234567890');
    expect(inst).toBe('wweb_abcdef123456');
    expect(ehInstanciaWhatsappWeb(inst)).toBe(true);
    expect(ehInstanciaWhatsappWeb('medico_abcdef123456')).toBe(false);
  });

  it('interpreta data-id, timestamp de mensagem antiga e anexos do DOM', () => {
    expect(parseDataIdWhatsappWeb('false_555199998888@c.us_3EB0ABCDEF')).toEqual({
      fromMe: false,
      remoteJid: '555199998888@s.whatsapp.net',
      mensagemId: '3EB0ABCDEF'
    });
    expect(parseDataIdWhatsappWeb('true_123456789012@lid_MSG99')).toEqual({
      fromMe: true,
      remoteJid: '123456789012@lid',
      mensagemId: 'MSG99'
    });

    const ts = parseTimestampPrePlainText('[14:35, 03/04/2025] Elisa Ferreira:');
    const dt = new Date(ts * 1000);
    expect(dt.getFullYear()).toBe(2025);
    expect(dt.getMonth()).toBe(3);
    expect(dt.getDate()).toBe(3);

    expect(classificarAnexoDomWweb({
      dataId: 'false_x@c.us_1',
      prePlainText: '',
      texto: 'comprovante.pdf',
      ehImagem: false,
      ehDocumento: true,
      nomeArquivo: 'comprovante.pdf'
    })).toEqual({
      tipoMidia: 'documento',
      ehPdf: true,
      ehXml: false,
      mimetype: 'application/pdf'
    });

    expect(formatarCodigo8Digitos('ab12 cd34')).toBe('AB12-CD34');
  });
});

describe('roteador-canal-whatsapp', () => {
  function criarCanalSpy(etiqueta: string, chamadas: string[]): CanalWhatsappClinica {
    return {
      listarContatosChats: async inst => { chamadas.push(`${etiqueta}:chats:${inst}`); return []; },
      listarMensagensMidia: async inst => { chamadas.push(`${etiqueta}:midia:${inst}`); return []; },
      listarMensagensDocumentos: async inst => { chamadas.push(`${etiqueta}:docs:${inst}`); return []; },
      listarMensagensTextoConversa: async (inst, jid) => { chamadas.push(`${etiqueta}:txt:${inst}:${jid}`); return []; },
      listarHistoricoCompletoConversa: async (inst, jid) => {
        chamadas.push(`${etiqueta}:hist:${inst}:${jid}`);
        return { mensagensTexto: [], documentosPdf: [] };
      },
      obterBase64MensagemMidia: async (inst, id) => { chamadas.push(`${etiqueta}:b64:${inst}:${id}`); return null; },
      enviarTexto: async params => { chamadas.push(`${etiqueta}:sendTxt:${params.instanciaNome}`); return { sucesso: true }; },
      enviarPdf: async params => { chamadas.push(`${etiqueta}:sendPdf:${params.instanciaNome}`); return { sucesso: true }; }
    };
  }

  it('separa instâncias wweb_ para WhatsApp Web e medico_ para Evolution API', async () => {
    const chamadas: string[] = [];
    const roteador = criarRoteadorCanalWhatsapp({
      evolution: criarCanalSpy('evo', chamadas) as any,
      whatsappWeb: criarCanalSpy('wweb', chamadas)
    });

    await roteador.listarHistoricoCompletoConversa('wweb_abc123', '555199990000@s.whatsapp.net');
    await roteador.enviarPdf({
      instanciaNome: 'wweb_abc123',
      contatoTelefone: '555199990000',
      pdfPathOuUrl: 'data:application/pdf;base64,AA==',
      nomeArquivo: 'nfse.pdf'
    });
    await roteador.listarContatosChats('medico_xyz999');
    await roteador.enviarTexto({
      instanciaNome: 'medico_xyz999',
      contatoTelefone: '555199990000',
      texto: 'Oi'
    });

    expect(chamadas).toEqual([
      'wweb:hist:wweb_abc123:555199990000@s.whatsapp.net',
      'wweb:sendPdf:wweb_abc123',
      'evo:chats:medico_xyz999',
      'evo:sendTxt:medico_xyz999'
    ]);
  });
});

describe('boas-vindas pareamento e UI web com escolha prévia de agenda', () => {
  it('adapta boas-vindas do WhatsApp Web para quem não usa agenda digital', () => {
    const msg = mensagemBoasVindasPareamento('Maria Clara', {
      informada: true,
      usaAgendaFisica: true,
      nomeAgenda: 'WhatsApp / Agenda física'
    });
    expect(msg).toContain('WhatsApp Web está conectado ao Noto');
    expect(msg).toContain('histórico completo');
  });

  it('direciona primeiro acesso web com agendaInicialInformada=false para stepAgendaView', async () => {
    const html = readFileSync(new URL('../src/ui/index.html', import.meta.url), 'utf8');
    expect(html).toContain('id="stepAgendaView"');
    expect(html).toContain('id="btnAlterarAgendaWhatsapp"');

    const inicio = html.indexOf('    async function carregarFluxoOnboarding(');
    const fim = html.indexOf('    function mostrarPasso(');
    const visoes: Array<number | string> = [];
    const el = () => ({ textContent: '', hidden: false, classList: { add() {}, remove() {} } });
    const ctx = createContext({
      sessaoAtual: { tokenAcesso: 'tok', usuario: { medicoId: 'med-1' } },
      medicoIdAlvoUrl: null,
      certificadoSolicitadoUrl: false,
      medicoIdSelecionado: () => 'med-1',
      cardOnboarding: el(),
      cardAuth: el(),
      localStorage: { setItem() {} },
      document: { getElementById: el },
      fetch: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          medicoId: 'med-1',
          status: {
            medicoId: 'med-1',
            nomeUsuario: 'Dra. Maria',
            agendaInicialInformada: false,
            canalWhatsapp: 'evolution',
            passos: {
              passo1Nome: false,
              passo2FiscalConfirmado: false,
              passo4WhatsappConectado: false,
              passo4WhatsappVinculado: false
            },
            liberadoParaEmitir: false
          }
        })
      }),
      efetuarLogout() {},
      showAlert() {},
      mostrarPasso: (p: number | string) => visoes.push(p),
      alternarAba() {},
      painelDisponivel: false,
      whatsappJaVinculado: false
    });
    runInContext(html.slice(inicio, fim), ctx);
    await runInContext('carregarFluxoOnboarding()', ctx);
    expect(visoes).toEqual(['agenda']);
  });
});
