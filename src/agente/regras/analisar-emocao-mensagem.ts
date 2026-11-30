/**
 * Classificação determinística e ultrarrápida (< 1 ms) de emoção, urgência,
 * necessidade de abertura imediata e tratamento linguístico (`tu` vs `você`)
 * antes da chamada principal à LLM, garantindo postura proativa e tom único.
 */

import { instrumentar } from '../harness-eventos.js';

export type EmocaoMensagemUsuario =
  | 'urgente'
  | 'irritado_frustrado'
  | 'ansioso_preocupado'
  | 'autoritario_direto'
  | 'feliz_grato'
  | 'duvida_inseguro'
  | 'neutro_pratico';

export type TratamentoUsuario = 'tu' | 'voce' | 'neutro';

export interface LeituraEmocionalMensagem {
  readonly emocaoPrincipal: EmocaoMensagemUsuario;
  readonly intensidade: 'alta' | 'media' | 'baixa';
  readonly tratamento: TratamentoUsuario;
  readonly requerRespostaImediata: boolean;
  readonly posturaRecomendada: string;
  readonly intencaoAbertura: string;
}

const PADRAO_SAUDACAO_CURTA =
  /^(?:oi+e*|ol[aá]+|opa+|bom\s+dia|boa\s+tarde|boa\s+noite|tudo\s+bem\??|e\s+a[ií]\??|ok+|blz|beleza|certo|combinado|entendi|t[áa]\s+bem|obrigad[oa]+|valeu|show)[.!?\s]*$/i;

const PADRAO_SAUDACAO_ABERTURA_PURA =
  /^(?:oi+e*|ol[aá]+|opa+|bom\s+dia|boa\s+tarde|boa\s+noite|e\s+a[ií]\??)[.!?\s]*$/i;

export function ehSaudacaoPuraMensagem(texto: string): boolean {
  const limpo = texto.trim();
  return Boolean(limpo) && PADRAO_SAUDACAO_ABERTURA_PURA.test(limpo);
}

const PADRAO_PERGUNTA_CONCEITUAL_SEM_EXECUCAO =
  /\b(?:se\s+eu\s+(?:te\s+)?contrat\w*|o\s+que\s+(?:voc[eê]|tu|vc|o\s+noto)\s+faz\w*|como\s+(?:voc[eê]|tu|vc|o\s+noto)\s+(?:funciona|trabalha)|quanto\s+custa|qual\s+(?:o\s+pre[cç]o|o\s+valor\s+do\s+plano|a\s+al[ií]quota)|de\s+quando\s+[eé]\s+esse\s+comprovante|quem\s+[eé]\s+voc[eê]|voc[eê]\s+[eé]\s+(?:ia|rob[oô]|humano))\b/i;

const PADRAO_EXECUCAO_OPERACIONAL =
  /\b(?:verific\w*|confir\w*|confer\w*|chequ\w*|varr\w*|procur\w*|busc\w*|pesquis\w*|emite|emitir|emita|gera|gerar|reenvia|reenviar|puxa|puxar|importa|importar)\b|\b(?:veja|olha|olhe|ver|olhar)\s+(?:se\b|quem\b|o\s+que\b|as?\s+conversas?|o\s+whatsapp|a\s+agenda|as?\s+notas?|os?\s+comprovantes?)|\b(?:manda|mandar|envia|enviar)\s+(?:a\s+nota|as\s+notas|o\s+link|o\s+pdf)|\b(?:tem\s+algu[eé]m\s+sem\s+nota|falta\s+emitir|notas?\s+pendentes?|preciso\s+da\s+nota)\b/i;

function normalizarSemAcento(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

const REGEX_TRATAMENTO_TU =
  /\b(?:tu|teu|tua|teus|tuas|contigo|pra\s+ti|para\s+ti|tens|podes|consegues|queres|vais|estas|fizeste|mandaste|disseste)\b|\bte\s+(?:enviei|passei|falei|mandei|perguntei|disse|pedi|chamei)\b/g;
const REGEX_TRATAMENTO_VOCE = /\b(?:voce|voces|vc|vcs|senhor|senhora|seu|sua|seus|suas)\b/g;

export function detectarTratamentoLinguistico(
  textoAtual: string,
  contextoRecente?: readonly string[]
): TratamentoUsuario {
  const normAtual = normalizarSemAcento(textoAtual);
  const atualTu = (normAtual.match(REGEX_TRATAMENTO_TU) ?? []).length;
  const atualVoce = (normAtual.match(REGEX_TRATAMENTO_VOCE) ?? []).length;

  // Pronome explícito na mensagem atual prevalece imediatamente sobre histórico antigo.
  if (atualTu > atualVoce && atualTu > 0) return 'tu';
  if (atualVoce > atualTu && atualVoce > 0) return 'voce';

  const apenasMedicoHistorico = (contextoRecente ?? [])
    .filter(l => l.startsWith('Médico: ') || !l.startsWith('Noto: '))
    .slice(-6)
    .join(' ');
  const normHist = normalizarSemAcento(apenasMedicoHistorico);
  const histTu = (normHist.match(REGEX_TRATAMENTO_TU) ?? []).length;
  const histVoce = (normHist.match(REGEX_TRATAMENTO_VOCE) ?? []).length;

  if (histTu > histVoce && histTu > 0) return 'tu';
  if (histVoce > histTu && histVoce > 0) return 'voce';
  return 'neutro';
}

function classificarEmocao(norm: string, original: string): {
  emocaoPrincipal: EmocaoMensagemUsuario;
  intensidade: 'alta' | 'media' | 'baixa';
} {
  const temGritoOuCaps = (original.match(/[A-ZÀ-Ú]{4,}/g) ?? []).length >= 2 || /\?!+|!{2,}/.test(original);

  if (/\b(?:urgente|agora\s+mesmo|pra\s+ja|rapido|correndo|esperando\s+(?:aqui|na\s+recepcao)|paciente\s+esperando|preciso\s+(?:disso|da\s+nota)\s+(?:hoje|agora|ja)|demorando\s+muito)\b/.test(norm)) {
    return { emocaoPrincipal: 'urgente', intensidade: 'alta' };
  }
  if (/\b(?:irritad[oa]|absurdo|palhacada|que\s+saco|pessimo|horrivel|nao\s+funciona|travou\s+de\s+novo|de\s+novo\s+(?:isso|erro)|ja\s+(?:te\s+)?falei|to\s+perdendo\s+tempo|nao\s+era\s+isso|nada\s+a\s+ver|mentira)\b/.test(norm) || (temGritoOuCaps && /\b(?:erro|nao|porque|por\s+que|cade)\b/.test(norm))) {
    return { emocaoPrincipal: 'irritado_frustrado', intensidade: 'alta' };
  }
  if (/\b(?:preocupad[oa]|ansios[oa]|receio|medo|sera\s+que|multa|fisco|receita\s+federal|perdi|bloquead[oa]|nao\s+deu\s+problema|deu\s+certo\s+mesmo)\b/.test(norm)) {
    return { emocaoPrincipal: 'ansioso_preocupado', intensidade: 'media' };
  }
  if (/^(?:emite|emitir|manda|envia|resolve|faz|cancela|gera|corrige)\b/.test(norm) && norm.length < 90 && !/\b(?:por\s+favor|consegue|poderia|voce\s+pode|tu\s+consegue)\b/.test(norm)) {
    return { emocaoPrincipal: 'autoritario_direto', intensidade: 'media' };
  }
  if (/\b(?:obrigad[oa]|valeu|maravilha|excelente|show|perfeito|amei|muito\s+bom|ajudou\s+demais|que\s+bom|deu\s+super\s+certo)\b/.test(norm)) {
    return { emocaoPrincipal: 'feliz_grato', intensidade: 'media' };
  }
  if (original.includes('?') || /\b(?:nao\s+entendi|como\s+funciona|por\s+que|qual\s+(?:o|a)|o\s+que\s+eu\s+faco|duvida)\b/.test(norm)) {
    return { emocaoPrincipal: 'duvida_inseguro', intensidade: 'baixa' };
  }
  return { emocaoPrincipal: 'neutro_pratico', intensidade: 'baixa' };
}

function orientarPosturaPorEmocao(
  emocao: EmocaoMensagemUsuario,
  tratamento: TratamentoUsuario
): { posturaRecomendada: string; intencaoAbertura: string } {
  const usoTu = tratamento === 'tu';
  const estiloTratamento = usoTu
    ? 'use 2ª pessoa (tu) de forma natural, sem forçar construções artificiais'
    : 'mantenha 3ª pessoa (você/neutro) de forma natural, sem misturar tu';

  switch (emocao) {
    case 'urgente':
      return {
        posturaRecomendada: `Seja rápido e direto ao ponto, priorizando a ação imediata e o próximo passo sem rodeios (${estiloTratamento}).`,
        intencaoAbertura: 'mostre que já está agindo agora, sem usar frase fixa decorada'
      };
    case 'irritado_frustrado':
      return {
        posturaRecomendada: `Reconheça o incômodo de forma simples e honesta, sem desculpa pronta ou repetição, e foque no que resolve agora (${estiloTratamento}).`,
        intencaoAbertura: 'vá direto ao ponto de resolução sem soar defensivo ou robotizado'
      };
    case 'ansioso_preocupado':
      return {
        posturaRecomendada: `Tranquilize com fatos objetivos primeiro, deixando claro o que está intacto antes de falar de pendência (${estiloTratamento}).`,
        intencaoAbertura: 'passe segurança objetiva logo no início, variando a formulação'
      };
    case 'autoritario_direto':
      return {
        posturaRecomendada: `Responda de forma curta e objetiva ao comando, confirmando o efeito ou o único impeditivo sem conversa paralela (${estiloTratamento}).`,
        intencaoAbertura: 'confirme de forma seca e natural, sem rodeios'
      };
    case 'feliz_grato':
      return {
        posturaRecomendada: `Corresponda com leveza e naturalidade curta, mantendo o foco prático (${estiloTratamento}).`,
        intencaoAbertura: 'responda com naturalidade breve, sem exagero'
      };
    case 'duvida_inseguro':
      return {
        posturaRecomendada: `Explique com clareza usando os fatos verificados e linguagem simples do dia a dia, indicando a próxima decisão (${estiloTratamento}).`,
        intencaoAbertura: 'mostre que está verificando com calma e clareza, variando o jeito de dizer'
      };
    default:
      return {
        posturaRecomendada: `Mantenha conversa prática, acessível e natural no dia a dia do consultório, variando a construção das frases (${estiloTratamento}).`,
        intencaoAbertura: 'abra de forma natural ao contexto, sem repetir fórmula fixa'
      };
  }
}

export function adaptarTextoAoTratamento(texto: string, tratamento: TratamentoUsuario): string {
  if (tratamento !== 'tu') return texto;
  return texto
    .replace(/\bpra\s+voc[êe](?=$|[\s.,!?;:)])/gi, 'pra ti')
    .replace(/\bpara\s+voc[êe](?=$|[\s.,!?;:)])/gi, 'para ti')
    .replace(/\bcom\s+voc[êe](?=$|[\s.,!?;:)])/gi, 'contigo');
}

const analisarEmocaoMensagemImpl = instrumentar(
  'leitura-emocional-cortesia',
  function analisarEmocaoBase(
    texto: string,
    contextoRecente?: readonly string[]
  ): LeituraEmocionalMensagem {
    const original = texto.trim();
    const norm = normalizarSemAcento(original);
    const tratamento = detectarTratamentoLinguistico(original, contextoRecente);
    const { emocaoPrincipal, intensidade } = classificarEmocao(norm, original);
    const { posturaRecomendada, intencaoAbertura } = orientarPosturaPorEmocao(emocaoPrincipal, tratamento);

    const ehTrivial = !original || (PADRAO_SAUDACAO_CURTA.test(original) && emocaoPrincipal !== 'urgente' && emocaoPrincipal !== 'irritado_frustrado');
    const ehPerguntaConceitual = PADRAO_PERGUNTA_CONCEITUAL_SEM_EXECUCAO.test(original) || PADRAO_PERGUNTA_CONCEITUAL_SEM_EXECUCAO.test(norm);
    const temExecucaoOperacional = !ehPerguntaConceitual && PADRAO_EXECUCAO_OPERACIONAL.test(norm);
    const requerRespostaImediata = !ehTrivial && !ehPerguntaConceitual && (temExecucaoOperacional || emocaoPrincipal === 'urgente');

    return {
      emocaoPrincipal,
      intensidade,
      tratamento,
      requerRespostaImediata,
      posturaRecomendada,
      intencaoAbertura
    };
  },
  {
    resumirEntrada: t => ({ chars: t.length }),
    resumirSaida: r => ({ emocao: r.emocaoPrincipal, tratamento: r.tratamento })
  }
);

export function analisarEmocaoMensagem(
  texto: string,
  contextoRecente?: readonly string[]
): LeituraEmocionalMensagem {
  return analisarEmocaoMensagemImpl(texto, contextoRecente);
}
