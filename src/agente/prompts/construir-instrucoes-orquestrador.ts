/**
 * Compõe as instruções dinâmicas do Agente Principal (`Noto Assistente`) no SDK
 * `@openai/agents`: mantém prefixo cacheável (Constituição + Capacidades em
 * ordem estável por id) antes do contexto estruturado da conta no turno, sem
 * jamais misturar textos de evidências Nível E no system prompt.
 */

import type { EntradaAgente } from '../agente.js';
import {
  CATALOGO_CAPACIDADES_NOTO,
  formatarCatalogoCapacidadesRestantes
} from '../capacidades/catalogo-capacidades.js';
import { selecionarCapacidadesTurno } from '../capacidades/selecionar-capacidades.js';
import type { IdCapacidadeNoto } from '../capacidades/tipos-capacidade.js';
import type { LeituraEmocionalMensagem } from '../regras/analisar-emocao-mensagem.js';
import { CONSTITUICAO_NOTO, obterConstituicaoNoto } from './constituicao-noto.js';
import { instrumentar } from '../harness-eventos.js';

export interface ContextoOperacionalEstruturado {
  readonly agenda?: 'digital' | 'fisica' | 'whatsapp' | 'nao_conectada';
  readonly certificadoA1?: 'ok' | 'pendente';
  readonly preferenciasPendentes?: boolean;
}

function detectarContextoOperacional(entrada: EntradaAgente): {
  semAgendaDigital: boolean;
  certificadoA1Pendente: boolean;
  multiplosMedicos: boolean;
  possuiDossieNoTurno: boolean;
  possuiComprovanteNoTurno: boolean;
} {
  const est = entrada.contextoOperacional;
  const vivo = (entrada.memoriaNucleo?.estado_vivo_consultorio ?? '').toLowerCase();

  const semAgendaDigital = est?.agenda
    ? est.agenda === 'fisica' || est.agenda === 'whatsapp'
    : vivo.includes('agenda física') ||
      vivo.includes('agenda fisica') ||
      vivo.includes('sem agenda digital') ||
      vivo.includes('whatsapp web');

  const certificadoA1Pendente = est?.certificadoA1
    ? est.certificadoA1 === 'pendente'
    : /\bsem\s+(?:certificado|a1)\b|\bcertificado\s+a1\s+pendente\b/.test(vivo);

  return {
    semAgendaDigital,
    certificadoA1Pendente,
    multiplosMedicos: entrada.profissionais.length > 1,
    possuiDossieNoTurno: Boolean(entrada.dossiePesquisaRecebido),
    possuiComprovanteNoTurno: Boolean(entrada.comprovanteRecebidoNoTurno)
  };
}

function blocoArquiteturaOperacional(multiagente: boolean, ferramentaPesquisaAtiva: boolean): string {
  if (!multiagente) {
    return [
      '## Operação neste turno',
      '- Chame diretamente as ferramentas disponíveis no turno para verificar estado, pesquisar histórico, configurar conta ou preparar notas.'
    ].join('\n');
  }
  const dicaPesquisa = ferramentaPesquisaAtiva
    ? [
        '- Use `pesquisar_contexto_whatsapp` e `pesquisar_contexto_agenda` quando precisar consultar conversas do WhatsApp ou varredura ampla (`modo`, `pacienteAlvo`, `dataInicioIso`, `objetivo`).',
        '- Para pendências, pagamentos ou notas faltantes — e sempre que o usuário questionar ("tem certeza?", "confere de novo") — **nunca** responda com base em fala negativa anterior do histórico nem apenas em `consultar_emissoes_conta` vazio: chame `pesquisar_contexto_whatsapp(modo="varredura_geral", forcarNovaBusca=true)` antes.'
      ].join('\n')
    : '- O dossiê de pesquisa já chegou em `<evidencia fonte="dossie_pesquisa">`: use-o diretamente sem nova varredura neste turno.';
  return [
    '## Operação multiagente neste turno',
    dicaPesquisa,
    '- Execute decisões, emissões, agendamentos, prints e memória diretamente pelas suas ferramentas.'
  ].join('\n');
}

const construirInstrucoesOrquestradorSdkImpl = instrumentar(
  'construtor-instrucoes',
  function construirInstrucoesBase(
    entrada: EntradaAgente,
    opcoes?: {
      readonly multiagente?: boolean;
      readonly ferramentaPesquisaWhatsappAtiva?: boolean;
      readonly leituraEmocional?: LeituraEmocionalMensagem;
      readonly capacidadesForcadas?: readonly IdCapacidadeNoto[];
    }
  ): string {
    const ctx = detectarContextoOperacional(entrada);
    const multiagente = Boolean(opcoes?.multiagente);
    const ferramentaPesquisaAtiva = opcoes?.ferramentaPesquisaWhatsappAtiva ?? (multiagente && !ctx.possuiDossieNoTurno);
    const emocao = opcoes?.leituraEmocional ?? entrada.leituraEmocional;
    const capacidadesAtivas = opcoes?.capacidadesForcadas ?? selecionarCapacidadesTurno(entrada);
    const catalogoRestante = formatarCatalogoCapacidadesRestantes(capacidadesAtivas);

    // Prefix cache: parte estática + capacidades ordenadas por ID vêm antes das seções dinâmicas do turno.
    const secoes: string[] = [
      obterConstituicaoNoto() || CONSTITUICAO_NOTO,
    ...(capacidadesAtivas.length
      ? ['', '## Capacidades neste turno', ...capacidadesAtivas.map(id => CATALOGO_CAPACIDADES_NOTO[id].instrucoes)]
      : [])
  ];

  if (catalogoRestante) {
    secoes.push('', catalogoRestante);
  }

  if (capacidadesAtivas.length) {
    secoes.push('', blocoArquiteturaOperacional(multiagente, ferramentaPesquisaAtiva));
  } else {
    secoes.push(
      '',
      '## Operação neste turno',
      '- Responda naturalmente ao que o usuário trouxe. Só chame `carregar_capacidade` se ele pedir alguma ação fiscal, configuração ou verificação.'
    );
  }

  if (emocao) {
    const regraTratamento = emocao.tratamento === 'tu'
      ? '- Mantenha tratamento em 2ª pessoa (tu) de forma natural, sem forçar construções artificiais.'
      : '- Mantenha tratamento em 3ª pessoa (você/neutro) de forma natural, sem alternar para tu.';
    secoes.push(
      '',
      '## Diretrizes de fala deste turno',
      regraTratamento,
      `- Tom do momento (${emocao.emocaoPrincipal}): ${emocao.posturaRecomendada}`,
      `- Abertura esperada: ${emocao.intencaoAbertura}`,
      '- Quando o usuário perguntar se há pendências ("Tem pendência?", "Ficou pendência?"), ele pergunta de consultas, comprovantes ou notas para emitir — responda só sobre atendimentos e notas, sem listar preferências nem certificado da conta a menos que uma nota esteja travada por isso agora.',
      '- Se o usuário responder só com dúvida curta (ex.: "??", "?", "como assim?"), explique de forma simples e direta o que você quis dizer na última fala, sem despejar contagens nem puxar configurações não perguntadas.',
      '- Varie a abertura e a construção das frases; não use frases fixas como modelo obrigatório.'
    );
  }

  if (entrada.parciaisJaEnviadas?.length) {
    secoes.push(
      '',
      '## Mensagens já enviadas neste turno',
      `- Não repita estas falas já entregues agora: ${entrada.parciaisJaEnviadas.slice(-3).join(' | ')}`
    );
  }

  const incluirAgendaDigital = ctx.semAgendaDigital
    && (capacidadesAtivas.includes('fiscal') || capacidadesAtivas.includes('onboarding') || capacidadesAtivas.includes('rotina'));
  const incluirCertificadoPendente = ctx.certificadoA1Pendente
    && (capacidadesAtivas.includes('fiscal') || capacidadesAtivas.includes('onboarding'));

  if (ctx.multiplosMedicos || incluirAgendaDigital || incluirCertificadoPendente) {
    secoes.push('', '## Contexto estruturado desta conta');
    if (ctx.multiplosMedicos) {
      secoes.push(`- Conta com múltiplos profissionais (${entrada.profissionais.map(p => p.nome).join(', ')}): associe busca, A1 e emissão ao médico exato e confirme se houver ambiguidade.`);
    }
    if (incluirAgendaDigital) {
      secoes.push(
        ferramentaPesquisaAtiva
          ? '- Consultório opera sem agenda digital (WhatsApp / agenda física): use `pesquisar_contexto_whatsapp` para pagamentos, valor combinado e dados do paciente.'
          : '- Consultório opera sem agenda digital (WhatsApp / agenda física): avalie pagamentos, valor combinado e dados a partir das evidências do turno.'
      );
    }
    if (incluirCertificadoPendente) {
      secoes.push('- Profissional sem certificado salvo: só peça o certificado (via `enviar_link_certificado_profissional`) quando o usuário perguntar de configuração/certificado ou houver nota pronta para emitir agora.');
    }
  }

  if (ctx.possuiDossieNoTurno) {
    secoes.push(
      '',
      '## Protocolo com dossiê em `<evidencia fonte="dossie_pesquisa">`',
      '- Sintetize o significado prático em relação ao histórico, execute `preparar_emissao_nota` nos casos prontos e autorizados e cite `escopoLido` se `podeConcluirAusencia` for falso.',
      '- Escreva a síntese em **texto corrido humano de WhatsApp** (nunca use bullets `-`/`•`, listas numeradas `1.`/`2.`, "O que você quer fazer:", parênteses telegráficos ou jargões internos como "hipótese de consulta" ou "entrar na fila") e finalize com **no máximo 1 pergunta objetiva**.'
    );
  }

  if (entrada.acaoAgendadaRecebida) {
    const ehFollowUpAssunto = entrada.acaoAgendadaRecebida.motivo === 'followup_assunto_aberto';
    secoes.push(
      '',
      '## Despertar por ação agendada (`acaoAgendadaRecebida`)',
      ...(ehFollowUpAssunto
        ? [
            '- Confira se o assunto em `<evidencia fonte="assuntos_abertos">` ainda está em `aguardando_usuario` ou `adiado`. Se já estiver encerrado, responda exatamente `[[SILENCIO_SEM_NOVIDADE]]`.',
            '- Se continuar aberto com o usuário, retome de forma breve e educada perguntando uma única vez se prefere continuar ou se já podem encerrar esse assunto.'
          ]
        : [
            '- Confira a pendência pelas ferramentas primeiro e resolva o que já estiver pronto (cancelando o agendamento em seguida).',
            '- Nunca cite número de tentativa, falhas intermediárias ou histórico de erros anteriores se a tentativa atual der certo.',
            '- Em checagem silenciosa (`requerContato=false`) sem novidade nem bloqueio novo, responda exatamente `[[SILENCIO_SEM_NOVIDADE]]`.'
          ])
    );
  }

  if (ctx.possuiComprovanteNoTurno) {
    secoes.push(
      '',
      '## Comprovante recebido neste turno',
      '- Há evidência em `<evidencia fonte="comprovante_recebido">`: interprete junto ao contexto e avance até preparar a nota ou fazer 1 pergunta objetiva.'
    );
  }

    return secoes.join('\n');
  },
  {
    resumirEntrada: e => ({ semConta: Boolean(e.semConta), profissionais: e.profissionais.length }),
    resumirSaida: s => ({ chars: s.length })
  }
);

export function construirInstrucoesOrquestradorSdk(
  entrada: EntradaAgente,
  opcoes?: {
    readonly multiagente?: boolean;
    readonly ferramentaPesquisaWhatsappAtiva?: boolean;
    readonly leituraEmocional?: LeituraEmocionalMensagem;
    readonly capacidadesForcadas?: readonly IdCapacidadeNoto[];
  }
): string {
  return construirInstrucoesOrquestradorSdkImpl(entrada, opcoes);
}
