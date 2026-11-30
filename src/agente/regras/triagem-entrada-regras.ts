/**
 * Contratos, prompt e fallback determinístico da triagem de baixa latência no
 * WhatsApp: identifica emoção, emoji apropriado e se a mensagem exige uma
 * confirmação ultra-curta e espontânea antes do agente principal executar.
 */

import { z } from 'zod';
import { reacaoContextual, type ReacaoWhatsApp, type TipoMidiaMensagem } from '../baloes.js';
import {
  analisarEmocaoMensagem,
  type EmocaoMensagemUsuario,
  type TratamentoUsuario
} from './analisar-emocao-mensagem.js';

export const CATEGORIAS_TRIAGEM = ['saudacao_ou_curta', 'pedido_operacional', 'agradecimento'] as const;
export type CategoriaTriagemEntrada = (typeof CATEGORIAS_TRIAGEM)[number];

export const EMOJIS_TRIAGEM = ['👍', '❤️', '🔎', '👀', '✍️', '👂'] as const;

export const ResultadoTriagemEntradaSchema = z.object({
  categoria: z.enum(CATEGORIAS_TRIAGEM),
  emoji: z.enum(EMOJIS_TRIAGEM).nullable().default(null),
  confirmacaoCurta: z.string().trim().max(90).nullable().default(null)
});

export type ResultadoTriagemEntrada = {
  readonly categoria: CategoriaTriagemEntrada;
  readonly emoji: ReacaoWhatsApp | null;
  readonly confirmacaoCurta: string | null;
  readonly emocao: EmocaoMensagemUsuario;
  readonly tratamento: TratamentoUsuario;
};

export const INSTRUCOES_TRIAGEM_BAIXA_LATENCIA = `Classifique em JSON uma mensagem recebida no WhatsApp entre médico/secretária e o assistente fiscal Noto:
{
  "categoria": "saudacao_ou_curta" | "pedido_operacional" | "agradecimento",
  "emoji": "👍" | "❤️" | "🔎" | "👀" | "✍️" | "👂" | null,
  "confirmacaoCurta": string | null
}

Regras:
1. "saudacao_ou_curta": apenas oi, bom dia, boa noite, opa, ok, beleza, tudo bem, ou conversa rápida sem pedir ação. Aqui "confirmacaoCurta" DEVE ser null.
2. "agradecimento": obrigado, valeu, show, deu certo. Aqui "emoji" costuma ser "❤️" ou "👍" e "confirmacaoCurta" DEVE ser null.
3. "pedido_operacional": qualquer pedido de verificar/consultar/emitir/baixar/enviar nota, olhar WhatsApp/agenda, mandar comprovante, alterar preferência ou pergunta prática sobre paciente/pagamento.
4. Para "pedido_operacional", gere "confirmacaoCurta" natural, coloquial e curtíssima (3 a 8 palavras), respeitando "tratamento" (tu vs você) e a emoção. Inspire-se no estilo (sem copiar literalmente todo turno): "Deixa eu ver, só um segundo", "Tá bem, vou ver isso agora", "Tá, já te mando", "Só um instante, já tô olhando". Nunca faça pergunta, nunca explique passos nem cite sistema.
5. Só use "emoji" quando fizer sentido humano claro ("🔎" busca, "👀" olhar/arquivo/atenção, "✍️" ajuste/emissão, "👂" áudio, "❤️" gratidão, "👍" confirmação curta); em dúvida use null.`;

export function normalizarConfirmacaoTriagem(bruto: string | null | undefined, categoria: CategoriaTriagemEntrada): string | null {
  if (categoria !== 'pedido_operacional') return null;
  const limpo = (bruto ?? '').replace(/\s+/g, ' ').trim();
  if (!limpo || limpo.includes('?') || limpo.length > 90) return null;
  return limpo;
}

export function triarEntradaDeterministica(entrada: {
  readonly texto: string;
  readonly tipoMidia?: TipoMidiaMensagem;
  readonly contexto?: readonly string[];
  readonly reacoesSeletivas?: boolean;
}): ResultadoTriagemEntrada {
  const leitura = analisarEmocaoMensagem(entrada.texto, entrada.contexto);
  const emoji = reacaoContextual(entrada.texto, {
    tipoMidia: entrada.tipoMidia ?? 'texto',
    seletiva: Boolean(entrada.reacoesSeletivas),
    emocao: leitura.emocaoPrincipal
  });
  const norm = entrada.texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const ehAgradecimento = /^(?:muito\s+)?(?:obrigad[oa]+|valeu|show|perfeito|maravilha)[.!?\s]*$/i.test(norm);
  const categoria: CategoriaTriagemEntrada = ehAgradecimento
    ? 'agradecimento'
    : (leitura.requerRespostaImediata || (entrada.tipoMidia && entrada.tipoMidia !== 'texto'))
      ? 'pedido_operacional'
      : 'saudacao_ou_curta';

  return {
    categoria,
    emoji,
    confirmacaoCurta: null,
    emocao: leitura.emocaoPrincipal,
    tratamento: leitura.tratamento
  };
}
