/**
 * Caso de uso: Cadastro direto via conversa do WhatsApp (alternativa ao login
 * web/OTP). Quando um usuário envia mensagem diretamente ao Noto sem conta ou
 * sem WhatsApp conectado, cria a conta no Auth e envia o código de pareamento
 * na própria conversa. Depende apenas de portas pequenas para ser testável em
 * memória sem banco nem Evolution API real.
 */

import type { AuthAdminService } from '../../auth/auth-admin-service.js';
import {
  classificarRespostaAgendaInicial,
  formatarBaloesCodigoWhatsappWeb,
  formatarBaloesFalhaWhatsappWeb,
  formatarBaloesPerguntaAgendaInicial
} from '../regras/classificar-agenda-inicial.js';
import {
  COOLDOWN_CODIGO_CONEXAO_MS,
  decidirAcaoCadastroDiretoWhatsapp,
  formatarBaloesCodigoConexaoWhatsapp,
  formatarBaloesCooldownCodigoConexao,
  formatarBaloesFalhaCodigoConexao,
  normalizarTelefoneCadastroWhatsapp
} from '../regras/cadastro-direto-whatsapp-regras.js';

export interface EstadoContaCadastroDireto {
  readonly contaId: string;
  readonly usuarioId: string;
  readonly medicoId: string | null;
  readonly whatsappConectado: boolean;
  readonly agendaInicialInformada?: boolean;
  readonly usaAgendaFisica?: boolean;
  readonly nomeAgendaInformada?: string | null;
}

export interface RepositorioCadastroDiretoWhatsapp {
  buscarEstadoContaPorTelefone(telefone: string): Promise<EstadoContaCadastroDireto | null>;
  garantirMedicoPrincipal(contaId: string, usuarioId: string, telefone: string): Promise<string>;
  salvarEscolhaAgendaInicial?(entrada: {
    contaId: string;
    usaAgendaFisica: boolean;
    nomeAgenda?: string | null;
  }): Promise<void>;
}

export interface GeradorCodigoConexaoWhatsapp {
  gerarCodigo(params: { medicoId: string; telefone: string }): Promise<{
    ok: boolean;
    jaConectado?: boolean;
    pairingCode?: string | null;
    nomeInstancia?: string;
  }>;
}

export interface CadastroDiretoWhatsappDeps {
  readonly repositorio: RepositorioCadastroDiretoWhatsapp;
  readonly authAdminService: Pick<AuthAdminService, 'cadastrarNovoMedico'>;
  readonly geradorCodigo: GeradorCodigoConexaoWhatsapp;
  readonly geradorCodigoWhatsappWeb?: GeradorCodigoConexaoWhatsapp;
  readonly exigirAgendaAntesConexao?: boolean;
  readonly painelUrl?: string | null;
  readonly cooldownMs?: number;
  readonly agora?: () => number;
  readonly aoCriarConta?: (evento: { telefone: string; contaId: string; medicoId: string }) => void;
}

export interface EntradaCadastroDiretoWhatsapp {
  readonly telefone: string;
  readonly textoMensagem: string;
  /** Acionado somente quando este fluxo assume a resposta (WhatsApp ainda não conectado). */
  readonly aoAssumirAtendimento?: () => void | Promise<void>;
}

export interface ResultadoCadastroDiretoWhatsapp {
  readonly tratado: boolean;
  readonly contaId: string | null;
  readonly medicoId?: string;
  readonly contaNova?: boolean;
  readonly pairingCode?: string;
  readonly baloes: string[];
  readonly resumoMemoria?: string;
}

export function criarServicoCadastroDiretoWhatsapp(deps: CadastroDiretoWhatsappDeps) {
  const ultimoEnvioPorTelefone = new Map<string, number>();
  const agora = deps.agora ?? (() => Date.now());
  const cooldownMs = deps.cooldownMs ?? COOLDOWN_CODIGO_CONEXAO_MS;

  return async function executarCadastroDiretoWhatsapp(
    entrada: EntradaCadastroDiretoWhatsapp
  ): Promise<ResultadoCadastroDiretoWhatsapp> {
    const telefoneNormalizado = normalizarTelefoneCadastroWhatsapp(entrada.telefone);
    if (!telefoneNormalizado) {
      return { tratado: false, contaId: null, baloes: [] };
    }

    let estado = await deps.repositorio.buscarEstadoContaPorTelefone(telefoneNormalizado);
    if (estado?.whatsappConectado) {
      return { tratado: false, contaId: estado.contaId, baloes: [] };
    }

    await entrada.aoAssumirAtendimento?.();

    let contaNova = false;
    if (!estado) {
      const novo = await deps.authAdminService.cadastrarNovoMedico({ telefone: telefoneNormalizado });
      contaNova = novo.ehNovoUsuario;
      estado = await deps.repositorio.buscarEstadoContaPorTelefone(telefoneNormalizado);
      if (!estado) {
        return {
          tratado: true,
          contaId: null,
          contaNova,
          baloes: formatarBaloesFalhaCodigoConexao({ contaNova: true, painelUrl: deps.painelUrl })
        };
      }
    }

    const medicoId = estado.medicoId ?? await deps.repositorio.garantirMedicoPrincipal(
      estado.contaId,
      estado.usuarioId,
      telefoneNormalizado
    );

    if (contaNova) {
      deps.aoCriarConta?.({ telefone: telefoneNormalizado, contaId: estado.contaId, medicoId });
    }

    const agenda = await resolverAgendaInicialOnboarding({
      deps,
      estado,
      medicoId,
      contaNova,
      textoMensagem: entrada.textoMensagem
    });
    if (!agenda.pronto) return agenda.resultado;

    const agoraMs = agora();
    const decisao = decidirAcaoCadastroDiretoWhatsapp({
      contaRecemCriada: contaNova,
      whatsappConectado: estado.whatsappConectado,
      textoMensagem: entrada.textoMensagem,
      ultimoEnvioEmMs: ultimoEnvioPorTelefone.get(telefoneNormalizado) ?? null,
      agoraMs,
      cooldownMs
    });

    if (decisao === 'seguir_agente') {
      return { tratado: false, contaId: estado.contaId, medicoId, baloes: [] };
    }
    if (decisao === 'em_cooldown') {
      return { tratado: true, contaId: estado.contaId, medicoId, baloes: formatarBaloesCooldownCodigoConexao() };
    }

    return solicitarPareamentoCadastro({
      deps,
      estado,
      medicoId,
      telefoneNormalizado,
      contaNova,
      usaAgendaFisica: agenda.usaAgendaFisica,
      registrarEnvio: () => ultimoEnvioPorTelefone.set(telefoneNormalizado, agoraMs)
    });
  };
}

async function resolverAgendaInicialOnboarding(entrada: {
  deps: CadastroDiretoWhatsappDeps;
  estado: EstadoContaCadastroDireto;
  medicoId: string;
  contaNova: boolean;
  textoMensagem: string;
}): Promise<
  | { readonly pronto: true; readonly usaAgendaFisica: boolean }
  | { readonly pronto: false; readonly resultado: ResultadoCadastroDiretoWhatsapp }
> {
  const { deps, estado, medicoId, contaNova, textoMensagem } = entrada;
  if (!deps.exigirAgendaAntesConexao || estado.agendaInicialInformada) {
    return { pronto: true, usaAgendaFisica: Boolean(estado.usaAgendaFisica) };
  }

  const decisaoAgenda = classificarRespostaAgendaInicial(textoMensagem);
  if (!decisaoAgenda.definida) {
    return {
      pronto: false,
      resultado: {
        tratado: true,
        contaId: estado.contaId,
        medicoId,
        contaNova,
        baloes: formatarBaloesPerguntaAgendaInicial(contaNova),
        resumoMemoria: contaNova
          ? 'Criei a conta e perguntei qual agenda o consultório usa antes de conectar o WhatsApp.'
          : 'Perguntei qual agenda o consultório usa antes de gerar o código de conexão.'
      }
    };
  }

  await deps.repositorio.salvarEscolhaAgendaInicial?.({
    contaId: estado.contaId,
    usaAgendaFisica: decisaoAgenda.usaAgendaFisica,
    nomeAgenda: decisaoAgenda.nomeAgenda
  });
  return { pronto: true, usaAgendaFisica: decisaoAgenda.usaAgendaFisica };
}

async function solicitarPareamentoCadastro(entrada: {
  deps: CadastroDiretoWhatsappDeps;
  estado: EstadoContaCadastroDireto;
  medicoId: string;
  telefoneNormalizado: string;
  contaNova: boolean;
  usaAgendaFisica: boolean;
  registrarEnvio: () => void;
}): Promise<ResultadoCadastroDiretoWhatsapp> {
  const { deps, estado, medicoId, telefoneNormalizado, contaNova, usaAgendaFisica } = entrada;
  const viaWhatsappWeb = Boolean(usaAgendaFisica && deps.geradorCodigoWhatsappWeb);
  const gerador = viaWhatsappWeb ? deps.geradorCodigoWhatsappWeb! : deps.geradorCodigo;
  const conexao = await gerador.gerarCodigo({ medicoId, telefone: telefoneNormalizado });

  if (conexao.jaConectado) {
    return { tratado: false, contaId: estado.contaId, medicoId, baloes: [] };
  }

  if (conexao.ok && conexao.pairingCode) {
    entrada.registrarEnvio();
    const baloes = viaWhatsappWeb
      ? formatarBaloesCodigoWhatsappWeb({ pairingCode: conexao.pairingCode, painelUrl: deps.painelUrl })
      : formatarBaloesCodigoConexaoWhatsapp({ pairingCode: conexao.pairingCode, contaNova });
    if (viaWhatsappWeb && contaNova) baloes.unshift('Criei sua conta no Noto.');
    return {
      tratado: true,
      contaId: estado.contaId,
      medicoId,
      contaNova,
      pairingCode: conexao.pairingCode,
      baloes,
      resumoMemoria: viaWhatsappWeb
        ? 'Enviado código de 8 dígitos para conectar no WhatsApp Web (consultório sem agenda digital).'
        : contaNova
          ? 'Criei a conta pelo WhatsApp e enviei o código de conexão.'
          : 'Reenviei o código de conexão do WhatsApp.'
    };
  }

  return {
    tratado: true,
    contaId: estado.contaId,
    medicoId,
    contaNova,
    baloes: viaWhatsappWeb
      ? formatarBaloesFalhaWhatsappWeb(deps.painelUrl)
      : formatarBaloesFalhaCodigoConexao({ contaNova, painelUrl: deps.painelUrl })
  };
}
