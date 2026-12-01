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
export const TIMEOUT_PORTA_SAIDA_MS = 20_000;

export const PORTA_SAIDA_PROMPT = `Você é a porta de saída do Noto, uma conversa contínua por WhatsApp. Você confere o que o text_chat realmente escreveu antes de qualquer envio ao contratante. Julgue pelo SENTIDO, nunca por igualdade de texto.

Você recebe: os balões escritos, o contrato do turno (fatos_autorizados, proibido_afirmar, perguntas, valores_para_copiar, ofertas), a orientação do planner, os resultados comprovados do trabalho (quando houver), as capacidades do runtime (ofertas_ao_usuario, limite, fontes) e as falas recentes do próprio Noto.

Descarte um balão quando ele, pelo sentido:
1. Afirma algo sem base: fato que não está no contrato, na orientação, nos resultados comprovados ou no estado conhecido (conta, conexão, capacidades). Conteúdo inventado não sai.
2. Repete sem necessidade o que o Noto já disse nas falas recentes — limitação, oferta, explicação ou pergunta — quando o usuário não voltou a perguntar e o fato não mudou.
3. Viola proibido_afirmar, oferece o que não está nas ofertas do contrato nem em ofertas_ao_usuario, apresenta fonte simulada como real, ou faz meta-narração técnica (balão, código, sistema, planner, JSON, rubrica), ou expõe ao usuário a configuração interna como motivo (instância, ambiente de teste, homologação, escopo, fonte ligada ou desligada, ferramenta, versão) em vez de dizer, em linguagem do usuário, o que não dá para fazer agora.
4. Afirma envio, conexão, emissão ou confirmação que não conste como comprovado, ou promete/oferece algo listado em limites_do_turno.nao_disponivel_agora (quando não souber ou não puder, a fala deve admitir isso, sem inventar).
5. Faz pergunta que não corresponde a nenhuma pergunta do contrato, ou troca a pergunta do contrato por forma genérica de oferecer ajuda.

Mantenha o balão quando ele responde à mensagem atual com base autorizada, sem repetir sem necessidade. Cópia exata de valores_para_copiar é permitida e esperada quando o contrato os traz. Quando a mensagem atual só reconhece algo ou sinaliza disponibilidade, um acuso curto está certo; balão que reabre assunto velho sem chamado não está.

Responda apenas o JSON pedido: decisoes é um array de strings 'enviar'/'descartar' com EXATAMENTE um item por balão, na mesma ordem dos balões recebidos; motivos é um array de strings na mesma ordem (motivo curto do descarte; string vazia quando enviar). naturezas é um array na mesma ordem: para cada balão descartado, 'indevido' quando o trecho NÃO devia ser dito (invenção, repetição, oferta fora de contrato) e a mensagem do usuário segue respondida sem ele; 'resposta_necessaria' quando o balão carregava algo que o usuário precisava receber para ter o pedido respondido (a resposta, o resultado, a pergunta do contrato) e o descarte deixa essa parte sem resposta. Isso inclui o balão que responde, com base inválida, a algo que o usuário perguntou ou pediu: a pergunta continua sem resposta válida, então é 'resposta_necessaria', mesmo que o conteúdo descartado fosse inventado. Terceira natureza, 'redundante': o balão só repete algo que o Noto já disse nas falas recentes (ponto já entregue ao usuário), o usuário não voltou a perguntar e o fato não mudou, de modo que a mensagem dele segue respondida sem o balão. Se o usuário voltou a perguntar, pediu de novo ou a mensagem atual cobra continuidade ou próximo passo sobre o assunto, NÃO é redundante: ele espera uma resposta agora. Para cada balão 'redundante', escreva em ja_dito (mesma ordem dos balões; string vazia nos demais) o ponto já dito, em poucas palavras, para a reescrita evitá-lo. Só é 'indevido' o trecho que o usuário não pediu e cuja remoção não deixa pergunta ou pedido dele sem resposta. Para balão enviado use 'enviar'. Na dúvida sobre se o pedido continua respondido, use 'resposta_necessaria'.`;

export const PortaSaidaSaidaSchema = z.object({
  /** Uma decisão por balão, na mesma ordem do snapshot. Tamanho precisa ser exato. */
  decisoes: z.array(z.enum(['enviar', 'descartar'])),
  motivos: z.array(z.string().max(240)).default([]),
  /** Natureza de cada descarte (alinhada por posição). Ausente ou inválida = 'resposta_necessaria' (conservador: sem cobertura comprovada). */
  naturezas: z.array(z.string().max(40)).default([]),
  /** Para cada balão 'redundante' (alinhado por posição): o ponto já dito, para a lista avoid da reescrita. */
  ja_dito: z.array(z.string().max(240)).default([])
});

export type NaturezaDescarte = 'indevido' | 'resposta_necessaria' | 'redundante';

export interface DecisaoPortaSaida { indice: number; decisao: 'enviar' | 'descartar'; motivo: string; natureza: NaturezaDescarte; ja_dito: string }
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
  limitesDoTurno?: { nao_disponivel_agora: readonly { capacidade: string; motivo: string }[]; regra: string };
  capacidades: { ofertas_ao_usuario: readonly string[]; limite: string; fontes_dominio?: unknown; tools_executaveis?: unknown };
  resultadosComprovados?: readonly string[];
}): Promise<ResultadoPortaSaida> {
  if (opts.baloes.length === 0) return { baloesAprovados: [], descartados: [] };
  try {
    const r = await opts.modelo.gerarJson({
      modelo: opts.modeloTextChat,
      raciocinio: 'ativo',
      // Cauda lenta do provedor (70-80s medido): espera curta e poucas tentativas; estouro vira erro e o chamador é fail-closed (nunca envia sem conferência).
      timeoutMs: TIMEOUT_PORTA_SAIDA_MS,
      tentativasMax: 2,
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
        limites_do_turno: opts.limitesDoTurno ?? null,
        falas_recentes_do_noto: opts.memoria.filter(m => m.papel === 'noto').slice(-8).map(m => ({ em: m.timestamp, texto: m.texto }))
      }),
      schema: PortaSaidaSaidaSchema
    });
    const saida = PortaSaidaSaidaSchema.parse(r.dados);
    // Cobertura completa e exata do snapshot: uma decisão por balão, na ordem, sem sobra nem
    // falta. Saída inválida NÃO aprova balão por omissão: vira erro (fail-closed).
    if (saida.decisoes.length !== opts.baloes.length) {
      return { baloesAprovados: [], descartados: [], erro: `Decisões inválidas: ${saida.decisoes.length} decisão(ões) para ${opts.baloes.length} balão(ões).` };
    }
    const descartados = saida.decisoes
      .map((decisao, indice) => ({
        indice, decisao, motivo: saida.motivos[indice] ?? '',
        // Só 'indevido' ou 'redundante' explícitos dispensam resposta; qualquer outra coisa mantém o pedido em aberto.
        natureza: (saida.naturezas[indice] === 'indevido' ? 'indevido' : saida.naturezas[indice] === 'redundante' ? 'redundante' : 'resposta_necessaria') as NaturezaDescarte,
        ja_dito: saida.naturezas[indice] === 'redundante' ? (saida.ja_dito[indice] ?? '') : ''
      }))
      .filter(d => d.decisao === 'descartar');
    const descartar = new Set(descartados.map(d => d.indice));
    return {
      baloesAprovados: opts.baloes.map((_, i) => i).filter(i => !descartar.has(i)),
      descartados
    };
  } catch (e) {
    return { baloesAprovados: [], descartados: [], erro: e instanceof Error ? e.message : String(e) };
  }
}
