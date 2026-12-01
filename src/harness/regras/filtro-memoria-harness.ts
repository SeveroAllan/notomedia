import { z } from 'zod';
import type { PortaModeloJson } from '../io/cliente-nvidia-ultra.js';
import type { MensagemMemoriaRecente } from '../io/checkpointer-harness.js';
import type { EntregaTextChat } from './harness-schemas.js';

/**
 * Filtro de repetição por memória curta. O julgamento é semântico (modelo compara sentido,
 * nunca igualdade de texto); a aplicação é determinística (remoção por índice). Falha do
 * filtro mantém o contrato original (fail-open) e é registrada para observabilidade.
 */
export const FILTRO_MEMORIA_PROMPT = `Você é o filtro de repetição de memória curta do Noto, uma conversa contínua por WhatsApp, não uma série de confirmações repetidas.

Você recebe os itens do contrato de fala deste turno (fatos e perguntas), as falas recentes do próprio Noto e a mensagem atual do usuário. Decida item a item, pelo SENTIDO, nunca por igualdade de texto:

- Omita o que o Noto já comunicou e que não mudou: limitação, oferta, explicação ou pergunta já feita, mesmo com palavras diferentes.
- Pergunta já feita e ainda sem resposta também se omite: pendência não é motivo para repetir. Só mantenha uma pergunta repetida se o usuário mostrou que não entendeu, pediu para repetir ou o contexto mudou.
- Mantenha o que é novo, o que mudou, ou o que o usuário voltou a perguntar na mensagem atual.
- Quando a mensagem atual só sinaliza disponibilidade ou reconhecimento ("tô livre", "tá", "pode falar"), a resposta certa é um acuso curto: omita pergunta pendente sem substituí-la por outra pergunta ou oferta.

Responda apenas o JSON pedido, uma decisão por item.`;

const DecisaoItemSchema = z.object({
  indice: z.number().int(),
  tipo: z.enum(['fato', 'pergunta']),
  decisao: z.enum(['manter', 'omitir']),
  motivo: z.string().max(240)
});
export const FiltroMemoriaSaidaSchema = z.object({ decisoes: z.array(DecisaoItemSchema).default([]) });

export interface ItemOmitidoMemoria { indice: number; tipo: 'fato' | 'pergunta'; motivo: string }
export interface ResultadoFiltroMemoria { entrega: EntregaTextChat; omitidos: ItemOmitidoMemoria[]; erro?: string }

export async function filtrarContratoContraMemoria(opts: {
  modelo: PortaModeloJson;
  modeloTextChat: string;
  entrega: EntregaTextChat;
  memoria: readonly MensagemMemoriaRecente[];
  mensagemUsuario: string;
}): Promise<ResultadoFiltroMemoria> {
  const falasNoto = opts.memoria.filter(m => m.papel === 'noto').slice(-8);
  const itens = [
    ...opts.entrega.fatos_autorizados.map((texto, indice) => ({ indice, tipo: 'fato' as const, texto })),
    ...opts.entrega.perguntas.map((texto, indice) => ({ indice, tipo: 'pergunta' as const, texto }))
  ];
  if (itens.length === 0 || falasNoto.length === 0) return { entrega: opts.entrega, omitidos: [] };
  try {
    const r = await opts.modelo.gerarJson({
      modelo: opts.modeloTextChat,
      raciocinio: 'ativo',
      systemPrompt: FILTRO_MEMORIA_PROMPT,
      userPrompt: JSON.stringify({
        mensagem_atual_do_usuario: opts.mensagemUsuario,
        falas_recentes_do_noto: falasNoto.map(m => ({ em: m.timestamp, texto: m.texto })),
        itens_do_contrato: itens
      }),
      schema: FiltroMemoriaSaidaSchema
    });
    const decisoes = FiltroMemoriaSaidaSchema.parse(r.dados).decisoes;
    const omitirFatos = new Set(decisoes.filter(d => d.decisao === 'omitir' && d.tipo === 'fato').map(d => d.indice));
    const omitirPerguntas = new Set(decisoes.filter(d => d.decisao === 'omitir' && d.tipo === 'pergunta').map(d => d.indice));
    const omitidos: ItemOmitidoMemoria[] = decisoes.filter(d => d.decisao === 'omitir').map(d => ({ indice: d.indice, tipo: d.tipo, motivo: d.motivo }));
    if (omitidos.length === 0) return { entrega: opts.entrega, omitidos };
    return {
      entrega: {
        ...opts.entrega,
        fatos_autorizados: opts.entrega.fatos_autorizados.filter((_, i) => !omitirFatos.has(i)),
        perguntas: opts.entrega.perguntas.filter((_, i) => !omitirPerguntas.has(i))
      },
      omitidos
    };
  } catch (e) {
    return { entrega: opts.entrega, omitidos: [], erro: e instanceof Error ? e.message : String(e) };
  }
}
