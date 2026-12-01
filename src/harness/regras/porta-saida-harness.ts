import { z } from 'zod';
import type { PortaModeloJson } from '../io/cliente-nvidia-ultra.js';
import type { MensagemMemoriaRecente } from '../io/checkpointer-harness.js';
import type { EntregaTextChat } from './harness-schemas.js';

/**
 * Porta de saída: controle do que a LLM realmente escreveu, DEPOIS da geração e ANTES do envio.
 * O julgamento é semântico (modelo compara sentido, nunca regex nem igualdade de texto);
 * a passagem/bloqueio é estrutural (código remove por índice, limita reparo a uma tentativa,
 * e falha fechada: erro da porta não deixa fala passar).
 * O julgador recebe TODO o material que a fala tinha de respeitar (contrato, orientação,
 * resultados comprovados, capacidades, memória) — julgador sem esse material piora a saída.
 */
export const PORTA_SAIDA_PROMPT = `Você é a porta de saída do Noto, uma conversa contínua por WhatsApp. Você confere o que o text_chat realmente escreveu antes de qualquer envio ao contratante. Julgue pelo SENTIDO, nunca por igualdade de texto.

Você recebe: os balões escritos, o contrato do turno (fatos_autorizados, proibido_afirmar, perguntas, valores_para_copiar, ofertas), a orientação do planner, os resultados comprovados do trabalho (quando houver), as capacidades do runtime (ofertas_ao_usuario, limite, fontes) e as falas recentes do próprio Noto.

Descarte um balão quando ele, pelo sentido:
1. Afirma algo sem base: fato que não está no contrato, na orientação, nos resultados comprovados ou no estado conhecido (conta, conexão, capacidades). Conteúdo inventado não sai.
2. Repete sem necessidade o que o Noto já disse nas falas recentes — limitação, oferta, explicação ou pergunta — quando o usuário não voltou a perguntar e o fato não mudou.
3. Viola proibido_afirmar, oferece o que não está nas ofertas do contrato nem em ofertas_ao_usuario, apresenta fonte simulada como real, ou faz meta-narração técnica (balão, código, sistema, planner, JSON, rubrica).
4. Afirma envio, conexão, emissão ou confirmação que não conste como comprovado.
5. Faz pergunta que não corresponde a nenhuma pergunta do contrato, ou troca a pergunta do contrato por forma genérica de oferecer ajuda.

Mantenha o balão quando ele responde à mensagem atual com base autorizada, sem repetir sem necessidade. Cópia exata de valores_para_copiar é permitida e esperada quando o contrato os traz. Quando a mensagem atual só reconhece algo ou sinaliza disponibilidade, um acuso curto está certo; balão que reabre assunto velho sem chamado não está.

Responda apenas o JSON pedido, uma decisão por balão, na ordem recebida.`;

const DecisaoSaidaSchema = z.object({
  indice: z.number().int(),
  decisao: z.enum(['enviar', 'descartar']),
  motivo: z.string().max(240)
});
export const PortaSaidaSaidaSchema = z.object({ decisoes: z.array(DecisaoSaidaSchema).default([]) });

export interface DecisaoPortaSaida { indice: number; decisao: 'enviar' | 'descartar'; motivo: string }
export interface ResultadoPortaSaida {
  /** Índices dos balões aprovados, na ordem original. Aplicação é estrutural, por índice. */
  baloesAprovados: number[];
  descartados: DecisaoPortaSaida[];
  /** Erro da própria porta (provedor, parse). Tratamento é fail-closed no chamador. */
  erro?: string;
}

export async function verificarFalaDeSaida(opts: {
  modelo: PortaModeloJson;
  modeloTextChat: string;
  baloes: readonly string[];
  contrato: EntregaTextChat;
  orientacao: string | null;
  memoria: readonly MensagemMemoriaRecente[];
  mensagemUsuario: string;
  capacidades: { ofertas_ao_usuario: readonly string[]; limite: string; fontes_dominio?: unknown; tools_executaveis?: unknown };
  resultadosComprovados?: readonly string[];
}): Promise<ResultadoPortaSaida> {
  if (opts.baloes.length === 0) return { baloesAprovados: [], descartados: [] };
  try {
    const r = await opts.modelo.gerarJson({
      modelo: opts.modeloTextChat,
      raciocinio: 'ativo',
      systemPrompt: PORTA_SAIDA_PROMPT,
      userPrompt: JSON.stringify({
        mensagem_atual_do_usuario: opts.mensagemUsuario,
        baloes_escritos: opts.baloes.map((texto, indice) => ({ indice, texto })),
        contrato: {
          fatos_autorizados: opts.contrato.fatos_autorizados,
          proibido_afirmar: opts.contrato.proibido_afirmar,
          perguntas: opts.contrato.perguntas,
          valores_para_copiar: opts.contrato.valores_para_copiar,
          ofertas: opts.contrato.ofertas.map(o => o.acao)
        },
        orientacao_planner: opts.orientacao,
        resultados_comprovados: opts.resultadosComprovados ?? [],
        capacidades: { ofertas_ao_usuario: opts.capacidades.ofertas_ao_usuario, limite: opts.capacidades.limite },
        falas_recentes_do_noto: opts.memoria.filter(m => m.papel === 'noto').slice(-8).map(m => ({ em: m.timestamp, texto: m.texto }))
      }),
      schema: PortaSaidaSaidaSchema
    });
    const decisoes = PortaSaidaSaidaSchema.parse(r.dados).decisoes;
    // Cobertura completa e exata do snapshot: uma decisão por balão, sem duplicados e sem
    // índice fora da faixa. Saída inválida NÃO aprova balão por omissão: vira erro (fail-closed).
    const indices = decisoes.map(d => d.indice);
    const coberturaValida = decisoes.length === opts.baloes.length
      && new Set(indices).size === decisoes.length
      && indices.every(i => i >= 0 && i < opts.baloes.length);
    if (!coberturaValida) {
      return { baloesAprovados: [], descartados: [], erro: `Decisões inválidas: ${decisoes.length} decisão(ões) para ${opts.baloes.length} balão(ões), com duplicado ou índice fora do snapshot.` };
    }
    const descartar = new Set(decisoes.filter(d => d.decisao === 'descartar').map(d => d.indice));
    const descartados = decisoes.filter(d => d.decisao === 'descartar');
    return {
      baloesAprovados: opts.baloes.map((_, i) => i).filter(i => !descartar.has(i)),
      descartados
    };
  } catch (e) {
    return { baloesAprovados: [], descartados: [], erro: e instanceof Error ? e.message : String(e) };
  }
}
