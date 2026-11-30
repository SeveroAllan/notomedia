/**
 * Seleção determinística das Capacidades TypeScript relevantes para o turno e
 * ferramenta mínima `carregar_capacidade` para mudança de assunto na mesma conversa,
 * reduzindo tokens de instruções irrelevantes sem criar roteador LLM extra.
 */

import { tool } from '@openai/agents';
import { z } from 'zod';
import type { EntradaAgente } from '../agente.js';
import type { CodigoFerramenta, FerramentaNoto } from '../diagnostico.js';
import { CATALOGO_CAPACIDADES_NOTO } from './catalogo-capacidades.js';
import { IDS_CAPACIDADE_NOTO, type IdCapacidadeNoto } from './tipos-capacidade.js';
import { instrumentar } from '../harness-eventos.js';

const REGEX_TEMA_COMERCIAL =
  /\b(?:pre[çc]o|valor\s+do\s+(?:plano|noto|servi[çc]o)|mensalidade|assinatura|contratar|contrata[çc][ãa]o|planos?|quanto\s+custa|outro\s+perfil|adicionar\s+mais\s+um\s+m[eé]dico\s+custa)\b/i;

const REGEX_TEMA_ONBOARDING =
  /\b(?:onboarding|agenda|tribemd|amplimed|hidoctor|iclinic|gestaods|feegow|doctoralia|papel|caderno|certificado|a1|\.pfx|\.p12|xml|cadastr\w*|vincular|prefer[êe]ncia\w*|configur\w*|conectar|conex[ãa]o|importar\s+pdf|depois\s+d[oa]\s+(?:consulta|comprovante|pagamento))\b/i;

const REGEX_TEMA_FISCAL =
  /\b(?:nota\w*|nfse|nfs-e|emit\w*|emiss[ãa]o|comprovante\w*|pix|pagamento\w*|pagou|cpf|tomador|consulta\w*|atendimento\w*|paciente\w*|prefeitura|pendente\w*|varredura|hist[óo]rico|conversas?|whatsapp|desconsider\w*|secret[áa]ria)\b/i;

const REGEX_TEMA_ROTINA =
  /\b(?:agendad\w*|lembr\w*|retorn\w*|acompanh\w*|depois\s+me\s+avisa|cobrar\s+depois|verifica\w*\s+depois)\b/i;

const REGEX_CONVERSA_SOCIAL_CURTA =
  /^(?:(?:oi+e*|ol[aá]+|opa+|bom\s+dia|boa\s+tarde|boa\s+noite|tudo\s+bem|tudo\s+certo|tudo\s+bom|e\s+a[ií]|como\s+vai|obrigad[oa]+|valeu|show|blz|beleza|ok+|certo|combinado|entendi|t[áa]\s+bem|perfeito|maravilha|desculp[ae](?:\s+(?:o\s+)?inc[ôo]mod\w*)?|com\s+licen[çc]a|perd[ãa]o)[,!?\s\n.]*)+$/i;

const REGEX_ESCLARECIMENTO_META =
  /^(?:por\s*qu[eê]|pq|mas\s+(?:por\s*qu[eê]|o\s+que)|o\s+que\s+(?:tem|t[aá]|tens)\s+(?:a\s+ver|haver)|como\s+assim|n[aã]o\s+entendi|hein\b)/i;

const REGEX_PEDIDO_OPERACIONAL_EXPLICITO =
  /\b(?:emite|emitir|manda\s+o\s+link|envia|confer[ei]|verifica\w*|olha\s+(?:a[ií]|no|na)|procur\w*|baixa\w*|puxa\w*|agenda\s+um|cancela)\b/i;

function estadoContaSugereOnboarding(entrada: EntradaAgente): boolean {
  if (entrada.profissionais.length === 0) return true;
  if (entrada.estadoConversa?.faseAgenda && entrada.estadoConversa.faseAgenda !== 'VINCULO_CONFIRMADO') {
    return true;
  }
  if (entrada.contextoOperacional?.agenda === 'nao_conectada') {
    return true;
  }
  const vivo = (entrada.memoriaNucleo?.estado_vivo_consultorio ?? '').toLowerCase();
  if (!vivo) return false;
  return vivo.includes('agenda ainda não conectada');
}

const selecionarCapacidadesTurnoImpl = instrumentar(
  'selecao-capacidades',
  function selecionarCapacidadesBase(entrada: EntradaAgente): IdCapacidadeNoto[] {
  if (entrada.semConta) return ['comercial'];

  const texto = entrada.texto.trim();
  const ehSocialCurta =
    Boolean(texto) &&
    !entrada.comprovanteRecebidoNoTurno &&
    !entrada.dossiePesquisaRecebido &&
    !entrada.acaoAgendadaRecebida &&
    (REGEX_CONVERSA_SOCIAL_CURTA.test(texto) ||
      (REGEX_ESCLARECIMENTO_META.test(texto) && !REGEX_PEDIDO_OPERACIONAL_EXPLICITO.test(texto)));
  const selecionadas = new Set<IdCapacidadeNoto>();

  if (REGEX_TEMA_COMERCIAL.test(texto)) selecionadas.add('comercial');
  if (ehSocialCurta && !selecionadas.size) return [];
  const focoFiscalOuDuvidaSemOnboarding =
    entrada.profissionais.length > 0 &&
    !REGEX_TEMA_ONBOARDING.test(texto) &&
    (REGEX_TEMA_FISCAL.test(texto) || /^[?\s!.,]+$/.test(texto));
  if (
    !ehSocialCurta &&
    (REGEX_TEMA_ONBOARDING.test(texto) || (!focoFiscalOuDuvidaSemOnboarding && !entrada.dossiePesquisaRecebido && !entrada.acaoAgendadaRecebida && estadoContaSugereOnboarding(entrada)))
  ) {
    selecionadas.add('onboarding');
  }
  if (
    Boolean(entrada.dossiePesquisaRecebido) ||
    Boolean(entrada.acaoAgendadaRecebida) ||
    Boolean(entrada.agendamentosAtivos?.length) ||
    REGEX_TEMA_ROTINA.test(texto)
  ) {
    selecionadas.add('rotina');
  }
  if (
    Boolean(entrada.comprovanteRecebidoNoTurno) ||
    Boolean(entrada.dossiePesquisaRecebido) ||
    Boolean(entrada.acaoAgendadaRecebida) ||
    REGEX_TEMA_FISCAL.test(texto) ||
    (!ehSocialCurta && selecionadas.size === 0)
  ) {
    selecionadas.add('fiscal');
  }

  if (
    !entrada.desabilitarRaciocinioOperacional &&
    (selecionadas.has('fiscal') || selecionadas.has('rotina') || (!ehSocialCurta && Boolean(entrada.casosOperacionais?.length)))
  ) {
    selecionadas.add('raciocinio_operacional');
  }

    return IDS_CAPACIDADE_NOTO.filter(id => selecionadas.has(id));
  },
  { resumirEntrada: e => ({ semConta: Boolean(e.semConta), textoChars: e.texto.length }), resumirSaida: ids => ({ ids }) }
);

export function selecionarCapacidadesTurno(entrada: EntradaAgente): IdCapacidadeNoto[] {
  return selecionarCapacidadesTurnoImpl(entrada);
}

export function criarFerramentaCarregarCapacidade(
  registrar: (nome: FerramentaNoto, codigo: CodigoFerramenta, inicio: number) => void
): ReturnType<typeof tool> {
  return tool({
    name: 'carregar_capacidade',
    description:
      'Carrega sob demanda as instruções completas de uma ou mais capacidades do Noto (`comercial`, `onboarding`, `fiscal`, `rotina`) quando o assunto da conversa mudar ou combinar domínios.',
    parameters: z.object({
      ids: z.array(z.enum(IDS_CAPACIDADE_NOTO)).min(1).max(5)
    }),
    async execute({ ids }) {
      const inicio = Date.now();
      const unicos = Array.from(new Set(ids));
      const capacidades = unicos.map(id => {
        const cap = CATALOGO_CAPACIDADES_NOTO[id];
        return { id: cap.id, instrucoes: cap.instrucoes };
      });
      registrar('carregar_capacidade', 'CAPACIDADE_CARREGADA', inicio);
      return { ok: true, capacidades };
    }
  });
}
