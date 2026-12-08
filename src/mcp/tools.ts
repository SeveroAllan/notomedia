import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type pg from 'pg';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EmissaoApiRepositorio } from '../api/nfse/emissao-api-repositorio.js';
import { processarSolicitacaoEmissaoApi } from '../api/nfse/processar-solicitacao-emissao-api.js';
import { consultarSolicitacaoPorRef } from '../api/nfse/consultar-solicitacao-por-ref.js';
import { consultarStatusOnboarding } from '../onboarding/io/consultar-status-onboarding.js';
import { processarOnboardingXml } from '../onboarding/fluxos/processar-onboarding-xml.js';
import { confirmarParametrosFiscais } from '../onboarding/fluxos/confirmar-parametros-fiscais.js';
import { adotarReferenciaConsentida } from '../onboarding/fluxos/consentimento-fiscal.js';
import { carregarCertificadoMedico } from '../io/fiscal/carregar-certificado-medico.js';
import { extrairChavesCertificado } from '../io/fiscal/extrair-chaves-certificado.js';
import { salvarPerfilProfissional } from '../io/postgres/salvar-perfil-profissional.js';
import { salvarPreferenciasMedico } from '../conta/salvar-preferencias-medico.js';
import { aprovacaoPainelSchema, pesquisaPainelSchema } from '../cadastro/revisao-painel.js';
import { conectarInstanciaWhatsappMedico } from '../onboarding/io/conectar-instancia-whatsapp-medico.js';
import { consultarStatusInstanciaWhatsapp } from '../onboarding/io/consultar-status-instancia-whatsapp.js';
import type { AdnNfseClient } from '../io/fiscal/adn-nfse-client.js';
import type { PostgresCadastro } from '../cadastro/postgres-cadastro.js';
import type { criarCofreContas } from '../cofre/router.js';
import { consultarPaginaObscura } from '../desenvolvedor/obscura-browser.js';
import {
  cruzarOportunidades,
  extrairResumoUltimaNota,
  type AtendimentoAgendaResumo
} from '../oportunidades/analisar-oportunidades.js';

export interface ContextoMedicoMcp {
  medicoId: string;
  usuarioId: string;
}

export interface DepsToolsMcp {
  pool: pg.Pool;
  supabase: SupabaseClient;
  emissaoApiRepo: EmissaoApiRepositorio;
  cadastroRepo: PostgresCadastro;
  adnNfseClient: AdnNfseClient;
  cofres: ReturnType<typeof criarCofreContas>;
  config: {
    encryptionKey: string;
    appPepper: string;
    preparacaoFiscalAtiva: boolean;
    evolutionApiUrl: string;
    evolutionGlobalApiKey: string;
    evolutionWebhookSecret: string;
    appWebhookUrl: string;
    obscuraCdpUrl?: string;
    obscuraCdpToken?: string;
  };
  retomarDadosProfissionais: (medicoId: string) => Promise<void>;
  aoConectarWhatsapp?: (medicoId: string) => void;
  linksCertificado?: { solicitarLink: (medicoId: string) => Promise<{ ok: boolean; motivo: string }> };
}

function responderJson(dados: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(dados) }]
  };
}

function responderErro(mensagem: string, detalhes?: unknown) {
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: JSON.stringify({ ok: false, detalhe: mensagem, ...(detalhes ? { detalhes } : {}) }) }]
  };
}

/**
 * Registra todas as tools do Noto no servidor MCP para a conta autenticada.
 * Exclui login/OTP e nunca recebe nem expõe senhas, e-mails de acesso, certificados A1 ou segredos.
 */
export function registrarToolsNoto(server: McpServer, deps: DepsToolsMcp, contexto: ContextoMedicoMcp) {
  const { medicoId, usuarioId } = contexto;

  // --- NFS-e ---
  server.registerTool('nfse_emitir', {
    description: 'Solicita a emissão de uma NFS-e na fila para um atendimento médico.',
    inputSchema: {
      ref: z.string().min(1).max(100).describe('Referência única da solicitação de emissão'),
      valor: z.number().positive().describe('Valor do serviço em reais (ex: 350.00)'),
      paciente: z.object({
        cpf: z.string().min(11).describe('CPF do paciente/tomador'),
        nome: z.string().min(2).describe('Nome completo do paciente/tomador'),
        telefone: z.string().optional().describe('Telefone do paciente com DDD')
      }),
      discriminacao: z.string().optional().describe('Descrição customizada do serviço'),
      datasConsultas: z.string().optional().describe('Datas das consultas relacionadas')
    }
  }, async (entrada) => {
    const resposta = await processarSolicitacaoEmissaoApi({ ...entrada, medicoId }, { repositorio: deps.emissaoApiRepo });
    if (!resposta.ok) return responderErro(resposta.erro.mensagem, resposta.erro);
    return responderJson(resposta.resposta);
  });

  server.registerTool('nfse_consultar', {
    description: 'Consulta o status, chave de acesso, XML e PDF de uma NFS-e pela referência.',
    inputSchema: {
      ref: z.string().min(1).max(100).describe('Referência única da solicitação de NFS-e')
    }
  }, async ({ ref }) => {
    const resultado = await consultarSolicitacaoPorRef({ medicoId, ref }, deps.emissaoApiRepo);
    if (!resultado.ok) return responderErro(resultado.erro.mensagem, resultado.erro);
    return responderJson(resultado.dados);
  });

  // --- Onboarding e Parâmetros Fiscais (sem upload direto de certificado/senha) ---
  server.registerTool('onboarding_status', {
    description: 'Consulta o status geral do onboarding do médico (dados, certificado, WhatsApp e parâmetros fiscais).',
    inputSchema: {}
  }, async () => {
    let status = await consultarStatusOnboarding(deps.pool, medicoId, deps.config.preparacaoFiscalAtiva);
    if (status.passos.passo3CertificadoValido && !status.passos.passo4WhatsappConectado) {
      const conexao = await consultarStatusInstanciaWhatsapp(deps.pool, {
        medicoId,
        evolutionUrl: deps.config.evolutionApiUrl,
        evolutionApiKey: deps.config.evolutionGlobalApiKey,
        aoConectar: deps.aoConectarWhatsapp
      });
      if (conexao.ok && conexao.conectado) {
        status = await consultarStatusOnboarding(deps.pool, medicoId, deps.config.preparacaoFiscalAtiva);
      }
    }
    return responderJson({ ok: true, medicoId, status });
  });

  server.registerTool('onboarding_salvar_nome', {
    description: 'Atualiza o nome completo do médico/usuário no onboarding.',
    inputSchema: {
      nome: z.string().trim().min(2).describe('Nome completo do médico')
    }
  }, async ({ nome }) => {
    await deps.pool.query('update usuarios set nome = $2, atualizado_em = now() where id = $1', [usuarioId, nome]);
    await deps.pool.query('update medicos set nome_completo = $2, atualizado_em = now() where id = $1', [medicoId, nome]);
    return responderJson({ ok: true, nome, medicoId });
  });

  server.registerTool('onboarding_enviar_link_certificado', {
    description: 'Envia um link seguro e descartável para o médico subir seu certificado A1 (.pfx/.p12) e senha fora do chat. O agente nunca recebe o arquivo, a senha ou a URL do token.',
    inputSchema: {}
  }, async () => {
    if (!deps.linksCertificado) return responderErro('Envio de link de certificado indisponível no momento.');
    const resultado = await deps.linksCertificado.solicitarLink(medicoId);
    if (!resultado.ok) return responderErro(resultado.motivo || 'Não foi possível enviar o link do certificado.');
    return responderJson({ ok: true, enviado: true, motivo: resultado.motivo });
  });

  server.registerTool('onboarding_buscar_referencia_adn', {
    description: 'Busca automaticamente a última NFS-e no ADN usando o certificado A1 já armazenado no cofre seguro.',
    inputSchema: {}
  }, async () => {
    try {
      const certificado = await carregarCertificadoMedico(deps.pool, deps.supabase, medicoId);
      if (!certificado) return responderErro('Certificado A1 ainda não cadastrado.');
      const titular = extrairChavesCertificado(certificado.pfxBuffer, certificado.senhaCertificado);
      if (!titular.documentoTitular || !titular.validoAte || titular.validoAte < new Date()
        || (titular.validoDe && titular.validoDe > new Date())) {
        return responderErro('O certificado precisa estar válido e identificar seu titular.');
      }
      const consulta = await deps.adnNfseClient.buscarNfseMaisRecente(
        certificado.pfxBuffer,
        certificado.senhaCertificado,
        titular.documentoTitular
      );
      const fiscal = await processarOnboardingXml({
        pool: deps.pool,
        supabase: deps.supabase,
        documentoTitularEsperado: titular.documentoTitular,
        chaveCriptografia: deps.config.encryptionKey,
        pepperCpf: deps.config.appPepper
      }, medicoId, consulta.documento.xml);
      const adocaoFiscal = await adotarReferenciaConsentida(
        { pool: deps.pool, preparacaoFiscalAtiva: Boolean(deps.config.preparacaoFiscalAtiva) },
        medicoId,
        fiscal.parametros.dadosReformaTributaria.hash
      );
      return responderJson({ ...fiscal, medicoId, fonte: 'adn', nsu: consulta.documento.nsu, adocaoFiscal });
    } catch (err: any) {
      return responderErro(err?.message || 'Não foi possível buscar a nota de referência no ADN.');
    }
  });

  server.registerTool('onboarding_importar_xml', {
    description: 'Importa manualmente o XML de uma NFS-e de referência para extrair parâmetros fiscais.',
    inputSchema: {
      xmlString: z.string().min(10).describe('Conteúdo XML da NFS-e de referência')
    }
  }, async ({ xmlString }) => {
    try {
      const certificado = await carregarCertificadoMedico(deps.pool, deps.supabase, medicoId);
      if (!certificado) return responderErro('Cadastre o certificado A1 antes de importar a nota de referência.');
      const documentoTitularEsperado = extrairChavesCertificado(certificado.pfxBuffer, certificado.senhaCertificado).documentoTitular;
      if (!documentoTitularEsperado) return responderErro('Não foi possível identificar o titular do certificado.');
      const resultado = await processarOnboardingXml({
        pool: deps.pool,
        documentoTitularEsperado,
        supabase: deps.supabase,
        chaveCriptografia: deps.config.encryptionKey,
        pepperCpf: deps.config.appPepper
      }, medicoId, xmlString);
      return responderJson({ ...resultado, medicoId });
    } catch (err: any) {
      return responderErro(err?.message || 'Falha ao processar XML');
    }
  });

  server.registerTool('onboarding_confirmar_fiscal', {
    description: 'Confirma ou adota os parâmetros fiscais extraídos para liberar a emissão de NFS-e.',
    inputSchema: {
      razaoSocial: z.string().optional(),
      especialidade: z.string().optional(),
      aliquotaIss: z.number().optional(),
      serieDps: z.string().optional(),
      proximoNumeroDps: z.number().int().optional(),
      opcaoSimplesNacional: z.enum(['nao_optante', 'mei', 'me_epp']).optional(),
      parametrosEmissao: z.unknown().optional(),
      referenciaHash: z.string().optional(),
      usarReferencia: z.boolean().optional()
    }
  }, async (entrada) => {
    try {
      await confirmarParametrosFiscais(
        deps.pool,
        entrada.usarReferencia === true
          ? { medicoId, referenciaHash: entrada.referenciaHash, usarReferencia: true }
          : { ...entrada, medicoId, usarReferencia: false }
      );
      return responderJson({ ok: true, mensagem: 'Parâmetros fiscais confirmados com sucesso', medicoId });
    } catch (err: any) {
      return responderErro(err?.message || 'Erro ao confirmar parâmetros fiscais');
    }
  });

  // --- Conta, Perfil Profissional e Preferências ---
  server.registerTool('conta_atualizar_perfil', {
    description: 'Atualiza nome, CRM e RQE do perfil profissional do médico (sem alterar credenciais ou e-mail).',
    inputSchema: {
      nome: z.string().trim().min(2).optional(),
      crm: z.string().trim().optional(),
      rqe: z.string().trim().optional()
    }
  }, async (entrada) => {
    try {
      const perfil = await salvarPerfilProfissional(deps.pool, { medicoId, usuarioId, ...entrada });
      await deps.retomarDadosProfissionais(medicoId);
      return responderJson({ ok: true, ...perfil });
    } catch (err: any) {
      return responderErro(err?.message || 'Erro ao atualizar perfil');
    }
  });

  server.registerTool('conta_atualizar_preferencias', {
    description: 'Atualiza preferências operacionais do médico (ex: solicitar CPF direto ao paciente).',
    inputSchema: {
      solicitarCpfDiretoPaciente: z.boolean().describe('Se true, solicita CPF diretamente ao paciente')
    }
  }, async ({ solicitarCpfDiretoPaciente }) => {
    try {
      const resultado = await salvarPreferenciasMedico(deps.pool, { medicoId, solicitarCpfDiretoPaciente });
      return responderJson({ ok: true, ...resultado });
    } catch (err: any) {
      return responderErro(err?.message || 'Erro ao salvar preferências');
    }
  });

  server.registerTool('cadastro_consultar_revisao', {
    description: 'Consulta os dados profissionais (nome, CRM, RQE) em revisão no painel.',
    inputSchema: {}
  }, async () => {
    const revisao = await deps.cadastroRepo.revisaoPainel(medicoId);
    return responderJson({ ok: true, revisao });
  });

  server.registerTool('cadastro_pesquisar_registro', {
    description: 'Pesquisa registro profissional (nome completo, CRM, RQE) via OpenSerp.',
    inputSchema: pesquisaPainelSchema.shape
  }, async (entrada) => {
    try {
      const revisao = await deps.cadastroRepo.pesquisarPainel(medicoId, entrada);
      return responderJson({ ok: true, revisao });
    } catch (err: any) {
      return responderErro(err?.message || 'Não foi possível pesquisar o registro profissional.');
    }
  });

  server.registerTool('cadastro_aprovar_revisao', {
    description: 'Aprova os dados profissionais revisados pelo médico.',
    inputSchema: aprovacaoPainelSchema.shape
  }, async (entrada) => {
    try {
      const revisao = await deps.cadastroRepo.aprovarPainel(medicoId, entrada);
      return responderJson({ ok: true, revisao });
    } catch (err: any) {
      return responderErro(err?.message || 'Não foi possível aprovar os dados profissionais.');
    }
  });

  // --- WhatsApp ---
  server.registerTool('whatsapp_conectar', {
    description: 'Inicia a conexão do WhatsApp do consultório via código de pareamento ou QR Code.',
    inputSchema: {
      telefoneConsultorio: z.string().optional().describe('Telefone do consultório com DDD'),
      modoConexao: z.enum(['codigo', 'qrcode']).optional().describe('Modo de pareamento')
    }
  }, async ({ telefoneConsultorio, modoConexao }) => {
    const revisao = await deps.cadastroRepo.revisaoPainel(medicoId);
    if (!revisao.aprovado) {
      return responderErro('Revise e aprove os dados profissionais antes de conectar o WhatsApp.');
    }
    const resultado = await conectarInstanciaWhatsappMedico(deps.pool, {
      medicoId,
      telefoneConsultorio,
      modoConexao,
      evolutionUrl: deps.config.evolutionApiUrl,
      evolutionApiKey: deps.config.evolutionGlobalApiKey,
      appWebhookUrl: deps.config.appWebhookUrl,
      webhookSecret: deps.config.evolutionWebhookSecret,
      aoConectar: deps.aoConectarWhatsapp
    });
    return responderJson({ ...resultado, medicoId });
  });

  server.registerTool('whatsapp_status', {
    description: 'Consulta o status de conexão do WhatsApp do consultório em tempo real.',
    inputSchema: {}
  }, async () => {
    const resultado = await consultarStatusInstanciaWhatsapp(deps.pool, {
      medicoId,
      evolutionUrl: deps.config.evolutionApiUrl,
      evolutionApiKey: deps.config.evolutionGlobalApiKey,
      aoConectar: deps.aoConectarWhatsapp
    });
    return responderJson({ ...resultado, medicoId });
  });

  // --- Cofre e Agendas (Link seguro para login humano/subagent, nunca credenciais diretas) ---
  server.registerTool('cofre_enviar_link_acesso', {
    description: 'Envia um link seguro e temporário do cofre para o médico preencher suas credenciais de agenda (TribeMD ou Amplimed). O agente nunca recebe senha, e-mail ou token do link.',
    inputSchema: {
      agenda: z.enum(['tribemd', 'amplimed']).describe('Sistema de agenda médica'),
      reenvio: z.boolean().optional().describe('Se true, usa mensagem de reenvio'),
      contatoTelefone: z.string().optional().describe('Telefone alternativo do operador autorizado')
    }
  }, async ({ agenda, reenvio, contatoTelefone }) => {
    if (!deps.cofres.links) {
      return responderErro('Envio de link de cofre indisponível no momento.');
    }
    const resultado = await deps.cofres.links.solicitarLinkCofre(medicoId, agenda, { reenvio, contatoTelefone });
    if (!resultado.ok) return responderErro(resultado.motivo || 'Não foi possível enviar o link do cofre.', resultado);
    return responderJson({ ok: true, agenda, enviado: true, motivo: resultado.motivo });
  });

  server.registerTool('cofre_status_agendas', {
    description: 'Consulta o status de conexão das agendas TribeMD e Amplimed e indica qual está ativa.',
    inputSchema: {}
  }, async () => {
    const [agendas, ativa] = await Promise.all([
      deps.cofres.statusAgendas(medicoId),
      deps.cofres.statusAgenda(medicoId)
    ]);
    return responderJson({ ok: true, agendas, ativa });
  });

  server.registerTool('cofre_tribemd_reconectar', {
    description: 'Reconecta a sessão TribeMD usando as credenciais já criptografadas no cofre.',
    inputSchema: {}
  }, async () => responderJson({ ok: true, cofre: await deps.cofres.tribemd.reconectar(medicoId) }));

  server.registerTool('cofre_tribemd_desconectar', {
    description: 'Desconecta a sessão ativa da agenda TribeMD.',
    inputSchema: {}
  }, async () => responderJson({ ok: true, cofre: await deps.cofres.tribemd.desconectar(medicoId) }));

  server.registerTool('cofre_tribemd_excluir', {
    description: 'Exclui as credenciais e sessão armazenadas da agenda TribeMD no cofre.',
    inputSchema: {}
  }, async () => responderJson({ ok: true, cofre: await deps.cofres.tribemd.excluir(medicoId) }));

  server.registerTool('cofre_tribemd_consultar_agenda', {
    description: 'Dispara a leitura assíncrona dos atendimentos na agenda TribeMD.',
    inputSchema: {}
  }, async () => responderJson({ ok: true, cofre: await deps.cofres.tribemd.consultar(medicoId) }));

  server.registerTool('cofre_tribemd_resultado', {
    description: 'Obtém o status e o resultado da última leitura da agenda TribeMD.',
    inputSchema: {}
  }, async () => responderJson({ ok: true, ...(await deps.cofres.tribemd.resultado(medicoId)) }));

  server.registerTool('cofre_tribemd_detalhe_atendimento', {
    description: 'Busca os detalhes ao vivo de um atendimento específico na agenda TribeMD.',
    inputSchema: {
      atendimentoId: z.string().min(1).describe('ID do atendimento no TribeMD')
    }
  }, async ({ atendimentoId }) => responderJson({
    ok: true,
    detalhe: await deps.cofres.detalheAoVivo(medicoId, atendimentoId)
  }));

  server.registerTool('cofre_amplimed_reconectar', {
    description: 'Reverifica e reconecta a agenda Amplimed usando as credenciais já armazenadas no cofre.',
    inputSchema: {}
  }, async () => responderJson({ ok: true, cofre: await deps.cofres.amplimed.reconectar(medicoId) }));

  server.registerTool('cofre_amplimed_excluir', {
    description: 'Exclui as credenciais e sessão armazenadas da agenda Amplimed no cofre.',
    inputSchema: {}
  }, async () => responderJson({ ok: true, cofre: await deps.cofres.amplimed.excluir(medicoId) }));

  server.registerTool('cofre_amplimed_ler_agenda', {
    description: 'Lê os atendimentos da agenda Amplimed em um intervalo de datas (YYYY-MM-DD).',
    inputSchema: {
      desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Data inicial (YYYY-MM-DD)'),
      hoje: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Data final (YYYY-MM-DD)'),
      comDetalhes: z.boolean().optional().describe('Se true, busca detalhes dos atendimentos'),
      codigoProfissional: z.string().optional().describe('Código do profissional no Amplimed')
    }
  }, async ({ desde, hoje, comDetalhes, codigoProfissional }) => responderJson(
    await deps.cofres.lerAgendaAmplimed(medicoId, desde, hoje, comDetalhes, codigoProfissional)
  ));

  server.registerTool('cofre_amplimed_listar_profissionais', {
    description: 'Lista os profissionais disponíveis na agenda Amplimed conectada.',
    inputSchema: {}
  }, async () => responderJson(await deps.cofres.listarProfissionaisAmplimed(medicoId)));

  server.registerTool('cofre_amplimed_detalhe_atendimento', {
    description: 'Busca os detalhes ao vivo de um atendimento específico na agenda Amplimed.',
    inputSchema: {
      idExterno: z.string().min(1).describe('ID externo do atendimento no Amplimed')
    }
  }, async ({ idExterno }) => responderJson({
    ok: true,
    detalhe: await deps.cofres.detalheAmplimedAoVivo(medicoId, idExterno)
  }));

  // --- Navegador Obscura (para consultas públicas controladas sem expor rede interna ou segredos) ---
  server.registerTool('navegador_consultar_pagina', {
    description: 'Abre uma página web pública no navegador Obscura (via CDP) e extrai título e texto visível.',
    inputSchema: {
      url: z.string().url().describe('URL pública (https://...) para consultar'),
      esperarMs: z.number().int().min(0).max(5000).optional().describe('Tempo opcional de espera após carregamento (ms)')
    }
  }, async ({ url, esperarMs }) => {
    if (!deps.config.obscuraCdpUrl) {
      return responderErro('Navegador Obscura não configurado (OBSCURA_CDP_URL ausente).');
    }
    try {
      const pagina = await consultarPaginaObscura(
        deps.config.obscuraCdpUrl,
        deps.config.obscuraCdpToken,
        url,
        { esperarMs }
      );
      return responderJson({ ok: true, ...pagina });
    } catch (err: any) {
      return responderErro(err?.message || 'Não foi possível consultar a página no Obscura.');
    }
  });

  // --- Análise de Oportunidades (Última nota + datas na descrição + agenda + notas no Noto) ---
  server.registerTool('oportunidades_analisar', {
    description: 'Analisa a última nota emitida (inclusive datas de consulta na descrição para reembolso), localiza quando o paciente foi atendido na agenda e lista os atendimentos realizados que ainda estão sem nota.',
    inputSchema: {
      diasAtras: z.number().int().min(1).max(90).optional().describe('Janela de dias para buscar na agenda (padrão: 30)'),
      atendimentosAgenda: z.array(z.object({
        idExterno: z.string().optional(),
        data: z.string(),
        hora: z.string().nullable().optional(),
        pacienteNome: z.string(),
        status: z.string().nullable().optional(),
        valorCentavos: z.number().nullable().optional()
      })).optional().describe('Opcional: atendimentos já lidos da agenda pelo subagente')
    }
  }, async ({ diasAtras, atendimentosAgenda: atendimentosInput }) => {
    try {
      const janelaDias = diasAtras ?? 30;
      const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
      const dataInicio = new Date(Date.now() - janelaDias * 86_400_000)
        .toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

      // 1. Última nota emitida (ADN via A1 salvo)
      let ultimaNota = null;
      const certificado = await carregarCertificadoMedico(deps.pool, deps.supabase, medicoId).catch(() => null);
      if (certificado) {
        const titular = extrairChavesCertificado(certificado.pfxBuffer, certificado.senhaCertificado);
        if (titular.documentoTitular) {
          const consulta = await deps.adnNfseClient
            .buscarNfseMaisRecente(certificado.pfxBuffer, certificado.senhaCertificado, titular.documentoTitular)
            .catch(() => null);
          if (consulta?.documento?.xml) {
            ultimaNota = extrairResumoUltimaNota(consulta.documento.xml);
          }
        }
      }

      // 2. Atendimentos da agenda (usa os fornecidos ou lê a agenda ativa)
      let atendimentosAgenda: AtendimentoAgendaResumo[] = atendimentosInput ?? [];
      if (!atendimentosInput) {
        const ativa = await deps.cofres.statusAgenda(medicoId).catch(() => ({ nome: null, conectada: false }));
        if (ativa.nome === 'amplimed' && ativa.conectada) {
          const r = await deps.cofres.lerAgendaAmplimed(medicoId, dataInicio, hoje, false);
          if (r.ok) {
            atendimentosAgenda = r.dias.flatMap((d: any) =>
              (d.eventos || []).map((ev: any) => ({
                idExterno: ev.idExterno,
                data: d.data,
                hora: ev.hora ?? null,
                pacienteNome: ev.pacienteNome || '',
                status: ev.status ?? null
              }))
            );
          }
        } else if (ativa.nome === 'tribemd' && ativa.conectada) {
          const r = await deps.cofres.tribemd.resultado(medicoId);
          const consultas = (r.resultado as any)?.consultas ?? [];
          atendimentosAgenda = consultas.map((c: any) => ({
            idExterno: c.id,
            data: String(c.data || '').slice(0, 10),
            hora: c.hora ?? null,
            pacienteNome: c.paciente || c.nome || '',
            status: c.status ?? null
          }));
        }
      }

      // 3. Notas já emitidas ou na fila do Noto
      const emitidasRes = await deps.pool.query(
        `select p.nome_completo, s.datas_consultas_texto, s.criado_em, s.valor_servico_centavos, s.status
         from solicitacoes_emissao s
         left join pacientes p on p.id = s.paciente_id
         where s.medico_id = $1 and s.criado_em >= $2::date`,
        [medicoId, dataInicio]
      ).catch(() => ({ rows: [] as any[] }));

      const notasJaEmitidasNoNoto = emitidasRes.rows.map((row: any) => ({
        pacienteNome: String(row.nome_completo || ''),
        dataConsulta: row.datas_consultas_texto ? String(row.datas_consultas_texto).slice(0, 10) : null,
        valorCentavos: row.valor_servico_centavos ?? null,
        status: String(row.status || '')
      }));

      const analise = cruzarOportunidades({
        ultimaNota,
        atendimentosAgenda,
        notasJaEmitidasNoNoto
      });

      return responderJson({ ok: true, ...analise });
    } catch (err: any) {
      return responderErro(err?.message || 'Não foi possível analisar oportunidades.');
    }
  });
}
