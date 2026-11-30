import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import { createServer } from 'node:http';
import { ScriptedModel, assistantMessage, functionCall } from '@openai/agents/testing';
import { carregarConfig } from '../src/config.js';
import {
  listarTelefonesContatosAtuais,
  telefoneEstaNosContatosAtuais
} from '../src/conta/contatos-autorizados-postgres.js';
import { criarRouterWebhookAgente } from '../src/agente/webhook.js';
import {
  DossiePesquisaAgendaSchema,
  DossiePesquisaWhatsappSchema
} from '../src/agente/subagentes/contratos-pesquisa.js';
import {
  SaidaEspecialistaEmissaoSchema,
  SaidaEspecialistaOnboardingSchema
} from '../src/agente/subagentes/contratos-especialistas.js';
import { criarFerramentaEspecialistaOnboarding } from '../src/agente/especialistas/criar-especialista-onboarding.js';
import { criarFerramentaEspecialistaEmissao } from '../src/agente/especialistas/criar-especialista-emissao.js';
import {
  ajustarParaJanelaComercialSpMs,
  converterProximaAcaoParaAgendamento
} from '../src/agente/regras/normalizar-acao-agendada.js';
import { PostgresAcoesAgendadasRepositorio } from '../src/agente/acoes-agendadas-repositorio.js';
import {
  criarWorkerAcoesAgendadas,
  TOKEN_SILENCIO_SEM_NOVIDADE
} from '../src/agente/worker-acoes-agendadas.js';
import {
  formatarFollowupCasoTravado,
  identificarCasosTravados
} from '../src/agente/rotina-proativa-regras.js';
import { criarMotorRotinaProativa } from '../src/agente/rotina-proativa-worker.js';
import type { CasoEmissaoRegistro } from '../src/emissao/caso-emissao-repositorio.js';

function criarBancoAcoesMemoria() {
  const linhas: Array<Record<string, unknown>> = [];
  let seq = 1;

  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    if (s.includes('from public.noto_acoes_agendadas') && s.includes('chave_dedup = $2')) {
      const achado = linhas.find(
        l => l.conta_id === params[0] && l.chave_dedup === params[1] && ['agendada', 'em_execucao'].includes(String(l.estado))
      );
      return { rows: achado ? [{ id: achado.id }] : [] };
    }
    if (s.startsWith('insert into public.noto_acoes_agendadas')) {
      const id = `acao-${seq++}`;
      linhas.push({
        id,
        conta_id: params[0],
        telefone_contratante: params[1],
        origem: params[2],
        tipo: params[3],
        motivo: params[4],
        objetivo: params[5],
        alvo: params[6],
        chave_dedup: params[7],
        oportunidades: JSON.parse(String(params[8] ?? '[]')),
        estado: 'agendada',
        executar_em: params[9],
        repetir_a_cada_min: params[10],
        execucoes: 0,
        max_execucoes: params[11],
        requer_contato: params[12],
        condicao_parada: params[13],
        ultimo_erro: null
      });
      return { rows: [{ id }] };
    }
    if (s.startsWith('update public.noto_acoes_agendadas') && s.includes('set telefone_contratante =')) {
      const item = linhas.find(l => l.id === params[0]);
      if (item) {
        item.objetivo = params[4];
        item.executar_em = params[7];
        item.repetir_a_cada_min = params[8];
      }
      return { rows: [], rowCount: item ? 1 : 0 };
    }
    if (s.startsWith('with proximo as')) {
      const vencida = linhas.find(l => l.estado === 'agendada');
      if (!vencida) return { rows: [] };
      vencida.estado = 'em_execucao';
      return { rows: [{ ...vencida }] };
    }
    if (s.startsWith('update public.noto_acoes_agendadas set estado = \'concluida\'')) {
      const item = linhas.find(l => l.id === params[0]);
      if (item) {
        item.estado = 'concluida';
        item.execucoes = params[1];
      }
      return { rows: [], rowCount: item ? 1 : 0 };
    }
    if (s.startsWith('update public.noto_acoes_agendadas set estado = \'agendada\'')) {
      const item = linhas.find(l => l.id === params[0]);
      if (item) {
        item.estado = 'agendada';
        item.execucoes = params[1];
        item.executar_em = params[2];
        item.ultimo_erro = params[3];
      }
      return { rows: [], rowCount: item ? 1 : 0 };
    }
    if (s.startsWith('select id, conta_id')) {
      return {
        rows: linhas.filter(l => l.conta_id === params[0] && ['agendada', 'em_execucao'].includes(String(l.estado)))
      };
    }
    if (s.startsWith('select id, nome_completo from public.medicos')) {
      return { rows: [{ id: 'med-1', nome_completo: 'Dra. Alice Xavier' }] };
    }
    return { rows: [] };
  });

  return { linhas, pool: { query } as any };
}

describe('acesso restrito a contatos atuais, schemas Zod de subagentes e cron autônomo', () => {
  it('mantém notoCadastroAberto fechado fora de testes por padrão e valida contatos atuais', async () => {
    const cfgProd = carregarConfig({ NODE_ENV: 'production' });
    expect(cfgProd.notoCadastroAberto).toBe(false);
    const cfgAberto = carregarConfig({ NODE_ENV: 'production', NOTO_CADASTRO_ABERTO: 'true' });
    expect(cfgAberto.notoCadastroAberto).toBe(true);

    const fakePool = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes('select distinct')) {
          return { rows: [{ tel: '555193904763' }, { tel: '5551993904763' }, { tel: '51981936133' }] };
        }
        const variantes = (params[0] as string[]) ?? [];
        const existe = variantes.includes('555193904763');
        return { rows: existe ? [{ '?column?': 1 }] : [] };
      })
    } as any;

    const lista = await listarTelefonesContatosAtuais(fakePool);
    expect(lista).toEqual(['555193904763', '5551993904763', '51981936133']);
    expect(await telefoneEstaNosContatosAtuais(fakePool, '5551993904763')).toBe(true);
    expect(await telefoneEstaNosContatosAtuais(fakePool, '5511977776666')).toBe(false);

    // Webhook em allowlist fechada bloqueia desconhecido e aceita contato existente.
    const envios: Array<{ tel: string; texto: string }> = [];
    const cadastroDireto = vi.fn().mockResolvedValue({
      continuarNoAgente: true,
      jaConectado: true,
      mensagens: []
    });
    const webhookPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('from usuarios')) return { rows: [{ conta_id: 'c1' }] };
        if (sql.includes('from medicos')) return { rows: [{ id: 'med-1', nome_completo: 'Dra. Alice Xavier' }] };
        return { rows: [] };
      })
    } as any;
    const router = criarRouterWebhookAgente({
      pool: webhookPool,
      ativo: true,
      envioAtivo: true,
      segredo: 'segredo-teste',
      instancia: 'noto_assist',
      allowlist: [],
      modoAutorizacao: 'allowlist',
      autorizarTelefoneExtra: tel => telefoneEstaNosContatosAtuais(fakePool, tel),
      cadastroDiretoWhatsapp: cadastroDireto,
      modeloTeste: new ScriptedModel([[assistantMessage('Oi! Estou por aqui.')]]),
      consultarStatus: vi.fn().mockResolvedValue({
        tribemd: { salvo: false, conectada: false, conectadoEm: null },
        amplimed: { salvo: false, conectada: false, conectadoEm: null }
      }),
      enviar: async (tel, texto) => {
        envios.push({ tel, texto });
        return true;
      }
    });

    const app = express();
    app.use(express.json());
    app.use('/webhook/evolution', router);
    const server = createServer(app);
    await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
    try {
      const port = (server.address() as { port: number }).port;
      const rEstranho = await fetch(`http://127.0.0.1:${port}/webhook/evolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-webhook-secret': 'segredo-teste' },
        body: JSON.stringify({
          instance: 'noto_assist',
          event: 'messages.upsert',
          data: {
            key: { id: 'm-stranger', remoteJid: '5511977776666@s.whatsapp.net', fromMe: false },
            message: { conversation: 'Quero usar o Noto' }
          }
        })
      });
      expect(rEstranho.status).toBe(204);
      expect(cadastroDireto).not.toHaveBeenCalled();
      expect(envios).toHaveLength(0);

      const rAtual = await fetch(`http://127.0.0.1:${port}/webhook/evolution`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-webhook-secret': 'segredo-teste' },
        body: JSON.stringify({
          instance: 'noto_assist',
          event: 'messages.upsert',
          data: {
            key: { id: 'm-atual', remoteJid: '555193904763@s.whatsapp.net', fromMe: false },
            message: { conversation: 'Oi Noto' }
          }
        })
      });
      expect(rAtual.status).toBe(200);
      expect(envios.length).toBeGreaterThan(0);
    } finally {
      await new Promise<void>((ok, err) => server.close(e => (e ? err(e) : ok())));
    }
  });

  it('exige oportunidadesRelacionadas e proximaAcaoAutomatica nos schemas Zod e captura retorno dos especialistas', async () => {
    expect(DossiePesquisaWhatsappSchema.safeParse({
      ok: true, emAndamentoSegundoPlano: false, resumoExecutivo: 'Ok', casos: []
    }).success).toBe(false);
    expect(DossiePesquisaAgendaSchema.safeParse({
      ok: true, agendaConectada: false, usaAgendaFisica: true, provedor: null, atendimentos: [], observacao: 'Ok'
    }).success).toBe(false);
    expect(SaidaEspecialistaOnboardingSchema.safeParse({ ok: true, resumoExecutivo: 'Ok' }).success).toBe(false);
    expect(SaidaEspecialistaEmissaoSchema.safeParse({ ok: true, resumoExecutivo: 'Ok' }).success).toBe(false);

    const acoesDetectadas: Array<{ origem: string; motivo: string; repeticao: number | null }> = [];
    const espOnb = criarFerramentaEspecialistaOnboarding({
      onboarding: {
        consultarEstadoConta: vi.fn().mockResolvedValue({
          agenda: { conectada: true, provedor: 'whatsapp_web', usaAgendaFisica: true },
          profissionais: [{ id: 'med-1', nomeCompleto: 'Dra. Alice Xavier', certificadoValido: false, dadosFiscaisProntos: false }],
          preferenciasCompletas: false,
          fiscalPronto: false
        }),
        enviarLinkCertificadoIndividual: vi.fn().mockResolvedValue({ ok: true, url: 'https://noto.test/c/a1-tok' })
      },
      modelo: new ScriptedModel([
        [functionCall('enviar_link_certificado_profissional', { profissional: 'Dra. Alice Xavier', tipo: 'certificado', substituirExistente: false }, { callId: 'c-a1' })],
        [assistantMessage(JSON.stringify({
          ok: true,
          resumoExecutivo: 'Link de A1 enviado.',
          pendenciasRestantes: ['certificado_a1'],
          oportunidadesRelacionadas: [{
            tipo: 'certificado_ou_fiscal_pendente',
            alvo: 'Dra. Alice Xavier',
            remoteJid: null,
            descricaoCurta: 'Certificado A1 ainda não enviado.',
            acaoSugerida: 'Conferir a cada 3h se o A1 chegou antes de cobrar de novo.',
            prioridade: 'alta'
          }],
          proximaAcaoAutomatica: {
            deveAgendar: true,
            tipo: 'verificar_periodicamente',
            motivo: 'aguardando_certificado_a1_ou_fiscal',
            objetivo: 'Checar se o Certificado A1 já foi salvo no cofre e retomar notas paradas.',
            alvoPacienteOuContato: 'Dra. Alice Xavier',
            atrasoMinutos: 180,
            repetirACadaMinutos: 180,
            maxExecucoes: 4,
            requerContatoComUsuarioAoDespertar: false,
            condicaoParada: 'Certificado A1 válido'
          }
        }))]
      ]),
      registrar: vi.fn(),
      aoDetectarProximaAcaoAutomatica: ev => {
        acoesDetectadas.push({
          origem: ev.origem,
          motivo: ev.proximaAcao.motivo,
          repeticao: ev.proximaAcao.repetirACadaMinutos
        });
      }
    })! as unknown as { invoke: (ctx: unknown, args: string) => Promise<string> };

    const outOnb = JSON.parse(await espOnb.invoke(undefined, JSON.stringify({ input: 'Enviar A1 para Dra. Alice' })));
    expect(outOnb.proximaAcaoAutomatica.deveAgendar).toBe(true);
    expect(acoesDetectadas).toEqual([{
      origem: 'especialista_onboarding',
      motivo: 'aguardando_certificado_a1_ou_fiscal',
      repeticao: 180
    }]);

    const espEmis = criarFerramentaEspecialistaEmissao({
      onboarding: {
        consultarEmissoesConta: vi.fn().mockResolvedValue({ notas: [] })
      },
      modelo: new ScriptedModel([
        [functionCall('consultar_emissoes_conta', {}, { callId: 'c-em' })],
        [assistantMessage(JSON.stringify({
          ok: true,
          resumoExecutivo: 'Nenhuma nota pendente na fila no momento.',
          casosPendentes: [],
          oportunidadesRelacionadas: [],
          proximaAcaoAutomatica: {
            deveAgendar: true,
            tipo: 'agendar_retorno_unico',
            motivo: 'aguardando_cpf_ou_dados_paciente',
            objetivo: 'Reabrir conversa da Natielle para ver se enviou CPF.',
            alvoPacienteOuContato: 'Natielle',
            atrasoMinutos: 60,
            repetirACadaMinutos: null,
            maxExecucoes: 1,
            requerContatoComUsuarioAoDespertar: false,
            condicaoParada: 'CPF localizado'
          }
        }))]
      ]),
      registrar: vi.fn(),
      aoDetectarProximaAcaoAutomatica: ev => {
        acoesDetectadas.push({
          origem: ev.origem,
          motivo: ev.proximaAcao.motivo,
          repeticao: ev.proximaAcao.repetirACadaMinutos
        });
      }
    })! as unknown as { invoke: (ctx: unknown, args: string) => Promise<string> };

    await espEmis.invoke(undefined, JSON.stringify({ input: 'Conferir fila de emissões' }));
    expect(acoesDetectadas).toHaveLength(2);
    expect(acoesDetectadas[1]).toEqual({
      origem: 'especialista_emissao',
      motivo: 'aguardando_cpf_ou_dados_paciente',
      repeticao: null
    });
  });

  it('normaliza janelas, deduplica, executa e reagenda ações autônomas e silencia quando sem novidade', async () => {
    const madrugadaMs = Date.parse('2026-11-24T02:00:00-03:00');
    const ajustadoContato = ajustarParaJanelaComercialSpMs(madrugadaMs, true);
    const ajustadoSilencioso = ajustarParaJanelaComercialSpMs(madrugadaMs, false);
    expect(ajustadoContato).toBe(Date.parse('2026-11-24T08:30:00-03:00'));
    expect(ajustadoSilencioso).toBe(madrugadaMs);

    const banco = criarBancoAcoesMemoria();
    const repo = new PostgresAcoesAgendadasRepositorio(banco.pool);

    const dtoPeriodico = converterProximaAcaoParaAgendamento({
      origem: 'pesquisador_whatsapp',
      agoraMs: Date.parse('2026-11-24T10:00:00-03:00'),
      proximaAcao: {
        deveAgendar: true,
        tipo: 'verificar_periodicamente',
        motivo: 'aguardando_data_ou_comprovante_consulta',
        objetivo: 'Conferir se Natielle respondeu a data da consulta.',
        alvoPacienteOuContato: 'Natielle',
        atrasoMinutos: 60,
        repetirACadaMinutos: 120,
        maxExecucoes: 3,
        requerContatoComUsuarioAoDespertar: false,
        condicaoParada: 'Data confirmada'
      }
    })!;

    const r1 = await repo.agendar({ ...dtoPeriodico, contaId: 'c1', telefoneContratante: '555193904763' });
    const r2 = await repo.agendar({ ...dtoPeriodico, contaId: 'c1', telefoneContratante: '555193904763' });
    expect(r1.acao).toBe('criada');
    expect(r2.acao).toBe('atualizada');
    expect(banco.linhas).toHaveLength(1);

    const enviados: string[] = [];
    let ciclo = 0;
    const worker = criarWorkerAcoesAgendadas({
      pool: banco.pool,
      painelUrl: 'https://noto.test',
      modeloTeste: new ScriptedModel([
        [assistantMessage(TOKEN_SILENCIO_SEM_NOVIDADE)],
        [assistantMessage('Natielle confirmou a data da consulta (04/11) e já deixei tudo pronto para a nota.')]
      ]),
      consultarStatusAgendas: vi.fn().mockResolvedValue({
        tribemd: { salvo: false, conectada: false, conectadoEm: null },
        amplimed: { salvo: false, conectada: false, conectadoEm: null }
      }),
      carregarContextoMemoria: async () => null,
      carregarMemoriaNucleo: async () => null,
      criarOnboardingAutonomo: () => ({}),
      enviarWhatsappContratante: async (_c, _t, txt) => {
        ciclo++;
        enviados.push(txt);
        return true;
      },
      registrarMensagemSaida: async () => undefined
    });

    // 1ª execução silenciosa: nada mudou -> não incomoda o médico e reagenda
    expect(await worker.processarProxima()).toBe(true);
    expect(enviados).toHaveLength(0);
    expect(banco.linhas[0]?.estado).toBe('agendada');
    expect(banco.linhas[0]?.execucoes).toBe(1);

    // 2ª execução com novidade -> avisa o contratante e atualiza execução
    expect(await worker.processarProxima()).toBe(true);
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toContain('Natielle');
    expect(banco.linhas[0]?.execucoes).toBe(2);
    expect(ciclo).toBe(1);
  });

  it('cobre todos os estados travados na rotina proativa e retoma casos esperando prontidão fiscal', async () => {
    const agoraMs = Date.parse('2026-11-24T14:00:00-03:00');
    const ontem = '2026-11-23T10:00:00-03:00';
    const baseCaso = (estado: CasoEmissaoRegistro['estado'], id: string): CasoEmissaoRegistro => ({
      id, contaId: 'c1', medicoId: 'm1', origem: 'comprovante_medico', chaveIdempotencia: id,
      estado, pacienteNome: 'Natielle', pacienteTelefone: '5551988887777', pacienteCpf: null,
      pagadorNome: null, pagadorCpfHash: null, atendimentoExternoId: null, dataConsulta: '2026-11-09',
      valorCentavos: 2500, aprovadoPeloMedico: false, ambiente: 'homologacao', origemMensagemChave: null,
      solicitacaoId: null, notaFiscalId: null, erroMotivo: null, criadoEm: ontem, atualizadoEm: ontem
    });

    const casos = [
      baseCaso('aguardando_aprovacao_medico', 'ap1'),
      baseCaso('aguardando_esclarecimento', 'es1'),
      baseCaso('aguardando_prontidao_fiscal', 'pr1')
    ];
    const travados = identificarCasosTravados({ casos, agoraMs, jaAvisados: new Set() });
    expect(travados.map(c => c.id)).toEqual(['ap1', 'es1', 'pr1']);
    expect(formatarFollowupCasoTravado(casos[0]!)).toContain('esperando seu OK');

    const enviadas: string[] = [];
    const retomar = vi.fn().mockResolvedValue({
      retomados: 1,
      enfileirados: 1,
      pacientesEnfileirados: ['Natielle']
    });
    const motor = criarMotorRotinaProativa({
      pool: {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('from public.noto_casos_emissao')) {
            return { rows: [{ conta_id: 'c1', telefone: '555193904763' }] };
          }
          return { rows: [] };
        })
      } as any,
      repositorioCasos: {
        listarChavesConsultasComNota: async () => new Set<string>(),
        listarAbertosOuRecentes: async () => []
      },
      lerHorariosDoDia: async () => [],
      lerFinalizadosDoDiaDetalhado: async () => [],
      prepararEmissaoProativa: vi.fn(),
      retomarProntidaoFiscal: retomar,
      enviarTextoMedico: async (_c, _t, txt) => {
        enviadas.push(txt);
        return true;
      },
      agora: () => new Date(agoraMs)
    });

    await motor.executarCiclo();
    expect(retomar).toHaveBeenCalledWith('c1');
    expect(enviadas[0]).toContain('Retomei agora a nota de Natielle');
  });
});
