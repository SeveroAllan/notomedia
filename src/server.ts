import { registrarDiagnosticoAuditoria } from './agente/diagnostico.js';
import { tratarComandoEmissaoWhatsApp, tratarPropostaEmissaoWhatsApp } from './io/postgres/postgres-emissao-whatsapp-repositorio.js';
import { createHmac, randomBytes } from 'node:crypto';
import { solicitarOtpEmail, autenticarComOtpEmail, type EnviarOtpEmail } from './otp/login-otp-email.js';
import { EnviarOtpEmailResend } from './io/resend/enviar-otp-email.js';
import { ComunicacaoHomologacao } from './whatsapp/comunicacao-homologacao.js';
import { criarCofreContas } from './cofre/router.js';
import { PostgresCadastro } from './cadastro/postgres-cadastro.js';
import { CadastroCertificado } from './cadastro/cadastro-certificado.js';
import { criarConsultaEmpresa, PesquisaRegistroIndisponivel } from './cadastro/consultas.js';
import { criarRouterStatusWhatsapp } from './whatsapp/status-router.js';
import { criarRouterCadastroPainel } from './cadastro/router-painel.js';
import { OpenSerpConsultaRegistro } from './cadastro/openserp-registro.js';
import { criarRouterNfse } from './api/nfse/nfse-router.js';
import { criarRouterWebhookAgente } from './agente/webhook.js';
import { consultarEstadoProntidaoConta } from './agente/estado-prontidao-conta.js';
import {
  notificarAgendaConectadaEIniciarProfissionais,
  notificarCertificadoSalvoEProximoPasso,
  notificarProfissionaisEEnviarLinksCertificados,
  notificarXmlSalvoEProximoPasso,
  type PortaEnvioOrquestracao
} from './agente/orquestrar-pos-cofre.js';
import { registrarAgendaFisicaConta, salvarPreferenciasEmissaoConta } from './conta/preferencias-emissao-repositorio.js';
import { executarImportacaoPdfsConta } from './emissao/executar-importacao-pdfs-conta.js';
import { executarBuscaDadosPacienteWhatsappConta } from './emissao/executar-busca-dados-paciente-conta.js';
import { executarVerificacaoComprovantesConta } from './emissao/executar-verificacao-comprovantes-conta.js';
import { criarCompactadorMemoriaOpenAi } from './agente/memoria/compactador-openai.js';
import { criarServicoMemoriaConversa } from './agente/memoria/gerenciar-memoria-conversa.js';
import { PostgresMemoriaRepositorio } from './agente/memoria/postgres-memoria-repositorio.js';
import { criarFonteBuscaOpenSerp, descobrirUrlAgendaOnline } from './agenda/descobrir-url-agenda-online.js';
import { criarConsultorAgendaConta } from './agenda/consultar-agenda-conta.js';
import { calcularJanelaDiasConsulta } from './agenda/filtrar-atendimentos-agenda.js';
import { criarTranscritorAudioOpenAi, resolverConfigTranscritorAudioEnv } from './midia/transcrever-audio-openai.js';
import { criarLeitorComprovanteOpenAi, resolverConfigLeitorComprovanteEnv } from './midia/ler-comprovante-openai.js';
import { montarInfraEmissaoConta } from './emissao/montar-emissao-conta-infra.js';
import { listarNotasEmitidasAdnConta } from './fiscal/indice-tomadores-adn-repositorio.js';
import { buscarDataConsultaNaConversaWhatsapp } from './whatsapp/buscar-data-consulta-conversa-whatsapp.js';
import {
  ehIndisponibilidadeGlobalSefin,
  iniciarWorkerCasosEmissao
} from './emissao/worker-casos-emissao.js';
import { PostgresEmissorDpsService } from './io/fiscal/postgres-emissor-dps-service.js';
import { SefinNacionalClient } from './io/fiscal/sefin-nacional-client.js';
import {
  processarCertificadoViaCofre,
  processarXmlViaCofre,
  reconsultarFiscalPeloCertificadoSalvo
} from './onboarding/fluxos/processar-certificado-cofre.js';
import { criarRouterWebhookPareamento } from './whatsapp/webhook-pareamento.js';
import { localizarContaExistentePorTelefone } from './agente/conta-existente.js';
import { enviarBoasVindasAposPareamento } from './agente/boas-vindas-pareamento.js';
import { gerarVariantesTelefoneBrasileiro } from './whatsapp/variantes-telefone-brasileiro.js';
import { separarBaloes } from './agente/baloes.js';
import { criarFiltroSaidaHumano } from './agente/filtro-saida-humano.js';
import { extrairCasosDeDossie } from './agente/memoria/casos-operacionais-regras.js';
import { PostgresCasosOperacionaisRepositorio } from './agente/memoria/casos-operacionais-repositorio.js';
import {
  ATRASO_FOLLOWUP_ASSUNTO_MIN,
  normalizarChaveAssunto,
  selecionarAssuntoParaAgendarFollowUp
} from './agente/memoria/assuntos-conversa-regras.js';
import { PostgresAssuntosConversaRepositorio } from './agente/memoria/assuntos-conversa-repositorio.js';
import { calcularProximoHorarioExecucaoMs } from './agente/regras/normalizar-acao-agendada.js';
import { montarBlocoEstadoVivo } from './agente/memoria/blocos-memoria-config.js';
import { PostgresBlocosMemoriaRepositorio } from './agente/memoria/blocos-memoria-repositorio.js';
import { criarServicoBlocosMemoria } from './agente/memoria/gerenciar-blocos-memoria.js';
import { criarConsolidadorBlocosOpenAi, criarConsolidadorSleepTime } from './agente/memoria/sleep-time-consolidacao.js';
import { criarMotorRotinaProativa } from './agente/rotina-proativa-worker.js';
import { criarOrquestradorInvestigacaoConta } from './agente/orquestrar-investigacao-conta.js';
import { criarRepositorioPrintsTemporarios } from './agente/repositorio-prints-temporarios.js';
import { despertarOrquestradorComDossie } from './agente/despertar-orquestrador-pesquisa.js';
import { montarPesquisaSubagentesParaConta } from './agente/montar-pesquisa-subagentes-conta.js';
import type { DependenciasOnboardingAutonomo } from './agente/ferramentas-onboarding-autonomo.js';
import type { ChaveMensagemCaso } from './emissao/caso-emissao-repositorio.js';
import {persistirDescobertaComprovada,persistirDescobertaAindaPendente} from './agente/descoberta-autenticada.js';
import { profissionaisIdentificados, descobrirProfissionaisDoFiltroAmplimed } from './agenda/profissionais-agenda.js';
import { confirmarMedicosDaConta } from './conta/medicos-conta.js';
import { nomeProfissionalValido } from './conta/validar-dados-emissao.js';
import { consultarPanoramaFiscalDaConta } from './agente/panorama-operacional.js';
import { conferirAgendaComFiscal, type LeituraParaConferencia } from './agente/conferencia-atendimentos.js';
import { janelaConferencia, leituraTribemdParaConferencia, leituraAmplimedParaConferencia } from './agente/leitura-atendimentos.js';
import { normalizarNomeMedico } from './conta/medicos-conta.js';
import { explicarLeituraPendente } from './agenda/diagnostico-descoberta.js';
import { contaDoCofreId, cofreIdDaConta } from './cofre/identidade-conta.js';
import type { AgendaEscolhida } from './agente/estado-conversa.js';
import { enfileirarTrabalhoNoto, listarTrabalhosNoto } from './agente/trabalhos-duraveis.js';
import { iniciarTrabalhosNoto } from './agente/worker-trabalhos.js';
import { adiarConfirmacaoRegistro,agendarPesquisaRegistro,proporCorrecaoPesquisa,concluirRevisaoPesquisa,aprovarRegistroProfissional } from './agente/pesquisa-profissional-conversa.js';
import { registrarAceiteLink, diagnosticarRegistroEstadoEvolution, consultarEntregaLink } from './whatsapp/repositorio-entrega-link.js';
import {diagnosticarAceiteSaida,diagnosticarReciboSaida} from './whatsapp/diagnostico-envio-conversa.js';
import { reservarCustoPiloto,liquidarCustoPiloto } from './agente/limite-gasto-rodada.js';
import { classificarEnvioLinkEvolution } from './whatsapp/status-entrega-link.js';
import { PostgresEmissaoApiRepositorio } from './io/postgres/postgres-emissao-api-repositorio.js';
/**
 * Servidor HTTP principal da aplicação Notomed Whats.
 * Expõe as rotas de webhook da Evolution API, API de autenticação por OTP
 * e serve a interface web da tela única de entrada para os médicos (seção 1 e 4.6).
 */

import express, { type Request, type Response } from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { config } from './config.js';
import { pool } from './io/postgres/pool.js';
import { PostgresOtpRepositorio, PostgresOtpEmailRepositorio } from './io/postgres/postgres-otp-repositorio.js';
import { EvolutionApiClient } from './io/evolution/evolution-api-client.js';
import { SupabaseAuthAdminService } from './io/supabase/supabase-auth-admin-service.js';

import { solicitarOtp } from './otp/solicitar-otp.js';
import { autenticarComOtp } from './auth/autenticar-com-otp.js';
import { listarTelefonesContatosAtuais, telefoneEstaNosContatosAtuais } from './conta/contatos-autorizados-postgres.js';
import { PostgresAcoesAgendadasRepositorio } from './agente/acoes-agendadas-repositorio.js';
import { criarDependenciasAgendaAutonomaConta } from './agente/criar-dependencias-agenda-autonoma.js';
import { criarWorkerAcoesAgendadas } from './agente/worker-acoes-agendadas.js';
import { completarNvidia, completarOpenAi } from './io/nvidia/chat-client.js';

import { processarOnboardingXml } from './onboarding/fluxos/processar-onboarding-xml.js';
import { ErroAdocaoReferencia } from './onboarding/io/confirmar-politica-emissao.js';
import { confirmarParametrosFiscais } from './onboarding/fluxos/confirmar-parametros-fiscais.js';
import { adotarReferenciaConsentida, versaoConsentimentoFiscal } from './onboarding/fluxos/consentimento-fiscal.js';
import { salvarCertificadoMedico } from './onboarding/fluxos/salvar-certificado-medico.js';
import { criarServicoCadastroDiretoWhatsapp } from './onboarding/fluxos/cadastro-direto-whatsapp.js';
import { PostgresCadastroDiretoRepositorio } from './io/postgres/postgres-cadastro-direto-repositorio.js';
import { conectarInstanciaWhatsappMedico } from './onboarding/io/conectar-instancia-whatsapp-medico.js';
import { consultarStatusInstanciaWhatsapp } from './onboarding/io/consultar-status-instancia-whatsapp.js';
import { registrarAgendaInicialPorMedico } from './onboarding/io/conectar-canal-whatsapp-conta.js';
import { consultarStatusOnboarding } from './onboarding/io/consultar-status-onboarding.js';
import { criarRoteadorCanalWhatsapp } from './whatsapp/roteador-canal-whatsapp.js';
import { criarGerenciadorSessoesWhatsappWeb } from './whatsapp-web/gerenciador-sessoes-whatsapp-web.js';
import { salvarPerfilProfissional, ErroPerfilProfissional } from './io/postgres/salvar-perfil-profissional.js';
import { salvarPreferenciasMedico } from './conta/salvar-preferencias-medico.js';
import { ZodError } from 'zod';
import { HubDesenvolvedorCpfClient } from './io/hubdodesenvolvedor/hub-desenvolvedor-cpf-client.js';
import { AdnNfseClient } from './io/fiscal/adn-nfse-client.js';
import { extrairChavesCertificado } from './io/fiscal/extrair-chaves-certificado.js';
import { carregarCertificadoMedico } from './io/fiscal/carregar-certificado-medico.js';
import { PostgresDadosProfissionaisService } from './io/postgres/postgres-dados-profissionais-service.js';
import { configurarDesempenhoHttp, OPCOES_ARQUIVOS_ESTATICOS } from './http/configurar-desempenho-http.js';
import { tratarErrosHttp } from './http/tratar-erros-http.js';
import { criarGuardaMedicoDaConta, medicoAutorizado } from './http/autorizar-medico-sessao.js';
import { codigoSeguroFalhaReady } from './http/diagnostico-ready.js';
import { criarEncerramentoGracioso } from './processo/encerrar-gracioso.js';
import { registrarSinaisDeProcesso } from './processo/registrar-sinais-de-processo.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export function criarAppExpress(opcoes: { enviadorOtpEmail?: EnviarOtpEmail } = {}) {
  const app = express();
  configurarDesempenhoHttp(app);

  // Instanciação dos adaptadores de infraestrutura
  const otpRepo = new PostgresOtpRepositorio(pool);
  const evolutionClient = new EvolutionApiClient(
    config.evolutionApiUrl,
    config.evolutionGlobalApiKey,
    config.evolutionOfficialInstanceName, config.evolutionOfficialInstanceName
  );
  const comunicacaoHomologacao = new ComunicacaoHomologacao(pool, config, new EvolutionApiClient(
    config.evolutionAssistantUrl, config.evolutionAssistantApiKey, config.evolutionAssistantInstanceName, config.evolutionOfficialInstanceName));
  const dadosProfissionais = new PostgresDadosProfissionaisService(pool);
  const authAdminService = new SupabaseAuthAdminService(
    config.supabaseUrl,
    config.supabaseServiceRoleKey,
    pool
  );
  const adnNfseClient = new AdnNfseClient();
  const escopoFiscalPiloto = (medicoId: string) =>
    config.ambienteEmissaoWhatsApp?.medicoId === medicoId
      ? { contaPilotoHomologacao: config.ambienteEmissaoWhatsApp.contaId } : {};
  const transporteAgente = new EvolutionApiClient(
    config.evolutionAssistantUrl, config.evolutionAssistantApiKey,
    config.evolutionOfficialInstanceName, config.evolutionOfficialInstanceName
  );
  const enviarWhatsappAssistente = async (telefone: string, texto: string, opcoes?: { linkPreview?: boolean }): Promise<boolean> => {
    const r = await transporteAgente.enviarTexto({
      instanciaNome: config.evolutionAssistantInstanceName,
      contatoTelefone: telefone,
      texto,
      ...(opcoes ? { linkPreview: opcoes.linkPreview } : {})
    });
    return r.sucesso;
  };
  const depsCertificadoCofre = {
    pool,
    supabase: authAdminService.supabaseClient,
    adnNfseClient,
    encryptionKey: config.encryptionKey,
    appPepper: config.appPepper,
    preparacaoFiscalAtiva: Boolean(config.preparacaoFiscalAtiva),
    escopoFiscalPiloto
  };
  let portaOrquestracao!: PortaEnvioOrquestracao;
  const cofres = criarCofreContas({
    pool,
    enviarWhatsappOnboarding: (telefone, texto) => enviarWhatsappAssistente(telefone, texto, { linkPreview: false }),
    processarCertificadoLink: entrada => processarCertificadoViaCofre(depsCertificadoCofre, entrada),
    processarXmlLink: entrada => processarXmlViaCofre(depsCertificadoCofre, entrada),
    aoConcluirAgendaGenerica: async (contaId, evento) => {
      await notificarAgendaConectadaEIniciarProfissionais(portaOrquestracao, {
        contaId,
        nomeAgenda: evento.nomeAgenda,
        conectado: evento.conectado,
        telefone: evento.telefone,
        motivoErro: evento.motivoErro
      });
    },
    aoCadastrarProfissionaisLink: async evento => {
      await notificarProfissionaisEEnviarLinksCertificados(portaOrquestracao, evento);
    },
    aoSalvarCertificadoLink: async evento => {
      await notificarCertificadoSalvoEProximoPasso(portaOrquestracao, evento);
    },
    aoSalvarXmlLink: async evento => {
      await notificarXmlSalvoEProximoPasso(portaOrquestracao, evento);
    },
    enviarCofre: async (id, texto, contatoTelefone) => {
      if (!config.notoPilotoRestrito) return contaDoCofreId(id) ? 'erro' : comunicacaoHomologacao.cofre(id, texto);
      const permitidos = config.envioRealAllowlist ?? [];
      const variantes = gerarVariantesTelefoneBrasileiro(contatoTelefone ?? '');
      if (!contatoTelefone || permitidos.length !== 1 ||
          !gerarVariantesTelefoneBrasileiro(permitidos[0]!).some(v => variantes.includes(v))) return 'erro';
      const resultado = await new EvolutionApiClient(
        config.evolutionAssistantUrl, config.evolutionAssistantApiKey,
        config.evolutionOfficialInstanceName, config.evolutionOfficialInstanceName
      ).enviarTexto({
        instanciaNome: config.evolutionAssistantInstanceName, contatoTelefone, texto
      });
      return resultado.sucesso ? 'enviado' : 'erro';
    },
    // Somente o balão contendo a URL; nenhuma mudança de formato, domínio,
    // linkPreview ou canal nesta PR. HTTP 2xx = aceite, NUNCA entrega.
    enviarUrlComRecibo: async ({url,linkId,telefone}) => {
      if (!config.notoPilotoRestrito || config.envioRealAllowlist?.length!==1 ||
          !gerarVariantesTelefoneBrasileiro(config.envioRealAllowlist[0]!).some(v=>
            gerarVariantesTelefoneBrasileiro(telefone).includes(v))) return 'erro';
      const resultado=await new EvolutionApiClient(config.evolutionAssistantUrl,
        config.evolutionAssistantApiKey,config.evolutionOfficialInstanceName,
        config.evolutionOfficialInstanceName).enviarTexto({
          instanciaNome:config.evolutionAssistantInstanceName,
          contatoTelefone:telefone,texto:url,linkPreview:false
        });
      const classificacao=classificarEnvioLinkEvolution(resultado);
      if(classificacao!=='enviado')return classificacao;
      try {
        await registrarAceiteLink(pool,{
          linkId,instancia:config.evolutionAssistantInstanceName,
          mensagemId:resultado.mensagemId,telefone,
          segredo:config.evolutionAssistantWebhookSecret
        });
      } catch {
        // O aceite pode ter acontecido mesmo se persistência falhou:
        // não repetir o segredo e não afirmar que foi entregue.
        console.warn('COFRE_RECIBO_NAO_REGISTRADO');
      }
      return 'enviado';
    },
    aoConcluirConta: async (contaId, evento) => {
      // Resultado de uma sessão REAL do navegador. Não atribui identidade
      // clínica; apenas permite ao operador confirmar os nomes observados.
      if (!config.notoPilotoRestrito) return;
      const telefone=evento.contatoTelefone ?? '';
      const variantes=gerarVariantesTelefoneBrasileiro(telefone);
      const allowlist=config.envioRealAllowlist ?? [];
      if (!telefone || allowlist.length!==1 ||
        !gerarVariantesTelefoneBrasileiro(allowlist[0]!).some(v=>variantes.includes(v))) return;
      const autor=await pool.query(`
        select 1 from usuarios where conta_id=$1 and ativo=true and auth_user_id is not null
          and regexp_replace(telefone,'[^0-9]','','g')=any($2::text[])
        limit 1`,[contaId,variantes]);
      if (autor.rows.length!==1) return;
      // Evidência estruturada de leitura produzida antes de expirar o cache:
      // o registro não contém nomes, pacientes, consultas ou credenciais.
      if (evento.diagnosticoLeitura) console.info('NOTO_AGENDA_LEITURA',JSON.stringify(evento.diagnosticoLeitura));
      const plataforma=evento.agenda==='tribemd'?'TribeMD':'Amplimed';
      const nomes=evento.conectado
        ? evento.nomesDescobertos.filter(nomeProfissionalValido).slice(0,20) : [];
      // Navegador autenticado da CONTA: uma única operação atômica grava
      // nomes comprovados + CONFIRMACAO_PENDENTE, antes de qualquer balão.
      // Não copiar estado antigo nem usar merge genérico para autorizar vínculo.
      if (evento.conectado && (evento.agenda === 'tribemd' || evento.agenda === 'amplimed')) {
        const persistido=nomes.length
          ? await persistirDescobertaComprovada(pool,contaId,evento.agenda,nomes,'cofre_sessao')
          : await persistirDescobertaAindaPendente(pool,contaId,evento.agenda);
        if(!persistido){
          console.warn('NOTO_COFRE_DESCOBERTA','CONFLITO_ESTADO');
          // Falha fechada: se mudou a agenda, houve vínculo ou concorrência,
          // não anunciar nomes como prontos sem prova persistida.
          return;
        }
        console.info('NOTO_COFRE_DESCOBERTA',
          nomes.length?'CONFIRMACAO_PERSISTIDA':'DESCOBERTA_PENDENTE');
      }
      if (!config.notoAgentEnvioAtivo) return;
      const diagnostico=evento.diagnosticoLeitura;
      const recuperacao=diagnostico?.recuperacaoPontual;
      const andamento=recuperacao==='MELHOROU' ? 'Concluí uma verificação adicional na mesma sessão.' :
        recuperacao==='SEM_MELHORIA' ? 'Fiz uma segunda leitura, mas ela ainda não ficou completa.' :
        recuperacao==='FALHOU' ? 'A tentativa adicional de leitura não terminou; o acesso continua conectado.' : null;
      const falhaAmplimed = evento.motivoAcesso === 'ASSINATURA_INATIVA'
        ? 'Consegui entrar na Amplimed. A conta está sem assinatura ativa, e a Amplimed bloqueia a agenda. Para eu conseguir ler os atendimentos, a assinatura precisa estar ativa.'
        : evento.motivoAcesso === 'ACESSO_CAPTCHA'
        ? 'A Amplimed pediu uma confirmação de que você é humano. Abra a Amplimed no seu navegador, conclua essa etapa e depois peça um novo link seguro para tentar a conexão novamente.'
        : evento.motivoAcesso === 'ACESSO_CODIGO_EMAIL_PENDENTE'
          ? 'A verificação por e-mail da Amplimed ficou pendente. Peça um novo link seguro para iniciar outra tentativa e espere eu pedir o código antes de responder.'
          : evento.motivoAcesso === 'ACESSO_RECUSADO'
            ? 'A Amplimed recusou o acesso. Confira se você consegue entrar na Amplimed e peça um novo link seguro para corrigir os dados.'
            : 'Ainda não consegui confirmar o login na Amplimed. Abra a Amplimed, confira se há alguma etapa pendente no acesso e peça um novo link seguro para tentar novamente.';
      const mensagens=!evento.conectado
        ? evento.agenda==='amplimed' ? [falhaAmplimed]
          : ['Ainda não consegui confirmar o acesso à agenda pela página segura.','A senha continua somente na página protegida.']
        : nomes.length
          ? [`Conexão com a ${plataforma} confirmada.`,
            ...(andamento?[andamento]:[]),
            `Identifiquei na agenda: ${nomes.join(', ')}.`,
            nomes.length===1
              ? `Você confirma vincular ${nomes[0]} à sua conta?`
              : 'Quais desses médicos você confirma vincular à sua conta?']
          : [`Conexão com a ${plataforma} confirmada.`,
            ...(andamento?[andamento]:[]),
            evento.agenda==='tribemd'
              ? explicarLeituraPendente(diagnostico)
              : 'A conexão não trouxe uma lista autenticada de médicos na Amplimed.',
            'Mantive a conexão e a descoberta pendente, sem vincular profissionais por suposição.'];
      if (evento.conectado && cofres.linksOnboarding) {
        const nomeAgenda = evento.agenda === 'tribemd' ? 'TribeMD' : 'Amplimed';
        await notificarAgendaConectadaEIniciarProfissionais(portaOrquestracao, {
          contaId,
          nomeAgenda,
          conectado: true,
          telefone
        });
        return;
      }
      for(const frase of mensagens) for(const balao of separarBaloes(frase)){
        const enviado=await new EvolutionApiClient(config.evolutionAssistantUrl,config.evolutionAssistantApiKey,
          config.evolutionOfficialInstanceName,config.evolutionOfficialInstanceName).enviarTexto({
          instanciaNome:config.evolutionAssistantInstanceName,contatoTelefone:telefone,texto:balao
        });
        if(!enviado.sucesso) return;
      }
    },
    autenticar: async token => {
      const { data, error } = await authAdminService.supabaseClient.auth.getUser(token);
      return error ? null : data.user?.id ?? null;
    }
  });
  // Credenciais do cofre não passam pelo parser geral que conserva rawBody.
  app.use('/api/conta/cofre', cofres.app);
  if (cofres.appLinks) app.use('/c', cofres.appLinks);
  app.locals.encerrarCofres = cofres.encerrar;
  const consultarAgendaGenericaDaConta = async (contaId: string) => {
    if (!cofres.cofreGenerico) return { conectada: false, provedor: null, nomeAgenda: null };
    const st = await cofres.cofreGenerico.status(cofreIdDaConta(contaId));
    return {
      conectada: st.salvo && st.ativo && st.estado === 'conectado',
      provedor: st.provedor,
      nomeAgenda: st.nomeAgenda
    };
  };
  portaOrquestracao = {
    enviarTexto: enviarWhatsappAssistente,
    criarLinkProfissionais: (contaId, telefone) =>
      cofres.linksOnboarding
        ? cofres.linksOnboarding.criarLinkCadastroProfissionais({ contaId, telefone, enviarMensagem: false })
        : Promise.resolve({ ok: false }),
    criarLinkCertificado: (contaId, medicoId, telefone) =>
      cofres.linksOnboarding
        ? cofres.linksOnboarding.criarLinkCertificadoProfissional({ contaId, medicoId, telefone, enviarMensagem: false })
        : Promise.resolve({ ok: false }),
    criarLinkXml: (contaId, medicoId, telefone) =>
      cofres.linksOnboarding
        ? cofres.linksOnboarding.criarLinkXmlProfissional({ contaId, medicoId, telefone, enviarMensagem: false })
        : Promise.resolve({ ok: false }),
    listarProfissionaisCadastrados: async contaId => {
      const est = await consultarEstadoProntidaoConta({
        pool,
        contaId,
        consultarAgendasPadrao: () => cofres.statusAgendas(cofreIdDaConta(contaId)),
        consultarAgendaGenerica: () => consultarAgendaGenericaDaConta(contaId)
      });
      return est.profissionais.map(p => ({
        id: p.id,
        nome: p.nomeCompleto,
        certificadoValido: p.certificadoValido,
        dadosFiscaisProntos: p.dadosFiscaisProntos
      }));
    },
    listarProfissionaisSemCertificado: async contaId => {
      const est = await consultarEstadoProntidaoConta({
        pool,
        contaId,
        consultarAgendasPadrao: () => cofres.statusAgendas(cofreIdDaConta(contaId)),
        consultarAgendaGenerica: () => consultarAgendaGenericaDaConta(contaId)
      });
      return est.profissionaisSemCertificado;
    },
    obterNomeAgendaConectada: async contaId => {
      const est = await consultarEstadoProntidaoConta({
        pool,
        contaId,
        consultarAgendasPadrao: () => cofres.statusAgendas(cofreIdDaConta(contaId)),
        consultarAgendaGenerica: () => consultarAgendaGenericaDaConta(contaId)
      });
      return est.agenda.nomeAgenda;
    },
    preferenciasJaConfiguradas: async contaId => {
      const est = await consultarEstadoProntidaoConta({
        pool,
        contaId,
        consultarAgendasPadrao: () => cofres.statusAgendas(cofreIdDaConta(contaId)),
        consultarAgendaGenerica: () => consultarAgendaGenericaDaConta(contaId)
      });
      return Boolean(est.preferenciasEmissao?.completas);
    },
    retomarCasosPendentes: contaId => infraEmissaoConta
      ? infraEmissaoConta.orquestrador.retomarCasosAguardandoProntidaoFiscal(contaId)
      : Promise.resolve({ retomados: 0, enfileirados: 0, pacientesEnfileirados: [] })
  };
  const fonteBuscaAgenda = config.openserpBaseUrl ? criarFonteBuscaOpenSerp(config.openserpBaseUrl) : null;
  app.use(
    express.json({
      limit: '10mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      }
    })
  );
  app.use(express.text({ limit: '10mb', type: ['text/*', 'application/xml'] }));

  const hubCpfClient = config.hubDesenvolvedorToken
    ? new HubDesenvolvedorCpfClient(config.hubDesenvolvedorToken)
    : undefined;
  // Provedor de IA: OpenAI quando OPENAI_API_KEY está configurada; NVIDIA como legado. Mesma chave/modelo por finalidade.
  const iaOpenAiAtiva=!!config.openaiApiKey;
  const iaApiKey=iaOpenAiAtiva?config.openaiApiKey:config.nvidiaApiKey;
  const completarIa=iaOpenAiAtiva?completarOpenAi:completarNvidia;
  const iaModeloTexto=(iaOpenAiAtiva?config.openaiTextoModel:config.nvidiaRegistroModel) ?? '';
  const pesquisaCrmConfigurada=!!config.openserpBaseUrl&&!!iaApiKey;
  // Uma rodada não nasce implicitamente; a migração e abertura administrativa
  // precisam existir antes da PRIMEIRA chamada paga em homologação.
  const orcamentoPiloto=config.notoPilotoRestrito?pool:undefined;
  const completarRegistroComOrcamento=async(mensagens:import('./io/nvidia/chat-client.js').MensagemNvidia[])=>{
    const opcoes={temperature:0.1,formatoJson:true,timeoutMs:180_000,
      maxTokens:2048,tentativasMax:1 as const};
    if(!orcamentoPiloto)return completarIa(iaApiKey??'',iaModeloTexto,mensagens,opcoes);
    const reserva=await reservarCustoPiloto(orcamentoPiloto,'crm_rqe',iaModeloTexto);
    let uso:{entrada:number;saida:number}|null=null;
    try{
      const texto=await completarIa(iaApiKey??'',iaModeloTexto,mensagens,{
        ...opcoes,aoUso:(registro:{entrada:number;saida:number}|null)=>{uso=registro;}
      });
      await liquidarCustoPiloto(orcamentoPiloto,reserva,uso);
      return texto;
    }catch(erro){
      await liquidarCustoPiloto(orcamentoPiloto,reserva,null);
      throw erro;
    }
  };
  const consultaRegistro = pesquisaCrmConfigurada
    ? new OpenSerpConsultaRegistro({baseUrl:config.openserpBaseUrl,nvidiaApiKey:iaApiKey,modelo:iaModeloTexto,incluirDiagnostico:true,
        completar:completarRegistroComOrcamento})
    : new PesquisaRegistroIndisponivel();
  // Primeiro corte do Noto Agent: apenas leitura de conexões, com liberação explícita.
  // A instância de emissão/pacientes não é encaminhada para o agente.
  const boasVindasInstancia = async (nomeInstancia: string) => {
    // O piloto não pode reutilizar o canal de pacientes nem alcançar outros números.
    if (!config.notoAgentAtivo || !config.notoAgentEnvioAtivo ||
        config.evolutionAssistantInstanceName === config.evolutionOfficialInstanceName) return;
    const pilotoRestrito = config.notoPilotoRestrito === true;
    const allowlistConfig = config.envioRealAllowlist ?? [];
    if (pilotoRestrito && allowlistConfig.length !== 1) return;
    const modoAutorizacao = pilotoRestrito
      ? 'piloto_unico'
      : config.notoCadastroAberto === true
        ? 'aberto'
        : 'allowlist';
    const allowlist = modoAutorizacao === 'allowlist' && allowlistConfig.length === 0
      ? await listarTelefonesContatosAtuais(pool)
      : allowlistConfig;
    await enviarBoasVindasAposPareamento({
      pool,
      ativo: true,
      nomeInstancia,
      allowlist,
      modoAutorizacao,
      enviar: async (telefone, texto) => {
        for (const balao of separarBaloes(texto)) {
          if (!await transporteAgente.enviarTexto({ instanciaNome: config.evolutionAssistantInstanceName, contatoTelefone: telefone, texto: balao }).then(r => r.sucesso)) return false;
        }
        return true;
      }
    });
  };
  // O polling expõe só a revisão opaca do último evento da própria instância.
  const chaveRevisaoPareamento = randomBytes(32);
  const revisoesPareamento = new Map<string, string>();
  const revisaoPareamento = (instancia: string, codigo: string) =>
    createHmac('sha256', chaveRevisaoPareamento).update(instancia + ':' + codigo.replace(/-/g, '').toUpperCase()).digest('hex');

  let infraEmissaoConta: ReturnType<typeof montarInfraEmissaoConta> | undefined;
  const diretorioPerfisWhatsappWeb = process.env['WHATSAPP_WEB_PERFIS_DIR']?.trim()
    || (process.env['COFRE_DIRETORIO']?.trim()
      ? join(process.env['COFRE_DIRETORIO'].trim(), '..', 'whatsapp-web')
      : join(process.cwd(), 'data', 'whatsapp-web'));
  const gerenciadorWhatsappWeb = criarGerenciadorSessoesWhatsappWeb({
    pool,
    diretorioPerfis: diretorioPerfisWhatsappWeb,
    headless: true,
    aoConectar: nomeInstancia => boasVindasInstancia(nomeInstancia),
    ...(config.notoPilotoRestrito !== true ? {
      aoReceberMensagemPaciente: msg => infraEmissaoConta?.tratarMensagemPacienteConsultorio(msg) ?? Promise.resolve()
    } : {})
  });
  app.locals.encerrarWhatsappWeb = () => gerenciadorWhatsappWeb.encerrarTodas();
  const canalClinica = criarRoteadorCanalWhatsapp({
    evolution: evolutionClient,
    whatsappWeb: gerenciadorWhatsappWeb
  });
  // Canal independente: mensagens do WhatsApp pareado jamais acionam o agente.
  app.use('/webhook/evolution/pareamento', criarRouterWebhookPareamento({
    pool, segredo: config.evolutionWebhookSecret,
    confirmarConexao: async instancia => {
      try {
        const resultado = await fetch(
          `${config.evolutionApiUrl.replace(/\/+$/, '')}/instance/connectionState/${encodeURIComponent(instancia)}`,
          { headers: { apikey: config.evolutionGlobalApiKey }, signal: AbortSignal.timeout(5000), redirect: 'error' }
        );
        if (!resultado.ok) return false;
        const corpo = await resultado.json();
        return corpo?.instance?.state === 'open';
      } catch { return false; }
    },
    aoAtualizarCodigo: (instancia, codigo) => {
      revisoesPareamento.delete(instancia);
      revisoesPareamento.set(instancia, revisaoPareamento(instancia, codigo));
      if (revisoesPareamento.size > 256) {
        const maisAntiga = revisoesPareamento.keys().next().value;
        if (maisAntiga) revisoesPareamento.delete(maisAntiga);
      }
    },
    aoConectar: boasVindasInstancia,
    ...(config.notoPilotoRestrito !== true ? {
      aoReceberMensagemPaciente: msg => infraEmissaoConta?.tratarMensagemPacienteConsultorio(msg) ?? Promise.resolve()
    } : {})
  }));
  const consultarConferenciaConta = async (contaId: string, medicoId: string, agenda: AgendaEscolhida, desde?:string) => {
      const janela=janelaConferencia(new Date(),desde);
      const dias=1+(Date.parse(janela.fim)-Date.parse(janela.inicio))/86_400_000;
      if(!Number.isInteger(dias)||dias<1||dias>365)return {ok:false,motivo:'RECORTE_MUITO_GRANDE'} as const;
      return conferirAgendaComFiscal(pool, contaId, medicoId, agenda, async (id,nome,fonte): Promise<LeituraParaConferencia> => {
        if (fonte==='tribemd') {
          const r=await cofres.fonteAgenda.consultar({medicoId:id,referenciaCofre:id,janelaDias:desde?Math.max(1,dias-1):30});
          return leituraTribemdParaConferencia(r,nome,janela);
        }
        // Amplimed já valida a escolha do código no filtro e o resourceId
        // de cada evento. Sem correspondência exata de nome: não ler.
        const lista=await cofres.listarProfissionaisAmplimed(id);
        if (!lista.ok) return {ok:false,motivo:'INTEGRACAO_INDISPONIVEL'};
        const encontrados=lista.profissionais.filter(p =>
          normalizarNomeMedico(p.nome)===normalizarNomeMedico(nome) && !!p.codigo?.trim());
        if (encontrados.length!==1) return {ok:false,motivo:'IDENTIDADE_INCOMPLETA'};
        const codigo=encontrados[0]!.codigo;
        if (lista.profissionais.filter(p=>p.codigo===codigo).length!==1) {
          return {ok:false,motivo:'IDENTIDADE_INCOMPLETA'};
        }
        const r=await cofres.lerAgendaAmplimed(id,janela.inicio,janela.fim,false,codigo);
        if (!r.ok) return {ok:false,motivo:'LEITURA_INCOMPLETA'};
        return leituraAmplimedParaConferencia(r.dias,janela);
      },desde?{inicio:desde,dias}:undefined);
  };
  const descobrirProfissionaisConta = async (medicoId: string, agenda: AgendaEscolhida) => {
      // Autoridade já verificada no webhook e estado confirmado na ferramenta;
      // devolver somente nomes, nunca o conteúdo de uma consulta.
      if (agenda === 'amplimed') {
        const r = await cofres.listarProfissionaisAmplimed(medicoId);
        return r.ok
          ? { ok: true, nomes: descobrirProfissionaisDoFiltroAmplimed(r.profissionais).tipo === 'profissionais'
              ? r.profissionais.map(p => p.nome).filter(nomeProfissionalValido).slice(0, 20) : [] }
          : { ok: false, motivo: r.motivo };
      }
      const r = await cofres.fonteAgenda.consultar({ medicoId, referenciaCofre: medicoId, janelaDias: 90 });
      return r.tipo === 'consultas'
        ? { ok: true, nomes: profissionaisIdentificados(r.consultas).filter(nomeProfissionalValido).slice(0, 20) }
        : { ok: false, motivo: r.codigo };
    
  };
  // A fila só é ativada explicitamente após a migração autorizada.
  const trabalhosHabilitados = process.env['NOTO_AGENT_TRABALHOS_ATIVO'] === 'true' &&
    config.notoPilotoRestrito === true && config.notoAgentAtivo === true &&
    config.notoAgentEnvioAtivo === true && (config.envioRealAllowlist?.length??0)===1;
  app.locals.iniciarTrabalhos = () => trabalhosHabilitados ?
    iniciarTrabalhosNoto({
      pool,instancia:config.evolutionAssistantInstanceName,
      ...(orcamentoPiloto?{controleCusto:orcamentoPiloto}:{}),
      descobrir:(contaId,medicoId,agenda) =>
        descobrirProfissionaisConta(medicoId??cofreIdDaConta(contaId),agenda),
      conferir:consultarConferenciaConta,
      ...(pesquisaCrmConfigurada&&config.envioRealAllowlist?.[0] ? {
        pesquisarRegistro:consultaRegistro,
        destinatarioPesquisa:gerarVariantesTelefoneBrasileiro(config.envioRealAllowlist[0])[0]!
      } : {}),
      enviar:async(telefone,texto) => {
        const permitido=config.envioRealAllowlist?.some(numero=>
          gerarVariantesTelefoneBrasileiro(numero).some(v=>
            gerarVariantesTelefoneBrasileiro(telefone).includes(v)));
        if(!permitido)return false;
        return (await transporteAgente.enviarTexto({
          instanciaNome:config.evolutionAssistantInstanceName,contatoTelefone:telefone,texto
        })).sucesso;
      },
      relatar:(codigo,duracaoMs,tipo)=>
        console.info('NOTO_AGENT_TRABALHO',JSON.stringify({codigo,duracaoMs,tipo}))
    }) : {parar:async()=>{}};
  let proximoLogSemNumeroPn = 0;
  const configMidiaLlmServer = resolverConfigLeitorComprovanteEnv({
    OPENAI_API_KEY: config.openaiApiKey,
    NOTO_LLM_BASE_URL: config.notoLlmBaseUrl,
    NOTO_LLM_API_KEY: config.notoLlmApiKey,
    NOTO_PESQUISA_API_KEY: config.notoPesquisaApiKey,
    NVIDIA_API_KEY: config.nvidiaApiKey,
    NOTO_LLM_TEXTO_MODEL: config.notoLlmTextoModel,
    OPENAI_TEXTO_MODEL: config.openaiTextoModel,
    NOTO_LLM_VISAO_MODEL: config.notoLlmVisaoModel,
    OPENAI_VISAO_MODEL: config.openaiVisaoModel,
    OPENAI_PESQUISA_MODEL: config.notoLlmPesquisaModel
  });
  const configAudioLlmServer = resolverConfigTranscritorAudioEnv({
    OPENAI_API_KEY: config.openaiApiKey,
    NOTO_LLM_BASE_URL: config.notoLlmBaseUrl,
    NOTO_LLM_API_KEY: config.notoLlmApiKey,
    NOTO_PESQUISA_API_KEY: config.notoPesquisaApiKey,
    NOTO_AUDIO_BASE_URL: config.notoAudioBaseUrl,
    NOTO_AUDIO_API_KEY: config.notoAudioApiKey,
    NOTO_AUDIO_MODEL: config.notoAudioModel
  });
  const chaveLlmServer = configMidiaLlmServer?.apiKey || config.openaiApiKey || '';
  const baseUrlLlmServer = config.notoLlmBaseUrl;
  const modeloTextoServer = config.notoLlmTextoModel || config.openaiTextoModel || 'gpt-6-luna';
  const modeloPesquisaServer = config.notoLlmPesquisaModel || modeloTextoServer;

  const memoriaConversaAgente = criarServicoMemoriaConversa({
    repositorio: new PostgresMemoriaRepositorio(pool),
    compactador: chaveLlmServer
      ? criarCompactadorMemoriaOpenAi(
          chaveLlmServer,
          configMidiaLlmServer?.modeloTexto || 'gpt-4.1-mini',
          baseUrlLlmServer ? { baseURL: baseUrlLlmServer } : undefined
        )
      : null
  });
  const consultarAgendaConta = criarConsultorAgendaConta({
    obterAgendaConectada: async contaId => {
      const padrao = await cofres.statusAgendas(cofreIdDaConta(contaId));
      if (padrao.tribemd.conectada) return { conectada: true, provedor: 'tribemd', nomeAgenda: 'TribeMD' };
      if (padrao.amplimed.conectada) return { conectada: true, provedor: 'amplimed', nomeAgenda: 'Amplimed' };
      return consultarAgendaGenericaDaConta(contaId);
    },
    lerTribemdRapido: (contaId, janelaDias, agora) => cofres.lerAgendaTribemdRapida(cofreIdDaConta(contaId), janelaDias, agora),
    lerAmplimed: async (contaId, inicio, fim) => {
      const r = await cofres.lerAgendaAmplimed(cofreIdDaConta(contaId), inicio, fim, false);
      if (!r.ok) return { ok: false, motivo: r.motivo };
      return {
        ok: true,
        consultas: r.dias.flatMap(d => d.consultas
          .filter(c => c.status === 'realizada')
          .map(c => ({ data: c.dataHora || d.data, paciente: c.paciente, situacao: c.status, valorCentavos: c.valorCentavos })))
      };
    }
  });
  const transcritorAudio = configAudioLlmServer
    ? criarTranscritorAudioOpenAi(
        configAudioLlmServer.apiKey,
        configAudioLlmServer.modelo,
        configAudioLlmServer.baseURL ? { baseURL: configAudioLlmServer.baseURL } : undefined
      )
    : null;
  const leitorComprovante = configMidiaLlmServer
    ? criarLeitorComprovanteOpenAi(configMidiaLlmServer.apiKey, configMidiaLlmServer.modeloTexto, {
        ...(configMidiaLlmServer.baseURL ? { baseURL: configMidiaLlmServer.baseURL } : {}),
        modeloVisao: configMidiaLlmServer.modeloVisao
      })
    : null;
  let orquestradorInvestigacaoServer: ReturnType<typeof criarOrquestradorInvestigacaoConta> | null = null;
  infraEmissaoConta = montarInfraEmissaoConta({
    pool,
    chaveCriptografia: config.encryptionKey,
    pepper: config.appPepper,
    permitirProducao: false,
    obterAtendimentosAgenda: async (contaId, inicioIso, fimIso) => {
      const r = await consultarAgendaConta({ contaId, filtro: { dataInicio: inicioIso, dataFim: fimIso } });
      return r.ok && !r.emAndamento ? r.resumo.atendimentos : [];
    },
    obterAtendimentosDetalhados: async (contaId, inicioIso, fimIso) => {
      const agora = new Date();
      const hojeIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);
      const padrao = await cofres.statusAgendas(cofreIdDaConta(contaId));
      if (padrao.tribemd.conectada) {
        const r = await cofres.lerAgendaTribemdComDetalhes(cofreIdDaConta(contaId), calcularJanelaDiasConsulta(inicioIso, hojeIso), agora);
        if (!r.ok) throw new Error(r.motivo || 'LEITURA_INDISPONIVEL');
        return r.consultas;
      }
      if (padrao.amplimed.conectada) {
        const r = await cofres.lerAgendaAmplimed(cofreIdDaConta(contaId), inicioIso, fimIso, true);
        if (!r.ok) throw new Error(r.motivo || 'LEITURA_INDISPONIVEL');
        return r.dias.flatMap(d => d.elegiveis.map(e => ({
          data: e.dataHora || d.data,
          paciente: e.paciente,
          valorCentavos: e.valorCentavos,
          atendimentoId: e.idExterno,
          cpf: e.detalhe?.cpf ?? null,
          telefone: e.detalhe?.celular ?? null
        })));
      }
      return [];
    },
    obterDetalheTribemd: async (contaId, atendimentoId) => {
      const d = await cofres.detalheAoVivo(cofreIdDaConta(contaId), atendimentoId).catch(() => null);
      if (!d) return null;
      return { nome: d.nome, cpf: d.cpf, telefone: d.contato.celular ?? d.contato.telefone ?? null, valorCentavos: d.valorCobradoCentavos };
    },
    enviarTextoMedico: async (contaId, tel, texto) => {
      const ok = await enviarWhatsappAssistente(tel, texto);
      if (ok) await memoriaConversaAgente.registrarMensagem(contaId, 'noto', texto).catch(() => false);
      return ok;
    },
    enviarPdfMedico: async (contaId, tel, pdfBase64, nomeArquivo, legenda) => {
      const r = await transporteAgente.enviarPdf({
        instanciaNome: config.evolutionAssistantInstanceName,
        contatoTelefone: tel,
        pdfPathOuUrl: `data:application/pdf;base64,${pdfBase64}`,
        nomeArquivo,
        legenda
      });
      if (r.sucesso) await memoriaConversaAgente.registrarMensagem(contaId, 'noto', legenda).catch(() => false);
      return r.sucesso;
    },
    enviarTextoConsultorio: async (instancia, telPaciente, texto) => {
      const r = await canalClinica.enviarTexto({ instanciaNome: instancia, contatoTelefone: telPaciente, texto });
      return r.sucesso;
    },
    enviarPdfConsultorio: async (instancia, telPaciente, pdfBase64, nomeArquivo, legenda) => {
      const r = await canalClinica.enviarPdf({
        instanciaNome: instancia,
        contatoTelefone: telPaciente,
        pdfPathOuUrl: `data:application/pdf;base64,${pdfBase64}`,
        nomeArquivo,
        legenda
      });
      return r.sucesso;
    },
    reagirMensagemMedico: (chave, emoji) => transporteAgente.reagirMensagem(config.evolutionAssistantInstanceName, chave, emoji),
    buscarDataConsultaConversa: entrada => buscarDataConsultaNaConversaWhatsapp(canalClinica, entrada),
    buscarDadosPacienteConversa: entrada => executarBuscaDadosPacienteWhatsappConta({
      pool,
      evolution: canalClinica,
      chaveCriptografia: config.encryptionKey,
      pepper: config.appPepper,
      supabase: authAdminService.supabaseClient,
      adnClient: adnNfseClient
    }, { ...entrada, incluirCpfInterno: true }),
    baixarMidia: (inst, msgId) => canalClinica.obterBase64MensagemMidia(inst, msgId),
    lerComprovante: leitorComprovante ? midia => leitorComprovante.ler(midia) : undefined,
    investigarComprovanteSemAgenda: async e => {
      await orquestradorInvestigacaoServer?.enfileirarInvestigacao({
        contaId: e.contaId,
        gatilho: 'webhook_midia',
        remoteJidPaciente: e.remoteJid ?? null,
        nomeBusca: e.nomePagador ?? null
      });
    }
  });
  const filtroSaidaAgente = criarFiltroSaidaHumano({ janelaDedupMs: 120_000 });
  const casosOperacionaisServerRepo = new PostgresCasosOperacionaisRepositorio(pool);
  const assuntosConversaServerRepo = new PostgresAssuntosConversaRepositorio(pool);
  const acoesAgendadasServerRepo = new PostgresAcoesAgendadasRepositorio(pool);
  const blocosMemoriaRepo = new PostgresBlocosMemoriaRepositorio(pool);
  const obterEstadoVivoConta = async (contaId: string) => {
    const [estado, casos] = await Promise.all([
      consultarEstadoProntidaoConta({
        pool,
        contaId,
        consultarAgendasPadrao: () => cofres.statusAgendas(cofreIdDaConta(contaId)),
        consultarAgendaGenerica: () => consultarAgendaGenericaDaConta(contaId)
      }).catch(() => null),
      infraEmissaoConta ? infraEmissaoConta.orquestrador.consultarEmissoesConta(contaId).catch(() => []) : Promise.resolve([])
    ]);
    return montarBlocoEstadoVivo(estado, casos);
  };
  const blocosMemoriaAgente = criarServicoBlocosMemoria({
    repositorio: blocosMemoriaRepo,
    obterEstadoVivo: obterEstadoVivoConta
  });
  const sleepTimeAgente = criarConsolidadorSleepTime({
    blocosRepo: blocosMemoriaRepo,
    memoriaConversa: memoriaConversaAgente,
    obterEstadoVivo: obterEstadoVivoConta,
    // No piloto restrito, nunca fazer chamada paga fora do ledger de orçamento.
    consolidadorIa: config.notoPilotoRestrito !== true && chaveLlmServer
      ? criarConsolidadorBlocosOpenAi(
          chaveLlmServer,
          configMidiaLlmServer?.modeloTexto || 'gpt-4.1-mini',
          baseUrlLlmServer ? { baseURL: baseUrlLlmServer } : undefined
        )
      : null
  });
  const criarOnboardingAutonomoServer = (
    cId: string,
    tel: string,
    chMsg?: ChaveMensagemCaso | null
  ): DependenciasOnboardingAutonomo => ({
    consultarEstadoConta: () => consultarEstadoProntidaoConta({
      pool,
      contaId: cId,
      consultarAgendasPadrao: () => cofres.statusAgendas(cofreIdDaConta(cId)),
      consultarAgendaGenerica: () => consultarAgendaGenericaDaConta(cId)
    }),
    descobrirUrlAgendaOnline: nomeAgenda => descobrirUrlAgendaOnline(nomeAgenda, { fonteBusca: fonteBuscaAgenda }),
    enviarLinkAgendaQualquer: async entrada => {
      if (entrada.provedor === 'tribemd' || entrada.provedor === 'amplimed') {
        const r = await cofres.solicitarLinkConta(cId, entrada.provedor, tel, { apenasUrl: true });
        return { ok: Boolean(r.ok && r.motivo === 'enviado'), motivo: String(r.motivo ?? '') };
      }
      if (!cofres.linksOnboarding) return { ok: false, motivo: 'COFRE_INDISPONIVEL' };
      return cofres.linksOnboarding.criarLinkAgendaAdaptativa({
        contaId: cId,
        provedor: entrada.provedor,
        nomeAgenda: entrada.nomeAgenda,
        urlPortal: entrada.urlPortal,
        telefone: tel
      });
    },
    enviarLinkCadastroProfissionais: () =>
      cofres.linksOnboarding
        ? cofres.linksOnboarding.criarLinkCadastroProfissionais({ contaId: cId, telefone: tel })
        : Promise.resolve({ ok: false, motivo: 'COFRE_INDISPONIVEL' }),
    enviarLinkCertificadoIndividual: medicoId =>
      cofres.linksOnboarding
        ? cofres.linksOnboarding.criarLinkCertificadoProfissional({ contaId: cId, medicoId, telefone: tel })
        : Promise.resolve({ ok: false, motivo: 'COFRE_INDISPONIVEL' }),
    enviarLinkXmlIndividual: medicoId =>
      cofres.linksOnboarding
        ? cofres.linksOnboarding.criarLinkXmlProfissional({ contaId: cId, medicoId, telefone: tel })
        : Promise.resolve({ ok: false, motivo: 'COFRE_INDISPONIVEL' }),
    reconsultarDadosFiscaisCertificado: medicoId => reconsultarFiscalPeloCertificadoSalvo(depsCertificadoCofre, { contaId: cId, medicoId }),
    salvarPreferenciasEmissao: (atualizacao, falaMedico) => salvarPreferenciasEmissaoConta(pool, cId, atualizacao, falaMedico),
    registrarAgendaFisica: async () => {
      await registrarAgendaFisicaConta(pool, cId, true);
      return { ok: true };
    },
    importarPacientesPdfsWhatsapp: () => executarImportacaoPdfsConta({
      pool,
      evolution: canalClinica,
      chaveCriptografia: config.encryptionKey,
      pepper: config.appPepper
    }, cId),
    ...(leitorComprovante ? {
      verificarComprovantesWhatsapp: (entrada?: { dias?: number }) => executarVerificacaoComprovantesConta({
        pool,
        evolution: canalClinica,
        lerComprovante: midia => leitorComprovante.ler(midia),
        chaveCriptografia: config.encryptionKey,
        pepper: config.appPepper,
        supabase: authAdminService.supabaseClient,
        adnClient: adnNfseClient,
        obterAtendimentosAgenda: async (idConta, inicioIso, fimIso) => {
          const r = await consultarAgendaConta({ contaId: idConta, filtro: { dataInicio: inicioIso, dataFim: fimIso } });
          return r.ok && !r.emAndamento ? r.resumo.atendimentos : [];
        }
      }, {
        contaId: cId,
        dias: entrada?.dias,
        aoConcluirAssincrono: async (texto, sucesso) => {
          for (const balao of separarBaloes(texto)) {
            await enviarWhatsappAssistente(tel, balao);
          }
          await memoriaConversaAgente.registrarMensagem(cId, 'noto', texto).catch(() => false);
          if (sucesso && chMsg) {
            await transporteAgente.reagirMensagem(config.evolutionAssistantInstanceName, chMsg, '✅').catch(() => false);
          }
        }
      })
    } : {}),
    buscarDadosPacienteWhatsapp: entrada => executarBuscaDadosPacienteWhatsappConta({
      pool,
      evolution: canalClinica,
      chaveCriptografia: config.encryptionKey,
      pepper: config.appPepper,
      supabase: authAdminService.supabaseClient,
      adnClient: adnNfseClient
    }, { contaId: cId, ...entrada }),
    buscarMemoriaConversa: entrada => memoriaConversaAgente.buscar({ contaId: cId, ...entrada }),
    atualizarMemoriaNucleo: entrada => blocosMemoriaAgente.atualizarPeloAgente(cId, entrada),
    atualizarCasoOperacional: async entrada => {
      const salvo = await casosOperacionaisServerRepo.transicionarEstado({ contaId: cId, ...entrada });
      return { ok: Boolean(salvo), estado: salvo?.estado ?? entrada.estado };
    },
    atualizarAssuntoConversa: async entrada => {
      const salvo = await assuntosConversaServerRepo.registrarOuAtualizar({ contaId: cId, ...entrada });
      return { ok: Boolean(salvo), estado: salvo?.estado ?? entrada.estado };
    },
    consultarAgendaAtendimentos: filtro => consultarAgendaConta({
      contaId: cId,
      filtro,
      aoConcluirAssincrono: async (texto, sucesso) => {
        for (const balao of separarBaloes(texto)) {
          await enviarWhatsappAssistente(tel, balao);
        }
        await memoriaConversaAgente.registrarMensagem(cId, 'noto', texto).catch(() => false);
        if (sucesso && chMsg) {
          await transporteAgente.reagirMensagem(config.evolutionAssistantInstanceName, chMsg, '✅').catch(() => false);
        }
      }
    }),
    ...(config.notoPilotoRestrito !== true && infraEmissaoConta ? {
      prepararEmissaoNota: entrada => infraEmissaoConta!.orquestrador.prepararEmissaoPeloMedico({
        contaId: cId,
        ...entrada,
        chaveMensagemMedico: chMsg ?? null
      }),
      prepararEmissaoPeriodoAgenda: entrada => infraEmissaoConta!.prepararEmissaoPeriodoComEspera({
        contaId: cId,
        telefoneMedico: tel,
        ...entrada,
        chaveMensagemMedico: chMsg ?? null
      }),
      confirmarOuCancelarEmissao: entrada => infraEmissaoConta!.orquestrador.confirmarOuCancelarEmissao({ contaId: cId, ...entrada }),
      vincularPagadorSecundario: entrada => infraEmissaoConta!.orquestrador.vincularPagadorSecundario({ contaId: cId, ...entrada }),
      consultarEmissoesConta: async filtro => {
        const [casos, adn] = await Promise.all([
          infraEmissaoConta!.orquestrador.consultarEmissoesConta(cId),
          listarNotasEmitidasAdnConta(pool, {
            contaId: cId,
            nomeBusca: filtro?.pacienteNome ?? null,
            limite: 10
          }).catch(() => ({ totalNotasIndexadas: 0, notas: [] }))
        ]);
        return {
          casos,
          notasEmitidasAdn: adn.notas,
          totalNotasAdn: adn.totalNotasIndexadas
        };
      }
    } : {}),
    ...(config.notoPilotoRestrito !== true && chaveLlmServer && orquestradorInvestigacaoServer ? {
      pesquisaSubagentes: montarPesquisaSubagentesParaConta({
        contaId: cId,
        telefoneContratante: tel,
        apiKey: chaveLlmServer,
        modeloPesquisador: modeloPesquisaServer,
        orquestradorInvestigacao: orquestradorInvestigacaoServer,
        consultarEstadoConta: () => consultarEstadoProntidaoConta({
          pool, contaId: cId,
          consultarAgendasPadrao: () => cofres.statusAgendas(cofreIdDaConta(cId)),
          consultarAgendaGenerica: () => consultarAgendaGenericaDaConta(cId)
        }),
        consultarAgendaAtendimentos: filtro => consultarAgendaConta({ contaId: cId, filtro }),
        consultarEmissoesConta: () => infraEmissaoConta!.orquestrador.consultarEmissoesConta(cId),
        aoRegistrarDossieOperacional: async dossie => {
          for (const caso of extrairCasosDeDossie(dossie)) {
            await casosOperacionaisServerRepo.registrarOuAtualizar({
              contaId: cId,
              pacienteNome: caso.pacienteNome,
              estado: caso.estadoSugerido,
              resumoAtual: caso.resumoAtual,
              novasEvidencias: caso.evidencias
            }).catch(() => undefined);
          }
        }
      })
    } : {}),
    enviarPrintParaUsuario: async ({ printId, legenda }) => {
      const reg = repositorioPrintsServer.obter({ contaId: cId, printId });
      if (!reg) return { ok: false, motivo: 'PRINT_NAO_ENCONTRADO_OU_EXPIRADO' };
      const r = await filtroSaidaAgente.enfileirarEnvio(tel, () => transporteAgente.enviarImagem({
        instanciaNome: config.evolutionAssistantInstanceName,
        contatoTelefone: tel,
        imagemBase64: reg.base64Jpeg,
        legenda: legenda || reg.legendaSugerida
      }));
      if (r.sucesso) await memoriaConversaAgente.registrarMensagem(cId, 'noto', `[Print enviado: ${legenda || reg.legendaSugerida}]`).catch(() => false);
      return r.sucesso ? { ok: true } : { ok: false, motivo: r.erro ?? 'FALHA_ENVIO_IMAGEM' };
    },
    ...criarDependenciasAgendaAutonomaConta({ pool, contaId: cId, telefoneContratante: tel }),
    cancelarPesquisaAtiva: motivo => orquestradorInvestigacaoServer?.cancelarPesquisaAtiva(cId, motivo) ?? false
  });

  const repositorioPrintsServer = criarRepositorioPrintsTemporarios();

  if (process.env.NODE_ENV !== 'test' && config.workerEmbutidoAtivo !== false && config.notoPilotoRestrito !== true) {
    orquestradorInvestigacaoServer = criarOrquestradorInvestigacaoConta({
      pool,
      evolution: canalClinica,
      lerComprovante: leitorComprovante ? midia => leitorComprovante.ler(midia) : null,
      obterNavegadorWweb: (instancia, extrairTextoPdfFn) => gerenciadorWhatsappWeb.criarPortaAgente!(instancia, {
        lerComprovante: leitorComprovante ? midia => leitorComprovante.ler(midia) : null,
        extrairTextoPdf: extrairTextoPdfFn
      }),
      salvarPrintTemporario: dados => repositorioPrintsServer.salvar(dados),
      chaveCriptografia: config.encryptionKey,
      pepper: config.appPepper,
      supabase: authAdminService.supabaseClient,
      adnClient: adnNfseClient,
      obterAtendimentosAgenda: async (idConta, inicioIso, fimIso) => {
        const r = await consultarAgendaConta({ contaId: idConta, filtro: { dataInicio: inicioIso, dataFim: fimIso } });
        return r.ok && !r.emAndamento ? r.resumo.atendimentos : [];
      },
      apiKey: chaveLlmServer,
      modeloPesquisador: modeloPesquisaServer,
      aoConcluirParaOrquestrador: res => despertarOrquestradorComDossie({
        pool,
        painelUrl: config.appPublicOrigin ?? '',
        apiKey: chaveLlmServer,
        modeloNome: modeloTextoServer,
        carregarContextoMemoria: contaId => memoriaConversaAgente.carregarContexto(contaId),
        carregarMemoriaNucleo: contaId => blocosMemoriaAgente.carregarParaPrompt(contaId),
        consultarStatusAgendas: contaId => cofres.statusAgendas(cofreIdDaConta(contaId)),
        criarOnboardingAutonomo: (contaId, tel) => criarOnboardingAutonomoServer(contaId, tel, null),
        registrarMensagemSaida: async (contaId, texto) => {
          await memoriaConversaAgente.registrarMensagem(contaId, 'noto', texto);
        },
        enviarWhatsappContratante: async (_contaId, tel, texto) => {
          const baloes = separarBaloes(texto);
          if (baloes.length === 0) return false;
          return filtroSaidaAgente.enfileirarEnvio(tel, async () => {
            void transporteAgente.enviarPresenca(config.evolutionAssistantInstanceName, tel, 'composing').catch(() => false);
            await new Promise(r => setTimeout(r, 400));
            try {
              for (let i = 0; i < baloes.length; i++) {
                if (i > 0) {
                  void transporteAgente.enviarPresenca(config.evolutionAssistantInstanceName, tel, 'composing').catch(() => false);
                  await new Promise(r => setTimeout(r, 350));
                }
                if (!(await enviarWhatsappAssistente(tel, baloes[i]!))) return false;
              }
              return true;
            } finally {
              void transporteAgente.enviarPresenca(config.evolutionAssistantInstanceName, tel, 'paused').catch(() => false);
            }
          });
        }
      }, res)
    });
    orquestradorInvestigacaoServer.iniciarWorker();
    const emissorCasos = new PostgresEmissorDpsService(
      pool, config.encryptionKey, undefined, undefined, authAdminService.supabaseClient, new SefinNacionalClient(), false, true, false, false, 'homologacao'
    );
    iniciarWorkerCasosEmissao({
      pool,
      emissorDps: emissorCasos,
      storage: authAdminService.supabaseClient,
      permitirProducao: false,
      aoAutorizarNota: entrada => infraEmissaoConta!.orquestrador.entregarNotaAutorizada(entrada),
      aoFalharEmissao: async falha => {
        if (ehIndisponibilidadeGlobalSefin(falha.codigoErro)) {
          console.warn(`[Emissão] Instabilidade transitória (${falha.codigoErro}) mantida em monitoramento silencioso.`);
          return;
        }
        const ctx = await infraEmissaoConta!.obterContextoConta(falha.contaId);
        if (!ctx.telefoneMedico) return;
        const erroConta = [
          'PARAMETROS_FISCAIS_PENDENTES', 'PERFIL_FISCAL_INCOMPLETO',
          'CERTIFICADO_AUSENTE', 'AMBIENTE_FISCAL_BLOQUEADO'
        ].includes(falha.codigoErro ?? '');
        const cat = erroConta ? `erro_fiscal_conta:${falha.codigoErro}` : `erro_nota:${falha.casoId}`;
        if (filtroSaidaAgente.deveSuprimirRepeticao(ctx.telefoneMedico, falha.mensagemHumana, cat)) return;
        await enviarWhatsappAssistente(ctx.telefoneMedico, falha.mensagemHumana);
      }
    });
    const motorProativoServer = criarMotorRotinaProativa({
      pool,
      repositorioCasos: infraEmissaoConta!.repositorio,
      lerHorariosDoDia: async (contaId, diaIso, agora) => {
        const padrao = await cofres.statusAgendas(cofreIdDaConta(contaId));
        if (padrao.tribemd.conectada) {
          const r = await cofres.lerAgendaTribemdRapida(cofreIdDaConta(contaId), 1, agora);
          return r.ok ? (r.horariosHoje ?? []) : [];
        }
        if (padrao.amplimed.conectada) {
          const r = await cofres.lerAgendaAmplimed(cofreIdDaConta(contaId), diaIso, diaIso, false);
          if (!r.ok) return [];
          return r.dias.flatMap(d => d.consultas
            .filter(c => c.status !== 'cancelada' && c.status !== 'faltou')
            .map(c => ({
              paciente: c.paciente,
              inicioIso: c.dataHora || `${d.data}T09:00:00-03:00`,
              finalizado: c.status === 'realizada'
            })));
        }
        return [];
      },
      lerFinalizadosDoDiaDetalhado: async (contaId, diaIso, agora) => {
        const padrao = await cofres.statusAgendas(cofreIdDaConta(contaId));
        if (padrao.tribemd.conectada) {
          const r = await cofres.lerAgendaTribemdComDetalhes(cofreIdDaConta(contaId), 1, agora);
          return r.ok ? r.consultas.filter(c => c.data.slice(0, 10) === diaIso) : [];
        }
        if (padrao.amplimed.conectada) {
          const r = await cofres.lerAgendaAmplimed(cofreIdDaConta(contaId), diaIso, diaIso, true);
          if (!r.ok) return [];
          return r.dias.flatMap(d => d.elegiveis.map(e => ({
            data: e.dataHora || d.data,
            paciente: e.paciente,
            valorCentavos: e.valorCentavos,
            atendimentoId: e.idExterno,
            cpf: e.detalhe?.cpf ?? null,
            telefone: e.detalhe?.celular ?? null
          })));
        }
        return [];
      },
      prepararEmissaoProativa: entrada => infraEmissaoConta!.orquestrador.prepararEmissaoPeloMedico(entrada),
      retomarProntidaoFiscal: contaId => infraEmissaoConta!.orquestrador.retomarCasosAguardandoProntidaoFiscal(contaId),
      enviarTextoMedico: async (contaId, tel, texto) => {
        const ok = await enviarWhatsappAssistente(tel, texto);
        if (ok) await memoriaConversaAgente.registrarMensagem(contaId, 'noto', texto).catch(() => false);
        return ok;
      },
      possuiAgendaDigitalConectada: async contaId => {
        const padrao = await cofres.statusAgendas(cofreIdDaConta(contaId));
        if (padrao.tribemd.conectada || padrao.amplimed.conectada) return true;
        const gen = await consultarAgendaGenericaDaConta(contaId);
        return gen.conectada;
      },
      dispararVarreduraSemAgenda: async (contaId, tel, opcoes) => {
        await orquestradorInvestigacaoServer?.enfileirarInvestigacao({
          contaId,
          gatilho: 'rotina_agendada',
          telefoneContratante: tel,
          dias: opcoes?.dias ?? 3
        });
      }
    });
    motorProativoServer.iniciar();
    const acoesAgendadasWorker = criarWorkerAcoesAgendadas({
      pool,
      painelUrl: config.appPublicOrigin ?? '',
      apiKey: chaveLlmServer,
      modeloNome: modeloTextoServer,
      consultarStatusAgendas: contaId => cofres.statusAgendas(cofreIdDaConta(contaId)),
      carregarContextoMemoria: contaId => memoriaConversaAgente.carregarContexto(contaId),
      carregarMemoriaNucleo: contaId => blocosMemoriaAgente.carregarParaPrompt(contaId),
      criarOnboardingAutonomo: (contaId, tel) => criarOnboardingAutonomoServer(contaId, tel, null),
      registrarMensagemSaida: async (contaId, texto) => {
        await memoriaConversaAgente.registrarMensagem(contaId, 'noto', texto);
      },
      enviarWhatsappContratante: async (_contaId, tel, texto) => {
        const baloes = separarBaloes(texto);
        if (baloes.length === 0) return false;
        return filtroSaidaAgente.enfileirarEnvio(tel, async () => {
          void transporteAgente.enviarPresenca(config.evolutionAssistantInstanceName, tel, 'composing').catch(() => false);
          await new Promise(r => setTimeout(r, 400));
          try {
            for (let i = 0; i < baloes.length; i++) {
              if (i > 0) {
                void transporteAgente.enviarPresenca(config.evolutionAssistantInstanceName, tel, 'composing').catch(() => false);
                await new Promise(r => setTimeout(r, 350));
              }
              if (!(await enviarWhatsappAssistente(tel, baloes[i]!))) return false;
            }
            return true;
          } finally {
            void transporteAgente.enviarPresenca(config.evolutionAssistantInstanceName, tel, 'paused').catch(() => false);
          }
        });
      }
    });
    acoesAgendadasWorker.iniciarWorker();
  }
  const pareamentoOriginValido = Boolean(
    config.pareamentoWebhookOrigin && /^https:\/\/[^/]+$/i.test(config.pareamentoWebhookOrigin)
  );
  const cadastroDiretoHabilitado =
    config.notoCadastroAberto === true &&
    config.notoPilotoRestrito !== true &&
    config.notoAgentLoginContaExistenteApenas !== true &&
    pareamentoOriginValido;
  const cadastroDiretoWhatsapp = cadastroDiretoHabilitado
    ? criarServicoCadastroDiretoWhatsapp({
        repositorio: new PostgresCadastroDiretoRepositorio(pool),
        authAdminService,
        painelUrl: config.appPublicOrigin,
        exigirAgendaAntesConexao: true,
        geradorCodigo: {
          gerarCodigo: async ({ medicoId, telefone }) => {
            const resultado = await conectarInstanciaWhatsappMedico(pool, {
              medicoId,
              telefoneConsultorio: telefone,
              modoConexao: 'codigo',
              evolutionUrl: config.evolutionApiUrl,
              evolutionApiKey: config.evolutionGlobalApiKey,
              appWebhookUrl: config.pareamentoWebhookOrigin!,
              webhookSecret: config.evolutionWebhookSecret,
              aoConectar: async id => boasVindasInstancia(`medico_${id.replace(/-/g, '').slice(0, 12)}`)
            });
            return {
              ok: resultado.ok,
              jaConectado: resultado.status === 'open',
              pairingCode: resultado.pairingCode,
              nomeInstancia: resultado.nomeInstancia
            };
          }
        },
        geradorCodigoWhatsappWeb: {
          gerarCodigo: async ({ medicoId, telefone }) => {
            const resultado = await gerenciadorWhatsappWeb.iniciarPareamento({
              medicoId,
              modoConexao: 'codigo',
              telefoneConsultorio: telefone
            });
            return {
              ok: resultado.ok,
              jaConectado: resultado.status === 'open' || Boolean(resultado.conectado),
              pairingCode: resultado.pairingCode,
              nomeInstancia: resultado.nomeInstancia
            };
          }
        }
      })
    : undefined;
  app.use('/webhook/evolution', criarRouterWebhookAgente({
    pool,
    ativo: Boolean(config.notoAgentAtivo),
    envioAtivo: Boolean(config.notoAgentEnvioAtivo),
    segredo: config.notoAgentWebhookSecret ?? '',
    instancia: config.evolutionAssistantInstanceName,
    allowlist: config.envioRealAllowlist ?? [],
    ...(config.notoPilotoRestrito === true
      ? {}
      : config.notoCadastroAberto === true
        ? { modoAutorizacao: 'aberto' as const }
        : {
            modoAutorizacao: 'allowlist' as const,
            autorizarTelefoneExtra: tel => telefoneEstaNosContatosAtuais(pool, tel, config.envioRealAllowlist ?? [])
          }),
    ...(cadastroDiretoWhatsapp ? { cadastroDiretoWhatsapp } : {}),
    painelUrl: config.appPublicOrigin,
    apiKey: chaveLlmServer || undefined,
    modeloNome: modeloTextoServer,
    ...(orcamentoPiloto?{controleCusto:orcamentoPiloto}:{}),
    exigirControleCusto:Boolean(config.notoPilotoRestrito),
    tracesAtivos: config.notoAgentTracesAtivos,
    diagnosticoAtivo: config.notoPilotoRestrito && config.notoAgentDiagnosticoAtivo,
    registrarDiagnostico: (registro, contaId) =>
      registrarDiagnosticoAuditoria(pool, contaId, registro, config.notoAgentBuildRevisao ?? ''),
    ...(config.emissaoWhatsAppPropostaAtiva && config.emissaoWhatsAppProdutor ? {
      propostaEmissaoWhatsApp: (
        entrada:Parameters<typeof tratarPropostaEmissaoWhatsApp>[2],
        publicar:Parameters<typeof tratarPropostaEmissaoWhatsApp>[3]
      )=>tratarPropostaEmissaoWhatsApp(pool,config.emissaoWhatsAppProdutor!,entrada,publicar),
      enviarPropostaEmissao: async (telefone:string,texto:string)=>{
        const resultado = await transporteAgente.enviarTexto({
          instanciaNome:config.evolutionAssistantInstanceName,contatoTelefone:telefone,texto,linkPreview:false
        });
        return resultado.sucesso ? resultado.mensagemId ?? null : null;
      }
    } : {}),
    ...(config.emissaoWhatsAppProdutor ? {
      autorizarEmissaoWhatsApp: (contaId:string,texto:string,mensagemRef:string) =>
        tratarComandoEmissaoWhatsApp(pool,config.emissaoWhatsAppProdutor!,contaId,texto,mensagemRef)
    } : {}),
    consultarStatus: medicoId => cofres.statusAgendas(medicoId),
    consultarPanorama: (contaId, medicoIds) => consultarPanoramaFiscalDaConta(pool, contaId, medicoIds),
    ...(trabalhosHabilitados && pesquisaCrmConfigurada ? {
      agendarPesquisa: (contaId:string,medicoId:string,nome:string) =>
        agendarPesquisaRegistro(pool,contaId,medicoId,nome),
      solicitarLinkRegistro:async(contaId:string,medicoId:string,telefone:string,
        acao:'solicitar'|'consultar'|'substituir'='solicitar',mensagemId?:string)=>{
        const permitido=config.envioRealAllowlist?.length===1&&
          gerarVariantesTelefoneBrasileiro(config.envioRealAllowlist[0]!).some(v=>
            gerarVariantesTelefoneBrasileiro(telefone).includes(v));
        if(!permitido||!cofres.links)return {ok:false,motivo:'ENVIO_INDISPONIVEL'};
        return cofres.links.solicitarLinkRegistro(contaId,medicoId,telefone,acao,mensagemId);
      },
      adiarConfirmacaoRegistro:(contaId:string,medicoId:string)=>
        adiarConfirmacaoRegistro(pool,contaId,medicoId),
      aprovarRegistroProfissional:(contaId:string,medicoId:string,opcoes?:{confirmarRqe:boolean})=>
        aprovarRegistroProfissional(pool,contaId,medicoId,opcoes),
      proporCorrecaoPesquisa:(contaId:string,medicoId:string,dados:{crm:string;rqe?:string}) =>
        proporCorrecaoPesquisa(pool,contaId,medicoId,dados),
      concluirRevisaoPesquisa:(contaId:string,medicoId:string) =>
        concluirRevisaoPesquisa(pool,contaId,medicoId)
    } : {}),
    ...(trabalhosHabilitados ? {
      solicitarTrabalho: (pedido: import('./agente/trabalhos-duraveis.js').PedidoTrabalhoNoto) =>
        enfileirarTrabalhoNoto(pool,pedido),
      listarTrabalhos: (contaId:string,telefone:string,instancia:string) =>
        listarTrabalhosNoto(pool,contaId,telefone,instancia)
    } : {}),
    consultarConferencia: consultarConferenciaConta,
    consultarEntregaLink: async (referencia, agenda) => {
      const contaId=contaDoCofreId(referencia);
      if (!contaId) {
        const r=await pool.query('select conta_id from medicos where id=$1',[referencia]);
        if (!r.rows[0]?.conta_id) return null;
        return consultarEntregaLink(pool,r.rows[0].conta_id,agenda);
      }
      return consultarEntregaLink(pool,contaId,agenda);
    },
    ...(config.notoPilotoRestrito ? { receberCodigoAmplimed: (contaId: string | null, telefone: string, texto: string) => {
      const candidato = texto.trim();
      if (/^\d{6}$/.test(candidato)) return true;
      if (!/^amplimed\s+[a-f0-9]{8}(?:\s|$)/i.test(candidato)) return false;
      if (contaId) cofres.links?.receberCodigoAmplimed(contaId, telefone, candidato);
      return true;
    } } : {}),
    atualizarEstadoLink: async entrada => {
      const codigo=await diagnosticarRegistroEstadoEvolution(pool,entrada,
        config.evolutionAssistantInstanceName,config.evolutionAssistantWebhookSecret);
      // Recibos comuns não têm linha em cofre_links_entregas, mas devem ser
      // observáveis para distinguir API aceita de entrega ao WhatsApp.
      if(config.notoPilotoRestrito&&config.notoAgentDiagnosticoAtivo){
        const recibo=diagnosticarReciboSaida(config.evolutionAssistantWebhookSecret,
          config.evolutionAssistantInstanceName,config.envioRealAllowlist?.[0]??'',entrada);
        if(recibo)console.info('NOTO_MENSAGEM_SAIDA',JSON.stringify(recibo));
      }
      // Log classificado SEM ID, numero, token, URL, payload ou corpo da mensagem.
      if (codigo !== 'SEM_NUMERO_PN' || Date.now() >= proximoLogSemNumeroPn) {
        console.info('NOTO_RECIBO_LINK', codigo);
        if (codigo === 'SEM_NUMERO_PN') proximoLogSemNumeroPn = Date.now() + 60_000;
      }
      return codigo==='ATUALIZADO';
    },
    ...(config.notoPilotoRestrito ? {
      descobrirProfissionais: descobrirProfissionaisConta,
      confirmarProfissionais: async (medicoBaseId: string, nomes: string[]) => {
        const resultado = await confirmarMedicosDaConta(pool, medicoBaseId, nomes);
        return resultado.ok
          ? {
              ok: true,
              nomes: resultado.medicos.map(m => m.nomeCompleto),
              medicos: resultado.medicos.map(m => ({ id: m.id, nome: m.nomeCompleto }))
            }
          : { ok: false, motivo: resultado.motivo };
      },
      solicitarLinkAgenda: async (medicoId: string, agenda: 'tribemd' | 'amplimed', telefone: string) => {
        const seguro = config.envioRealAllowlist?.length === 1 &&
          gerarVariantesTelefoneBrasileiro(config.envioRealAllowlist[0]!).some(v => gerarVariantesTelefoneBrasileiro(telefone).includes(v));
        if (!seguro || !cofres.links) {
          return {
            aceitoParaEnvio: false,
            motivo: !seguro ? 'ENVIO_INDISPONIVEL' : !cofres.configuracaoOk ? 'INTEGRACAO_NAO_CONFIGURADA' : 'ENVIO_INDISPONIVEL'
          };
        }
        const r = contaDoCofreId(medicoId)
          ? await cofres.solicitarLinkConta(contaDoCofreId(medicoId)!, agenda, telefone)
          : await cofres.links.solicitarLinkCofre(medicoId, agenda, { contatoTelefone: telefone });
        return {
          aceitoParaEnvio: Boolean(r.ok && r.motivo === 'enviado'),
          ...(!r.ok || r.motivo !== 'enviado' ? { motivo: String(r.motivo) } : {})
        };
      },
      salvarDadosProfissionais: async (medicoId: string, dados: { nome?: string; crm?: string; rqe?: string }) => {
        try {
          const resultado = await salvarPerfilProfissional(pool, { medicoId, ...dados });
          return { ok: true, nome: resultado.nome, crm: resultado.crm, rqe: resultado.rqe };
        } catch {
          return { ok: false, motivo: 'DADOS_PROFISSIONAIS_NAO_GRAVADOS' };
        }
      },
      consultarProntidao: async (medicoId: string) => {
        const status = await consultarStatusOnboarding(pool, medicoId, false);
        return {
          certificadoValido: status.passos.passo3CertificadoValido,
          dadosProfissionaisCompletos: status.dadosProfissionaisCompletos && status.passos.passoProfissionalAprovado,
          dadosFiscaisConfirmados: status.passos.passo2FiscalConfirmado,
          liberadoParaEmitir: false
        };
      }
    } : {}),
    persistirConversa: Boolean(config.notoPilotoRestrito),
    memoriaConversa: memoriaConversaAgente,
    carregarMemoriaNucleo: contaId => blocosMemoriaAgente.carregarParaPrompt(contaId),
    carregarCasosOperacionais: contaId => casosOperacionaisServerRepo.listarParaPrompt(contaId, 6),
    carregarAssuntosConversa: contaId => assuntosConversaServerRepo.listarPorConta(contaId, 20),
    encerrarAssuntoExplicitamente: async (contaId, motivo) => {
      await assuntosConversaServerRepo.encerrarAtivosSemNovidade({
        contaId,
        estado: 'encerrado_pelo_usuario',
        motivo
      });
    },
    agendarFollowUpAssuntoAberto: async (contaId, telefone) => {
      const assuntos = await assuntosConversaServerRepo.listarPorConta(contaId, 20).catch(() => []);
      const candidato = selecionarAssuntoParaAgendarFollowUp(assuntos);
      if (!candidato) return;
      const chave = normalizarChaveAssunto(candidato.titulo);
      await acoesAgendadasServerRepo.agendar({
        contaId,
        telefoneContratante: telefone,
        origem: 'assuntos_conversa',
        tipo: 'agendar_retorno_unico',
        motivo: 'followup_assunto_aberto',
        objetivo: `Confirmar em 1 frase se o usuário deseja continuar ou encerrar o assunto: ${candidato.titulo}`,
        alvo: chave,
        chaveDedup: `followup_assunto_aberto:${chave}`,
        oportunidades: [],
        executarEmIso: new Date(calcularProximoHorarioExecucaoMs({
          atrasoMinutos: ATRASO_FOLLOWUP_ASSUNTO_MIN,
          requerContato: true
        })).toISOString(),
        repetirACadaMin: null,
        maxExecucoes: 1,
        requerContato: true,
        condicaoParada: 'assunto_encerrado_ou_respondido'
      });
    },
    carregarAgendamentosAtivos: contaId => acoesAgendadasServerRepo.listarPendentesConta(contaId, 8),
    dispararSleepTime: (contaId, sinais) => sleepTimeAgente.notificarTurno(contaId, sinais),
    marcarLida: async chave => (await transporteAgente.marcarLida({
      instanciaNome: config.evolutionAssistantInstanceName,
      contatoTelefone: chave.remoteJid.split('@')[0] ?? '',
      mensagemId: chave.id, chaveMensagem: chave
    })).sucesso,
    reagir: (chave, emoji) => transporteAgente.reagirMensagem(config.evolutionAssistantInstanceName, chave, emoji),
    reacoesSeletivas: true,
    presenca: (telefone, estado, opcoes) => transporteAgente.enviarPresenca(config.evolutionAssistantInstanceName, telefone, estado, opcoes),
    assinarPresenca: telefone => transporteAgente.assinarPresenca(config.evolutionAssistantInstanceName, telefone),
    serializarEnvio: (tel, fn) => filtroSaidaAgente.enfileirarEnvio(tel, fn),
    ...(config.notoPilotoRestrito !== true ? {
      janelaCoalescenciaMs: 4500,
      janelaInicialCoalescenciaMs: 4500,
      janelaPreambuloCoalescenciaMs: 8000,
      janelaRajadaCoalescenciaMs: 6500,
      ttlDigitandoCoalescenciaMs: 15000,
      maxEsperaCoalescenciaMs: 60000,
      gracaAposPausarCoalescenciaMs: 3500,
      mostrarOnline: false,
      pausaEntreBaloesMs: 350
    } : {}),
    baixarMidia: (inst, msgId) => transporteAgente.obterBase64MensagemMidia(inst, msgId),
    ...(transcritorAudio ? { transcreverAudio: midia => transcritorAudio.transcrever(midia) } : {}),
    ...(leitorComprovante && config.notoPilotoRestrito !== true ? {
      lerComprovante: midia => leitorComprovante.ler(midia),
      processarComprovanteMedico: async entrada => {
        const r = await infraEmissaoConta!.orquestrador.processarComprovanteRecebido({
          contaId: entrada.contaId,
          origem: 'comprovante_medico',
          comprovante: entrada.comprovante,
          mensagemId: entrada.mensagemId,
          chaveMensagemMedico: entrada.chaveMensagem
        });
        return r as unknown as Record<string, unknown>;
      }
    } : {}),
    enviar: async (telefone, texto, opcoes) => {
      const resultado = await transporteAgente.enviarTexto({
        instanciaNome: config.evolutionAssistantInstanceName, contatoTelefone: telefone, texto,
        ...(opcoes?{linkPreview:opcoes.linkPreview}:{})
      });
      if(config.notoPilotoRestrito&&config.notoAgentDiagnosticoAtivo){
        const aceite=diagnosticarAceiteSaida(config.evolutionAssistantWebhookSecret,
          config.evolutionAssistantInstanceName,resultado);
        console.info('NOTO_MENSAGEM_SAIDA',JSON.stringify(aceite));
      }
      return resultado.sucesso;
    },
    ...(config.notoPilotoRestrito !== true ? {
      carregarAgendamentosAtivos: contaId => new PostgresAcoesAgendadasRepositorio(pool).listarPendentesConta(contaId, 8)
    } : {}),
    onboardingAutonomo: (contaId, telefone, chaveMensagem) =>
      criarOnboardingAutonomoServer(contaId, telefone, chaveMensagem ?? null)
  }));

  const cadastroCertificado = new CadastroCertificado(new PostgresCadastro(pool), criarConsultaEmpresa(config.hubDesenvolvedorToken), consultaRegistro,
    async (medicoId, certificadoId) => {
      const cert = await carregarCertificadoMedico(pool, authAdminService.supabaseClient, medicoId);
      if (!cert || cert.id !== certificadoId) return undefined;
      return extrairChavesCertificado(cert.pfxBuffer, cert.senhaCertificado).documentoTitular;
    }, hubCpfClient ? cpf => hubCpfClient.consultar(cpf) : undefined, pesquisaCrmConfigurada, 'openserp');
  if (process.env.NODE_ENV !== 'test' && config.notoPilotoRestrito !== true) {
    const timer = setInterval(() => {
      // Enriquecimento automático via OpenSerp sem envio de perguntas no WhatsApp.
      void cadastroCertificado.recuperar().catch(() => console.warn('[Cadastro automático]', {codigo:'RECUPERACAO_FALHOU',acao:'verificar migrate:cadastro'}));
    }, 5000);
    timer.unref();
  }

  const aoConectarWhatsapp = async (medicoId: string) => {
    const nomeInstancia = `medico_${medicoId.replace(/-/g, '').slice(0, 12)}`;
    await boasVindasInstancia(nomeInstancia);
  };

  // Healthcheck para o Easypanel
  app.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Readiness inclui as colunas usadas pelo onboarding: um banco conectado
  // mas com schema incompleto nao pode receber novos cadastros.
  let ultimoAvisoReady = 0;
  app.get('/ready', async (_req: Request, res: Response) => {
    try {
      await pool.query(`select m.solicitar_cpf_direto_paciente,
          pf.proximo_numero_dps, pf.serie_dps, pf.opcao_simples_nacional,
          pf.extraido_automaticamente, pf.dados_reforma_tributaria,
          msf.aliquota_iss, msf.parametros_emissao,
          t.medico_id, w.nome_instancia
        from medicos m
        left join medico_perfil_fiscal pf on pf.medico_id=m.id
        left join medico_servicos_fiscais msf on msf.medico_id=m.id
        left join cadastro_certificado_trabalhos t on t.medico_id=m.id
        left join whatsapp_instancias w on w.medico_id=m.id
        limit 0`);
      if (config.notoPilotoRestrito === true) {
        // Bloqueia lançamento do piloto sem a reserva durável contra duplicidade.
        await pool.query('select conta_id from noto_boas_vindas_pareamento limit 0');
        await pool.query('select conta_id from noto_agent_conversas limit 0');
        await pool.query('select conta_id from noto_agent_mensagens limit 0');
      }
      res.json({ status: 'ready' });
    } catch (erro) {
      // Nunca registrar a mensagem do driver (pode conter URL/credenciais).
      // Limita o volume para healthchecks frequentes.
      if (Date.now() - ultimoAvisoReady > 60_000) {
        ultimoAvisoReady = Date.now();
        console.warn('[ready] schema_ou_banco_indisponivel', { codigo: codigoSeguroFalhaReady(erro) });
      }
      res.status(503).json({ status: 'unavailable' });
    }
  });

  app.use('/api/conta/cadastro', criarRouterCadastroPainel({
    pool,repo:cadastroCertificado.repo,
    autenticar: async token => { const { data,error } = await authAdminService.supabaseClient.auth.getUser(token);return error?null:data.user?.id??null; },
  }));
  app.use('/api/whatsapp', criarRouterStatusWhatsapp({
    pool,
    autenticar: async token => { const { data, error } = await authAdminService.supabaseClient.auth.getUser(token); return error ? null : data.user?.id ?? null; },
    consultar: medicoId => consultarStatusInstanciaWhatsapp(pool, {
      medicoId, evolutionUrl: config.evolutionApiUrl, evolutionApiKey: config.evolutionGlobalApiKey,
      whatsappWeb: gerenciadorWhatsappWeb,
      aoConectar: aoConectarWhatsapp
    })
  }));

  // API de Emissão de NFS-e (compatível com Focus NFe + Zero-Config)
  const emissaoApiRepo = new PostgresEmissaoApiRepositorio(pool, config.encryptionKey, config.appPepper);
  const routerNfse = criarRouterNfse({
    repositorio: emissaoApiRepo,
    autenticar: async token => {
      // NFS-e: somente sessão Supabase Auth verificada. Nunca interpretar token
      // como medicos.id/usuarios.id nem usar resolvedor com INSERT implícito.
      try {
        const { data, error } = await authAdminService.supabaseClient.auth.getUser(token);
        if (error || !data.user?.id) return null;
        const { rows } = await pool.query(`
          select m.id from usuarios u
          join medicos m on m.usuario_id = u.id and m.conta_id = u.conta_id
          where u.auth_user_id = $1 and u.ativo = true
          limit 2
        `, [data.user.id]);
        // A API legada recebe um token, não uma seleção explícita de médico:
        // recusar vínculo ambíguo em vez de usar o primeiro arbitrariamente.
        return rows.length === 1 ? String(rows[0]!.id) : null;
      } catch {
        return null;
      }
    }
  });
  // O piloto restrito permite leitura fiscal legada, mas não aceita criar solicitações.
  // Mesmo com um token válido, nenhuma rota POST de NFS-e deve enfileirar emissão.
  const bloquearEmissaoPiloto = (req: Request, res: Response, next: () => void) => {
    if (config.notoPilotoRestrito === true && req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(503).json({ ok: false, codigo: 'EMISSAO_DESLIGADA_NA_HOMOLOGACAO' });
      return;
    }
    next();
  };
  app.use('/api/v1/nfse', bloquearEmissaoPiloto, routerNfse);
  app.use('/v2/nfse', bloquearEmissaoPiloto, routerNfse);
  app.use('/v2/nfsen', bloquearEmissaoPiloto, routerNfse);

  // UI Web de Entrada e Assets Estáticos
  app.use('/assets', express.static(join(__dirname, 'assets'), OPCOES_ARQUIVOS_ESTATICOS));
  app.get('/', (_req: Request, res: Response) => {
    res.sendFile(join(__dirname, 'ui', 'index.html'));
  });

  // Páginas institucionais simples (Google Console)
  app.get('/sobre', (_req: Request, res: Response) => {
    res.sendFile(join(__dirname, 'ui', 'sobre.html'));
  });
  app.get('/termos', (_req: Request, res: Response) => {
    res.sendFile(join(__dirname, 'ui', 'termos.html'));
  });
  app.get('/privacidade', (_req: Request, res: Response) => {
    res.sendFile(join(__dirname, 'ui', 'privacidade.html'));
  });

  // Verificação de propriedade do domínio no Google Search Console
  app.get('/google7e12f4f1b60db1c4.html', (_req: Request, res: Response) => {
    res.sendFile(join(__dirname, 'ui', 'google7e12f4f1b60db1c4.html'));
  });

  // Rota de Solicitação de OTP (WhatsApp)
  app.post('/api/auth/otp/solicitar', async (req: Request, res: Response) => {
    try {
      const { telefone } = req.body || {};
      if (!telefone) {
        return res.status(400).json({ ok: false, detalhe: 'Telefone é obrigatório' });
      }

      if (config.notoPilotoRestrito === true) {
        const permitidos = config.envioRealAllowlist ?? [];
        const variantes = gerarVariantesTelefoneBrasileiro(String(telefone));
        if (permitidos.length !== 1 || !variantes.some(v =>
          gerarVariantesTelefoneBrasileiro(permitidos[0]!).includes(v))) {
          return res.status(403).json({ ok: false, motivo: 'telefone_nao_autorizado' });
        }
      } else if (config.notoCadastroAberto !== true) {
        const permitido = await telefoneEstaNosContatosAtuais(pool, String(telefone), config.envioRealAllowlist ?? []);
        if (!permitido) {
          return res.status(403).json({
            ok: false,
            motivo: 'telefone_nao_autorizado',
            detalhe: 'Novos cadastros estão fechados no momento; acesso mantido somente para os contatos atuais.'
          });
        }
      }

      const resultado = await solicitarOtp(telefone, {
        repositorio: otpRepo,
        enviador: evolutionClient,
        pepper: config.appPepper
      });

      if (!resultado.ok) {
        return res.status(400).json(resultado);
      }

      return res.json(resultado);
    } catch (err: any) {
      console.error('Erro na solicitação de OTP:', err);
      return res.status(500).json({ ok: false, detalhe: err?.message || 'Erro interno do servidor' });
    }
  });

  // Rota de Verificação de OTP e Sessão Supabase
  app.post('/api/auth/otp/verificar', async (req: Request, res: Response) => {
    try {
      const { telefone, codigo } = req.body || {};
      if (!telefone || !codigo) {
        return res.status(400).json({ ok: false, detalhe: 'Telefone e código são obrigatórios' });
      }
      if (config.notoPilotoRestrito !== true && config.notoCadastroAberto !== true) {
        const permitido = await telefoneEstaNosContatosAtuais(pool, String(telefone), config.envioRealAllowlist ?? []);
        if (!permitido) {
          return res.status(403).json({
            ok: false,
            motivo: 'telefone_nao_autorizado',
            detalhe: 'Novos cadastros estão fechados no momento; acesso mantido somente para os contatos atuais.'
          });
        }
      }

      // Só o telefone explicitamente autorizado usa o login piloto
      // "conta existente apenas"; demais usuários mantêm o login normal.
      const allowlistTeste = config.envioRealAllowlist ?? [];
      const testeAutorizado = allowlistTeste.length === 1 &&
        gerarVariantesTelefoneBrasileiro(String(telefone ?? '')).some(
          v => gerarVariantesTelefoneBrasileiro(allowlistTeste[0]!).includes(v));
      const resultado = await autenticarComOtp(telefone, codigo, {
        otpRepositorio: otpRepo,
        authAdminService,
        pepper: config.appPepper,
        localizarContaExistente: config.notoAgentLoginContaExistenteApenas && testeAutorizado
          ? numero => localizarContaExistentePorTelefone(pool, numero)
          : undefined
      });

      if (!resultado.ok) {
        return res.status(401).json(resultado);
      }

      // Nenhuma boas-vindas no OTP. O envio só ocorre após OPEN real na Evolution.
      return res.json(resultado);
    } catch (err: any) {
      console.error('Erro na verificação de OTP:', err);
      return res.status(500).json({ ok: false, detalhe: err?.message || 'Erro interno do servidor' });
    }
  });

  const depsOtpEmail = { config, repositorio: new PostgresOtpEmailRepositorio(pool), authAdminService,
    enviador: opcoes.enviadorOtpEmail ?? new EnviarOtpEmailResend(config.resendApiKey, config.loginOtpEmailFrom) };
  const rotasOtpEmail = [
    { caminho: '/api/auth/otp/email/solicitar', processar: (body: Record<string, unknown>) => solicitarOtpEmail(body.email, depsOtpEmail) },
    { caminho: '/api/auth/otp/email/verificar', processar: (body: Record<string, unknown>) => autenticarComOtpEmail(body.email, body.codigo, depsOtpEmail) }
  ];
  for (const { caminho, processar } of rotasOtpEmail) app.post(caminho, async (req: Request, res: Response) => {
    try {
      const resultado = await processar(req.body || {});
      if (resultado.ok) return res.json(resultado);
      const status = resultado.motivo === 'canal_desativado' ? 404 : resultado.motivo === 'email_nao_permitido' ? 403
        : caminho.endsWith('/verificar') ? 401 : 400;
      return res.status(status).json(resultado);
    } catch {
      console.error('LOGIN_OTP_EMAIL_FALHOU');
      return res.status(500).json({ ok: false, motivo: 'otp_email_indisponivel' });
    }
  });

  // O mesmo token Supabase emitido no OTP é validado antes de QUALQUER
  // operação nessas rotas. A consulta de vínculo nunca cria registros.
  const rotasProtegidas = [
    '/api/onboarding/confirmar-fiscal', '/api/onboarding/certificado',
    '/api/onboarding/nome', '/api/conta/perfil', '/api/conta/preferencias',
    '/api/onboarding/buscar-referencia', '/api/onboarding/xml',
    '/api/onboarding/status', '/api/onboarding/agenda-inicial',
    '/api/onboarding/whatsapp/iniciar', '/api/onboarding/whatsapp/status'
  ];
  app.use(rotasProtegidas, criarGuardaMedicoDaConta({
    pool,
    autenticar: async token => {
      const { data, error } = await authAdminService.supabaseClient.auth.getUser(token);
      return error ? null : data.user?.id ?? null;
    }
  }));

  // --- ROTAS DO ONBOARDING MÉDICO (5 PASSOS) ---

  // Passo 0: Status Geral do Onboarding
  app.get('/api/onboarding/status', async (req: Request, res: Response) => {
    try {
      // Guard já verificou sessão + vínculo sem SELECT sensível nem criação.
      const { medicoId } = medicoAutorizado(res);
      let status = await consultarStatusOnboarding(pool, medicoId, config.preparacaoFiscalAtiva);
      // Reconcile an outdated local record before asking an already linked user to pair again.
      if (status.passos.passo4WhatsappVinculado && !status.passos.passo4WhatsappConectado) {
        const conexao = await consultarStatusInstanciaWhatsapp(pool, {
          medicoId,
          evolutionUrl: config.evolutionApiUrl,
          evolutionApiKey: config.evolutionGlobalApiKey,
          whatsappWeb: gerenciadorWhatsappWeb,
          aoConectar: aoConectarWhatsapp
        });
        if (conexao.ok && conexao.conectado) {
          status = await consultarStatusOnboarding(pool, medicoId, config.preparacaoFiscalAtiva);
        }
      }

      return res.json({ ok: true, status, medicoId });
    } catch (err: any) {
      return res.status(500).json({ ok: false, detalhe: err?.message || 'Erro ao consultar status' });
    }
  });

  // Passo 1: Nome do Médico / Usuário
  app.post('/api/onboarding/nome', async (req: Request, res: Response) => {
    try {
      const { nome } = req.body || {};
      const { medicoId, usuarioId, medicoUsuarioId } = medicoAutorizado(res);
      if (!nome || typeof nome !== 'string' || nome.trim().length < 2) {
        return res.status(400).json({ ok: false, detalhe: 'Nome completo é obrigatório' });
      }
      const nomeLimpo = nome.trim();
      await pool.query('update medicos set nome_completo = $2, atualizado_em = now() where id = $1', [medicoId, nomeLimpo]);
      // A atualização de identidade da conta só alcança o próprio usuário.
      if (medicoUsuarioId === usuarioId) {
        await pool.query('update usuarios set nome = $2, atualizado_em = now() where id = $1', [usuarioId, nomeLimpo]);
      }
      return res.json({ ok: true, nome: nomeLimpo, medicoId });
    } catch (err: any) {
      return res.status(500).json({ ok: false, detalhe: err?.message || 'Erro ao salvar nome' });
    }
  });

  // Atualizar Perfil do Médico (Nome, CRM, RQE) na aba Conta
  app.post('/api/conta/perfil', async (req: Request, res: Response) => {
    try {
      const { nome, crm, rqe, email } = req.body || {};
      const { medicoId, usuarioId, medicoUsuarioId } = medicoAutorizado(res);
      const proprioUsuario = medicoUsuarioId === usuarioId;
      if (!proprioUsuario && email !== undefined) {
        return res.status(403).json({ ok: false, detalhe: 'E-mail de outro usuário não pode ser alterado' });
      }
      const perfil = await salvarPerfilProfissional(pool, {
        medicoId, nome, crm, rqe, email, atualizarUsuarioVinculado: proprioUsuario,
        ...(proprioUsuario ? { usuarioId } : {})
      });
      await dadosProfissionais.retomar(medicoId);
      return res.json({ ok: true, ...perfil });
    } catch (err: any) {
      if (err instanceof ZodError) return res.status(400).json({ ok: false, detalhe: err.issues[0]?.message });
      if (err?.code === '23505') return res.status(409).json({ ok: false, detalhe: 'Este e-mail já está associado a outra conta.' });
      if (err instanceof ErroPerfilProfissional) return res.status(400).json({ ok: false, detalhe: err.message });
      return res.status(500).json({ ok: false, detalhe: err?.message || 'Erro ao atualizar perfil' });
    }
  });

  // Atualizar Preferências do Médico (ex: solicitar CPF direto para o paciente ou médico)
  app.post('/api/conta/preferencias', async (req: Request, res: Response) => {
    try {
      const { solicitarCpfDiretoPaciente } = req.body || {};
      const { medicoId } = medicoAutorizado(res);
      const resultado = await salvarPreferenciasMedico(pool, {
        medicoId,
        solicitarCpfDiretoPaciente: Boolean(solicitarCpfDiretoPaciente)
      });
      return res.json({ ok: true, ...resultado });
    } catch (err: any) {
      return res.status(400).json({ ok: false, detalhe: err?.message || 'Erro ao salvar preferências' });
    }
  });

  // Nova consulta usando o A1 já armazenado; nenhuma cidade é fixada no código.
  app.post('/api/onboarding/buscar-referencia', async (req: Request, res: Response) => {
    try {
      if (!req.body?.medicoId) return res.status(400).json({ ok: false, detalhe: 'Médico não informado.' });
      const { medicoId } = medicoAutorizado(res);
      const certificado = await carregarCertificadoMedico(pool, authAdminService.supabaseClient, medicoId);
      if (!certificado) throw new Error('Cadastre seu certificado A1 para localizar a nota.');
      const titular = extrairChavesCertificado(certificado.pfxBuffer, certificado.senhaCertificado);
      if (!titular.documentoTitular || !titular.validoAte || titular.validoAte < new Date()
        || (titular.validoDe && titular.validoDe > new Date())) throw new Error('O certificado precisa estar válido e identificar seu titular.');
      const consulta = await adnNfseClient.buscarNfseMaisRecente(certificado.pfxBuffer, certificado.senhaCertificado, titular.documentoTitular);
      console.info('[ADN] Busca de referência concluída:', consulta.resumo);
      const fiscal = await processarOnboardingXml({
        pool, supabase: authAdminService.supabaseClient,
        documentoTitularEsperado: titular.documentoTitular, chaveCriptografia: config.encryptionKey, ...escopoFiscalPiloto(medicoId), pepperCpf: config.appPepper
      },
        medicoId, consulta.documento.xml);
      const adocaoFiscal = await adotarReferenciaConsentida({ pool, preparacaoFiscalAtiva: Boolean(config.preparacaoFiscalAtiva), ...escopoFiscalPiloto(medicoId) },
        medicoId, fiscal.parametros.dadosReformaTributaria.hash);

      return res.json({ ...fiscal, medicoId, fonte: 'adn', nsu: consulta.documento.nsu, adocaoFiscal });
    } catch (erro: any) {
      console.warn('[ADN] Busca de referência pendente:', { etapa: 'busca_referencia', codigo: erro?.codigo || 'BUSCA_FALHOU', diagnostico: erro?.diagnostico, mensagem: erro?.message });
      return res.status(400).json({ ok: false, detalhe: 'Não foi possível buscar sua nota pelo certificado. Tente novamente ou envie o XML como alternativa.' });
    }
  });

  // Passo 3 (fallback): Upload e extracao manual do XML de referencia
  app.post('/api/onboarding/xml', async (req: Request, res: Response) => {
    try {
      const { medicoId: medicoIdRaw, xmlString } = req.body || {};
      if (!medicoIdRaw || !xmlString) {
        return res.status(400).json({ ok: false, detalhe: 'medicoId e xmlString são obrigatórios' });
      }
      const { medicoId } = medicoAutorizado(res);
      const certificado = await carregarCertificadoMedico(pool, authAdminService.supabaseClient, medicoId);
      if (!certificado) throw new Error('Cadastre o certificado A1 antes de importar a nota de referência.');
      const documentoTitularEsperado = extrairChavesCertificado(certificado.pfxBuffer, certificado.senhaCertificado).documentoTitular;
      if (!documentoTitularEsperado) throw new Error('Não foi possível identificar o titular do certificado.');
      const resultado = await processarOnboardingXml(
        {
          pool,
          documentoTitularEsperado,
          supabase: authAdminService.supabaseClient,
          chaveCriptografia: config.encryptionKey,
          ...escopoFiscalPiloto(medicoId), pepperCpf: config.appPepper
        },
        medicoId,
        xmlString
      );
      return res.json({ ...resultado, medicoId });
    } catch (err: any) {
      console.error('Erro na extração do XML:', err);
      return res.status(400).json({ ok: false, detalhe: err?.message || 'Falha ao processar XML' });
    }
  });

  // Passo 3: Confirmacao dos parametros fiscais encontrados
  app.post('/api/onboarding/confirmar-fiscal', async (req: Request, res: Response) => {
    try {
      const {
        medicoId: medicoIdRaw,
        razaoSocial,
        especialidade,
        aliquotaIss,
        serieDps,
        proximoNumeroDps,
        opcaoSimplesNacional,
        parametrosEmissao,
        referenciaHash,
        usarReferencia
      } = req.body || {};
      if (!medicoIdRaw) {
        return res.status(400).json({ ok: false, detalhe: 'medicoId é obrigatório' });
      }
      const { medicoId } = medicoAutorizado(res);
      const {contaPilotoHomologacao}=escopoFiscalPiloto(medicoId);
      await confirmarParametrosFiscais(pool, usarReferencia === true ? { medicoId, referenciaHash, usarReferencia: true } : {
        medicoId,
        razaoSocial,
        especialidade,
        aliquotaIss: aliquotaIss !== undefined ? Number(aliquotaIss) : undefined,
        serieDps,
        proximoNumeroDps: proximoNumeroDps !== undefined ? Number(proximoNumeroDps) : undefined,
        opcaoSimplesNacional,
        parametrosEmissao,
        referenciaHash,
        usarReferencia: usarReferencia === true
      }, ...(contaPilotoHomologacao?[contaPilotoHomologacao] as const:[]));

      return res.json({ ok: true, mensagem: 'Parâmetros fiscais confirmados com sucesso', medicoId });
    } catch (err: any) {
      if (req.body?.usarReferencia === true) {
        console.warn('[Fiscal] Adoção da referência pendente:', { codigo: err?.codigo || 'CONFIRMACAO_FALHOU', diagnostico: err?.diagnostico, mensagem: err?.message });
        if (err instanceof ErroAdocaoReferencia) return res.status(400).json({ ok: false, codigo: err.codigo, detalhe: err.message });
        return res.status(400).json({ ok: false, detalhe: 'Ainda não conseguimos adotar a configuração completa dessa nota. Busque a referência novamente; se persistir, a equipe precisa analisar o caso antes de liberar a emissão.' });
      }
      return res.status(400).json({
        ok: false, detalhe: Array.isArray(err?.issues)
          ? err.issues.map((e: any) => `${e.path.join('.')}: ${e.message}`).join('; ')
          : err?.message || 'Erro ao confirmar parâmetros fiscais'
      });
    }
  });

  // Passo 2: Certificado A1 + importacao automatica da ultima NFS-e pelo ADN
  app.post('/api/onboarding/certificado', async (req: Request, res: Response) => {
    try {
      const { medicoId: medicoIdRaw, arquivoBase64, senha, consentimentoFiscal } = req.body || {};
      if (consentimentoFiscal !== versaoConsentimentoFiscal) {
        return res.status(400).json({ ok: false, detalhe: 'Atualize a página antes de continuar com o certificado.' });
      }
      if (!medicoIdRaw || !arquivoBase64 || !senha) {
        return res.status(400).json({ ok: false, detalhe: 'medicoId, arquivo e senha são obrigatórios' });
      }
      const { medicoId, usuarioId } = medicoAutorizado(res);
      const arquivoBuffer = Buffer.from(arquivoBase64, 'base64');

      let certificado: ReturnType<typeof extrairChavesCertificado>;
      try {
        certificado = extrairChavesCertificado(arquivoBuffer, senha);
      } catch (err: any) {
        return res.status(400).json({
          ok: false,
          detalhe: `Certificado A1 ou senha invalidos: ${err?.message || 'nao foi possivel abrir o arquivo'}`
        });
      }

      const { validoDe, validoAte, documentoTitular } = certificado;
      const agora = Date.now();
      if (!validoDe || !validoAte || !Number.isFinite(validoDe.getTime()) || !Number.isFinite(validoAte.getTime())) {
        return res.status(400).json({ ok: false, detalhe: 'Não consegui verificar as datas do certificado A1.' });
      }
      if (validoDe.getTime() > agora || validoAte.getTime() <= agora) {
        return res.status(400).json({ ok: false, detalhe: 'O certificado A1 está fora do período de validade.' });
      }

      const resultado = await salvarCertificadoMedico(pool, authAdminService.supabaseClient, {
        medicoId,
        arquivoBuffer,
        usuarioId, validoDe, validoAte,
        senhaCertificado: senha
      });

      await cadastroCertificado.agendar({medicoId, certificadoId:resultado.certificadoId, documentoTitular}).catch(() =>
        console.warn('[Cadastro automático]', {codigo:'AGENDAMENTO_FALHOU'}));

      try {
        if (!documentoTitular) {
          throw new Error('Nao foi possivel identificar o CPF/CNPJ do titular no certificado A1.');
        }
        const consulta = await adnNfseClient.buscarNfseMaisRecente(arquivoBuffer, senha, documentoTitular);
        console.info('[ADN] Busca de referência concluída:', consulta.resumo);
        const fiscal = await processarOnboardingXml(
          {
            pool,
            documentoTitularEsperado: documentoTitular,
            supabase: authAdminService.supabaseClient,
            chaveCriptografia: config.encryptionKey,
            ...escopoFiscalPiloto(medicoId), pepperCpf: config.appPepper
          },
          medicoId,
          consulta.documento.xml
        );

        const adocaoFiscal = await adotarReferenciaConsentida({ pool, preparacaoFiscalAtiva: Boolean(config.preparacaoFiscalAtiva), ...escopoFiscalPiloto(medicoId) },
          medicoId, fiscal.parametros.dadosReformaTributaria.hash);

        return res.json({
          ...resultado,
          medicoId,
          adocaoFiscal,
          importacaoFiscal: {
            ...fiscal,
            fonte: 'adn',
            nsu: consulta.documento.nsu,
            chaveAcesso: consulta.documento.chaveAcesso
          }
        });
      } catch (err: any) {
        console.warn('[ADN] Importacao automatica indisponivel:', { etapa: 'importacao_referencia', codigo: err?.codigo || 'IMPORTACAO_FALHOU', diagnostico: err?.diagnostico, mensagem: err?.message });
        return res.json({
          ...resultado,
          medicoId,
          importacaoFiscal: {
            ok: false,
            codigo: err?.codigo || 'IMPORTACAO_FALHOU',
            diagnostico: err?.diagnostico,
            detalhe: 'Não foi possível buscar sua nota pelo certificado. Tente novamente ou envie o XML como alternativa.'
          }
        });
      }
    } catch (err: any) {
      console.error('Erro ao salvar certificado:', { codigo: err?.code, mensagem: err?.message });
      return res.status(500).json({ ok: false, detalhe: 'Não foi possível salvar o certificado. Tente novamente.' });
    }
  });

  app.post('/api/onboarding/agenda-inicial', async (req: Request, res: Response) => {
    try {
      const { medicoId } = medicoAutorizado(res);
      const usaAgendaFisica = Boolean(req.body?.usaAgendaFisica);
      const nomeAgenda = typeof req.body?.nomeAgenda === 'string' ? req.body.nomeAgenda.trim() : null;
      const resultado = await registrarAgendaInicialPorMedico(pool, { medicoId, usaAgendaFisica, nomeAgenda });
      return res.status(resultado.ok ? 200 : 400).json(resultado);
    } catch (err: any) {
      return res.status(500).json({ ok: false, detalhe: err?.message || 'Erro ao salvar agenda inicial' });
    }
  });

  // Passo 4: Conectar WhatsApp do Consultório (Evolution API ou WhatsApp Web sem agenda digital)
  app.post('/api/onboarding/whatsapp/iniciar', async (req: Request, res: Response) => {
    try {
      const { medicoId: medicoIdRaw, telefoneConsultorio, modoConexao } = req.body || {};
      if (modoConexao !== undefined && modoConexao !== 'codigo' && modoConexao !== 'qrcode') {
        return res.status(400).json({ ok: false, detalhe: 'Modo de conexão inválido.' });
      }
      if (!medicoIdRaw) {
        return res.status(400).json({ ok: false, detalhe: 'medicoId é obrigatório' });
      }
      const { medicoId } = medicoAutorizado(res);
      const resultado = await conectarInstanciaWhatsappMedico(pool, {
        medicoId,
        telefoneConsultorio,
        modoConexao,
        evolutionUrl: config.evolutionApiUrl,
        evolutionApiKey: config.evolutionGlobalApiKey,
        appWebhookUrl: config.pareamentoWebhookOrigin ?? '',
        webhookSecret: config.evolutionWebhookSecret,
        exigirWebhookHttps: true,
        whatsappWeb: gerenciadorWhatsappWeb,
        aoConectar: aoConectarWhatsapp
      });

      const nomeInstancia = resultado.nomeInstancia || `medico_${medicoId.replace(/-/g, '').slice(0, 12)}`;
      const revisaoAntesDaConsulta = revisoesPareamento.get(nomeInstancia);
      if (resultado.canalWhatsapp !== 'whatsapp_web' && resultado.detalhe?.includes('APP_PUBLIC_ORIGIN HTTPS')) {
        return res.status(503).json({ ok: false, detalhe: resultado.detalhe });
      }
      if (resultado.diagnostico) {
        console.warn('[WhatsApp] Conexão pendente:', {
          medicoId, modoConexao: modoConexao || 'codigo', diagnostico: resultado.diagnostico
        });
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ ...resultado, medicoId, revisaoAntesDaConsulta, revisaoCodigo: resultado.pairingCode
        ? revisaoPareamento(nomeInstancia, resultado.pairingCode) : undefined });
    } catch (err: any) {
      console.error('Erro ao iniciar conexão WhatsApp:', err);
      return res.status(500).json({ ok: false, detalhe: err?.message || 'Erro ao conectar WhatsApp' });
    }
  });

  // Consulta status de conexão do WhatsApp (Evolution API ou WhatsApp Web) em tempo real
  app.get('/api/onboarding/whatsapp/status', async (req: Request, res: Response) => {
    try {
      const medicoIdRaw = (req.query['medicoId'] as string)?.trim();
      if (!medicoIdRaw) {
        return res.status(400).json({ ok: false, detalhe: 'medicoId é obrigatório' });
      }
      const { medicoId } = medicoAutorizado(res);
      const resultado = await consultarStatusInstanciaWhatsapp(pool, {
        consultarCodigo: req.query['consultarCodigo'] === '1',
        medicoId,
        evolutionUrl: config.evolutionApiUrl,
        evolutionApiKey: config.evolutionGlobalApiKey,
        whatsappWeb: gerenciadorWhatsappWeb,
        aoConectar: aoConectarWhatsapp
      });

      const instanciaChave = resultado.canalWhatsapp === 'whatsapp_web'
        ? `wweb_${medicoId.replace(/-/g, '').slice(0, 12)}`
        : `medico_${medicoId.replace(/-/g, '').slice(0, 12)}`;
      const revisaoAntesDaConsulta = revisoesPareamento.get(instanciaChave);
      res.setHeader('Cache-Control', 'no-store');
      const revisaoCodigo = resultado.pairingCode
        ? revisaoPareamento(instanciaChave, resultado.pairingCode)
        : resultado.state === 'connecting' ? revisoesPareamento.get(instanciaChave) : undefined;
      return res.json({ ...resultado, medicoId, revisaoCodigo,
        revisaoAntesDaConsulta: resultado.pairingCode ? revisaoAntesDaConsulta : undefined });
    } catch (err: any) {
      return res.status(500).json({ ok: false, detalhe: err?.message || 'Erro ao consultar status do WhatsApp' });
    }
  });

  if (process.env['NODE_ENV'] !== 'test' && config.notoPilotoRestrito !== true) {
    gerenciadorWhatsappWeb.iniciarMonitoramento();
    void gerenciadorWhatsappWeb.restaurarSessoesConectadas().catch(() => undefined);
  }

  app.use(tratarErrosHttp);

  return app;
}

import { iniciarWorkerEmbutido } from './worker/iniciar-worker-embutido.js';

// Inicia servidor quando executado diretamente
if (process.env['NODE_ENV'] !== 'test') {
  // Banco real do piloto NUNCA pode ser aberto pelo servidor completo, que
  // mantém rotas mutáveis e o recuperador automático de cadastro profissional.
  if (process.env['NOTO_AGENT_PILOTO_DATABASE_URL']) {
    throw new Error('PILOTO_EXIGE_ENTRYPOINT_EXCLUSIVO_START_PILOTO_AGENTE');
  }
  const app = criarAppExpress();
  const servidor = app.listen(config.porta, config.host, () => {
    console.log(`[Notomed Whats] Servidor rodando em http://${config.host}:${config.porta}`);
  });
  servidor.on('error', (erro) => {
    console.error(`[Notomed Whats] Falha ao abrir ${config.host}:${config.porta}:`, erro.message);
    process.exit(1);
  });

  // Inicia worker da fila em segundo plano no mesmo container
  const worker = config.workerEmbutidoAtivo === false
    ? { parar: async () => {} }
    : iniciarWorkerEmbutido(pool, config);
  const workerAgente = app.locals.iniciarTrabalhos();
  console.log(config.workerEmbutidoAtivo === false
    ? '[Notomed Whats] Worker embutido desativado por configuração.'
    : '[Notomed Whats] Worker de fila NFS-e iniciado com sucesso.');

  registrarSinaisDeProcesso(process, criarEncerramentoGracioso({
    fecharServidor: async () => {
      // Limpeza do navegador não interrompe a drenagem das requisições do Noto.
      await Promise.allSettled([
        new Promise<void>((resolver) => {
          servidor.close(() => resolver());
          servidor.closeIdleConnections();
        }),
        app.locals.encerrarCofres(),
        app.locals.encerrarWhatsappWeb?.()
      ]);
    },
    pararWorker: async () => { await Promise.allSettled([worker.parar(), workerAgente.parar()]); },
    fecharPool: () => pool.end()
  }, { tempoLimiteMs: 8_000, sair: (codigo) => process.exit(codigo) }));
}
