import express from 'express';
import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { ScriptedModel, assistantMessage, functionCall } from '@openai/agents/testing';
import {
  criarFerramentasPesquisaSubagentes,
  executarSubagentePesquisadorWhatsapp
} from '../src/agente/ferramentas-pesquisa-subagentes.js';
import { criarSubagentePesquisadorAgenda } from '../src/agente/subagentes/pesquisador-agenda.js';
import { criarSubagentePesquisadorWhatsapp } from '../src/agente/subagentes/pesquisador-whatsapp.js';
import {
  PROXIMA_ACAO_NENHUMA,
  type DossiePesquisaPaciente,
  type DossiePesquisaWhatsapp
} from '../src/agente/subagentes/contratos-pesquisa.js';
import { decidirRespostaImprevisto } from '../src/emissao/regras/decidir-resposta-imprevisto.js';
import { PREFERENCIAS_EMISSAO_VAZIAS } from '../src/conta/preferencias-emissao.js';
import { dentroJanelaVarreduraSemAgenda } from '../src/agente/rotina-proativa-regras.js';
import { criarMotorRotinaProativa } from '../src/agente/rotina-proativa-worker.js';
import { criarRouterWebhookPareamento } from '../src/whatsapp/webhook-pareamento.js';

function baseDossie(parcial?: Partial<DossiePesquisaPaciente>): DossiePesquisaPaciente {
  return {
    alvo: {
      remoteJid: '12345@lid',
      telefone: '5551988887777',
      nomeContato: 'Renata Medina',
      pagadorNome: 'Renata Medina da Silva'
    },
    consulta: {
      dataConsultaIso: '2026-11-18',
      confiancaData: 'alta',
      vinculoPagamento: 'ultima_consulta',
      datasCandidatas: ['2026-11-18'],
      hipoteseData: null,
      justificativaCurta: 'Combinado para 18/11 às 15h.'
    },
    valores: {
      valorReferenciaCentavos: 35_000,
      origemValorReferencia: 'conversa_medico_secretaria',
      valorComprovanteCentavos: 35_000,
      exigeConsultaContratantePorValorMenor: false,
      detalheDivergencia: null
    },
    tomador: {
      nomeCompletoCivil: 'Renata Medina da Silva',
      cpfEncontrado: true,
      cpfMascarado: '***.982.247-**',
      email: 'renata@exemplo.com',
      cep: '90010150',
      origemDadosTomador: 'xmls_emitidos_adn',
      pagadorEhTerceiro: false
    },
    comprovante: {
      mensagemId: 'MSG-1',
      dataPagamentoIso: '2026-11-18',
      identificadorTransacao: 'PIX-1'
    },
    provaExaustao: {
      fontesConsultadas: [
        { fonte: 'comprovante_recibo', status: 'encontrado', motivoIndisponibilidade: null, observacao: null },
        { fonte: 'historico_texto_whatsapp', status: 'encontrado', motivoIndisponibilidade: null, observacao: null },
        { fonte: 'anexo_pdf_conversa', status: 'nao_encontrado', motivoIndisponibilidade: null, observacao: null },
        { fonte: 'cadastro_pacientes_db', status: 'nao_encontrado', motivoIndisponibilidade: null, observacao: null },
        { fonte: 'xmls_emitidos_adn', status: 'encontrado', motivoIndisponibilidade: null, observacao: null }
      ],
      esgotouTodasFontesAlcancaveis: true,
      lacunasIrresolutas: [],
      fontesBloqueadasSemAcesso: []
    },
    ...parcial
  };
}

describe('Fase 2/3/4 — Subagentes Read-Only, Imprevistos, Overflow e Rotina 17h-17h55', () => {
  it('subagentes pesquisadores não possuem nenhuma ferramenta de escrita ou envio', () => {
    const pw = criarSubagentePesquisadorWhatsapp({
      varrerComprovantes: vi.fn(),
      lerHistoricoPaciente: vi.fn(),
      consultarXmlsEmitidosAdn: vi.fn(),
      consultarCadastroInterno: vi.fn()
    });
    const pa = criarSubagentePesquisadorAgenda({
      consultarEstadoConta: vi.fn(),
      consultarAgendaAtendimentos: vi.fn(),
      consultarEmissoesConta: vi.fn()
    });

    const nomesPw = pw.tools.map(t => t.name);
    const nomesPa = pa.tools.map(t => t.name);
    for (const proibido of ['preparar_emissao_nota', 'confirmar_ou_cancelar_emissao', 'enviar_link', 'salvar_preferencias']) {
      expect(nomesPw.some(n => n.includes(proibido))).toBe(false);
      expect(nomesPa.some(n => n.includes(proibido))).toBe(false);
    }
    expect(nomesPw).toContain('consultar_xmls_emitidos_adn');
    expect(nomesPw).toContain('conciliar_valor_conversa_com_comprovante');
  });

  it('pesquisador_whatsapp preserva remoteJid, consulta ADN e devolve dossiê estruturado', async () => {
    const lerHistoricoPaciente = vi.fn().mockResolvedValue({
      ok: true,
      encontrado: true,
      cpfEncontrado: false,
      cpfMascarado: null,
      nomeCompleto: 'Renata Medina',
      email: null,
      cep: null,
      telefone: '5551988887777',
      remoteJid: '12345@lid',
      dataConsultaProvavel: '2026-11-18',
      confiancaDataConsulta: 'alta',
      trechosAdministrativos: ['[2026-11-17] Consultório: Fica R$ 350, combinamos quinta 18/11 às 15h.'],
      origem: 'nao_encontrado',
      mensagensAnalisadas: 12,
      salvoNoCadastro: false
    });
    const consultarXmlsEmitidosAdn = vi.fn().mockResolvedValue({
      disponivel: true,
      notasNovasIndexadas: 1,
      tomador: {
        encontrado: true,
        cpfMascarado: '***.982.247-**',
        nomeCompleto: 'Renata Medina da Silva',
        email: 'renata@exemplo.com',
        cep: '90010150',
        telefone: '5551988887777',
        numeroNota: '1042',
        chaveAcesso: 'CH-1042',
        dataEmissaoIso: '2026-10-15',
        origem: 'adn' as const
      }
    });

    const dossieResposta = {
      ok: true,
      emAndamentoSegundoPlano: false,
      resumoExecutivo: 'CPF localizado no ADN.',
      casos: [baseDossie()],
      printsCapturados: [],
      oportunidadesRelacionadas: [],
      proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
    };
    const modelo = new ScriptedModel([
      [functionCall('ler_conversa_paciente_completa', { remoteJid: '12345@lid', telefone: null, nomeBusca: 'Renata', maxPaginas: 5 }, { callId: 'c1' })],
      [functionCall('consultar_xmls_emitidos_adn', { nomeBusca: 'Renata Medina', telefone: '5551988887777' }, { callId: 'c2' })],
      [assistantMessage(JSON.stringify(dossieResposta))]
    ]);

    const res = await executarSubagentePesquisadorWhatsapp({
      modelo,
      lerHistoricoPaciente,
      consultarXmlsEmitidosAdn
    }, 'Investigar Renata (remoteJid=12345@lid)');

    expect(lerHistoricoPaciente).toHaveBeenCalledWith(expect.objectContaining({ remoteJid: '12345@lid' }));
    expect(consultarXmlsEmitidosAdn).toHaveBeenCalledOnce();
    expect(res.ok).toBe(true);
    expect(res.casos[0]?.tomador.cpfEncontrado).toBe(true);
    modelo.assertComplete();
  });

  it('aplica as 3 respostas ao imprevisto: resolver sozinho, investigar mais e consultar usuário só após exaustão ou valor menor', () => {
    const prontidaoOk = { certificadoValido: true, dadosFiscaisProntos: true, ambiente: 'homologacao' as const, producaoLiberadaNaConta: false };

    // 1. Resolver sozinho
    const r1 = decidirRespostaImprevisto({
      dossie: baseDossie(),
      preferencias: { ...PREFERENCIAS_EMISSAO_VAZIAS, pedirAprovacaoAntesDeEmitir: false },
      prontidaoFiscal: prontidaoOk,
      aprovadoExplicitamente: false,
      ciclosInvestigacaoFeitos: 0,
      agendaDigitalConectada: false
    });
    expect(r1).toMatchObject({ tipo: 'resolver_sozinho', subacao: 'enfileirar' });

    // 2. Investigar mais (trava anti-prematuridade se ADN não foi tentado!)
    const semAdn = baseDossie({
      tomador: { nomeCompletoCivil: 'Renata', cpfEncontrado: false, cpfMascarado: null, email: null, cep: null, origemDadosTomador: null, pagadorEhTerceiro: false },
      provaExaustao: {
        fontesConsultadas: [{ fonte: 'historico_texto_whatsapp', status: 'nao_encontrado', motivoIndisponibilidade: null, observacao: null }],
        esgotouTodasFontesAlcancaveis: false,
        lacunasIrresolutas: ['cpf'],
        fontesBloqueadasSemAcesso: []
      }
    });
    const r2 = decidirRespostaImprevisto({
      dossie: semAdn,
      preferencias: PREFERENCIAS_EMISSAO_VAZIAS,
      prontidaoFiscal: prontidaoOk,
      aprovadoExplicitamente: false,
      ciclosInvestigacaoFeitos: 0,
      agendaDigitalConectada: false
    });
    expect(r2).toMatchObject({ tipo: 'investigar_mais' });

    // 3a. Consultar contratante quando entrou valor MENOR
    const valorMenor = baseDossie({
      valores: {
        valorReferenciaCentavos: 40_000,
        origemValorReferencia: 'conversa_medico_secretaria',
        valorComprovanteCentavos: 25_000,
        exigeConsultaContratantePorValorMenor: true,
        detalheDivergencia: 'Combinado R$ 400, pago R$ 250.'
      }
    });
    const r3Valor = decidirRespostaImprevisto({
      dossie: valorMenor,
      preferencias: PREFERENCIAS_EMISSAO_VAZIAS,
      prontidaoFiscal: prontidaoOk,
      aprovadoExplicitamente: true,
      ciclosInvestigacaoFeitos: 1,
      agendaDigitalConectada: false
    });
    expect(r3Valor).toMatchObject({ tipo: 'consultar_usuario', destino: 'contratante', motivo: 'VALOR_PAGO_MENOR_QUE_COMBINADO' });

    // 3b. Exaustão comprovada pede CPF ao paciente se autorizado
    const semCpfExaurido = baseDossie({
      tomador: { nomeCompletoCivil: 'Renata', cpfEncontrado: false, cpfMascarado: null, email: null, cep: null, origemDadosTomador: null, pagadorEhTerceiro: false }
    });
    const r3CpfPac = decidirRespostaImprevisto({
      dossie: semCpfExaurido,
      preferencias: { ...PREFERENCIAS_EMISSAO_VAZIAS, solicitarCpfDiretoPaciente: true },
      prontidaoFiscal: prontidaoOk,
      aprovadoExplicitamente: false,
      ciclosInvestigacaoFeitos: 3,
      agendaDigitalConectada: false
    });
    expect(r3CpfPac).toMatchObject({ tipo: 'consultar_usuario', destino: 'paciente', motivo: 'SOLICITAR_CPF_PACIENTE' });
  });

  it('quando pesquisa estoura janela síncrona, retorna andamento e dispara continuação para o Orquestrador', async () => {
    const modeloLento = new ScriptedModel([[functionCall('varrer_comprovantes_sem_nota', { dias: 30 }, { callId: 'v1' })], [assistantMessage(JSON.stringify({ ok: true, emAndamentoSegundoPlano: false, resumoExecutivo: 'Fim', casos: [], printsCapturados: [], oportunidadesRelacionadas: [], proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA }))]]);
    const varrerComprovantes = vi.fn(async () => {
      await new Promise(r => setTimeout(r, 80));
      return { ok: true, periodoDias: 30, conversasAnalisadas: 1, comprovantesEncontrados: 0, jaComNota: 0, pendentesSemNota: [] };
    });
    let promessaCapturada: Promise<DossiePesquisaWhatsapp> | null = null;
    const registrar = vi.fn();
    const tools = criarFerramentasPesquisaSubagentes({
      habilitarSubagentesPesquisa: true,
      modeloPesquisador: modeloLento,
      timeoutSincronoPesquisaMs: 15,
      pesquisadorWhatsappDeps: { varrerComprovantes },
      aoContinuarPesquisaBackground: ({ promessa }) => { promessaCapturada = promessa; }
    }, registrar);

    const pesqTool = tools.find(t => t.name === 'pesquisar_contexto_whatsapp')! as unknown as {
      invoke: (ctx: unknown, input: string) => Promise<string>;
    };
    const outRaw = await pesqTool.invoke(undefined, JSON.stringify({ objetivo: 'Varrer 30d' }));
    const out = typeof outRaw === 'string' ? JSON.parse(outRaw) : outRaw;

    expect(out.emAndamentoSegundoPlano).toBe(true);
    expect(promessaCapturada).not.toBeNull();
    const finalizado = await promessaCapturada!;
    expect(finalizado.ok).toBe(true);
  });

  it('rotina proativa sem agenda acompanha a cada 45 min no horário comercial (3d) e varre 14d às 17h, aceitando @lid no webhook', async () => {
    expect(dentroJanelaVarreduraSemAgenda({ hora: 16, minuto: 59 })).toBe(false);
    expect(dentroJanelaVarreduraSemAgenda({ hora: 17, minuto: 0 })).toBe(true);
    expect(dentroJanelaVarreduraSemAgenda({ hora: 17, minuto: 55 })).toBe(true);
    expect(dentroJanelaVarreduraSemAgenda({ hora: 17, minuto: 56 })).toBe(false);

    const dispararVarreduraSemAgenda = vi.fn().mockResolvedValue(undefined);
    let horaTeste = '2026-11-23T09:30:00Z'; // 06:30 SP -> fora do horário comercial (08h-20h)
    const motor = criarMotorRotinaProativa({
      pool: {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('from public.whatsapp_instancias')) {
            return { rows: [{ conta_id: 'conta-sem-agenda', telefone: '5551999990000' }] };
          }
          return { rows: [] };
        })
      } as unknown as Pick<pg.Pool, 'query'>,
      repositorioCasos: {
        listarChavesConsultasComNota: vi.fn().mockResolvedValue(new Set()),
        listarAbertosOuRecentes: vi.fn().mockResolvedValue([])
      },
      lerHorariosDoDia: vi.fn().mockResolvedValue([]),
      lerFinalizadosDoDiaDetalhado: vi.fn().mockResolvedValue([]),
      prepararEmissaoProativa: vi.fn(),
      enviarTextoMedico: vi.fn().mockResolvedValue(true),
      possuiAgendaDigitalConectada: vi.fn().mockResolvedValue(false),
      dispararVarreduraSemAgenda,
      agora: () => new Date(horaTeste)
    });

    await motor.executarCiclo();
    expect(dispararVarreduraSemAgenda).not.toHaveBeenCalled();

    horaTeste = '2026-11-23T18:20:00Z'; // 15:20 SP -> acompanha rápido (janela 3 dias)
    await motor.executarCiclo();
    horaTeste = '2026-11-23T18:35:00Z'; // 15:35 SP (< 45 min) -> respeita intervalo sem repetir
    await motor.executarCiclo();
    expect(dispararVarreduraSemAgenda).toHaveBeenCalledTimes(1);
    expect(dispararVarreduraSemAgenda).toHaveBeenLastCalledWith('conta-sem-agenda', '5551999990000', { dias: 3 });

    horaTeste = '2026-11-23T20:20:00Z'; // 17:20 SP (>= 45 min e dentro de 17h-17h55) -> janela ampla 14 dias
    await motor.executarCiclo();
    expect(dispararVarreduraSemAgenda).toHaveBeenCalledTimes(2);
    expect(dispararVarreduraSemAgenda).toHaveBeenLastCalledWith('conta-sem-agenda', '5551999990000', { dias: 14 });

    // Webhook de pareamento aceita mídia de @lid mesmo sem remoteJidAlt
    const aoReceberMensagemPaciente = vi.fn().mockResolvedValue(undefined);
    const app = express();
    app.use(express.json());
    app.use('/wpp', criarRouterWebhookPareamento({
      pool: { query: vi.fn() as never },
      segredo: 'seg-1',
      aoReceberMensagemPaciente
    }));
    const srv = await new Promise<import('node:http').Server>(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    try {
      const porta = (srv.address() as import('node:net').AddressInfo).port;
      await fetch(`http://127.0.0.1:${porta}/wpp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-webhook-secret': 'seg-1' },
        body: JSON.stringify({
          instance: 'medico_abc123456789',
          event: 'MESSAGES_UPSERT',
          data: {
            key: { id: 'M-LID-1', remoteJid: '9988776655@lid', fromMe: false },
            message: { imageMessage: { mimetype: 'image/jpeg', caption: 'Pix' } }
          }
        })
      });
      expect(aoReceberMensagemPaciente).toHaveBeenCalledWith(expect.objectContaining({
        remoteJid: '9988776655@lid',
        tipoMidia: 'imagem'
      }));
    } finally {
      await new Promise<void>(r => srv.close(() => r()));
    }
  });
});
