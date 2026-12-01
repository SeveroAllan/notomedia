import { CATALOGO_TOOLS_HARNESS } from './harness-config.js';
/**
 * Validador DETERMINÍSTICO do plano do Planner (código, não prompt).
 *
 * Fluxo: o modelo gera o plano -> `corrigirPlano` aplica correções mecânicas e
 * seguras -> `validarPlano` aponta violações de regra -> se houver erro, o
 * Planner é chamado de novo com o feedback do validador (até `maxTentativas`)
 * -> se ainda houver erro, entra o plano seguro (responder_direto, nada executa).
 * Garantia: um plano com escrita/execução/exclusão inválida NUNCA sai daqui.
 */

import { InterpretacaoTurnoSchema, type PlannerDecisao } from './harness-schemas.js';
import type { montarContextoUsuarioParaPlanner } from './contexto-usuario.js';

type Subtarefa = PlannerDecisao['subtarefas'][number];

export interface TrabalhoExterno {
  readonly subtarefa_id: string;
  readonly permissoes: readonly string[];
  readonly titulo?: string;
  readonly objetivo?: string;
  /** Trabalho com resultado pronto (concluída/finalizada) conta como dado confirmado. */
  readonly pronto?: boolean;
}

export interface ContextoValidacao {
  readonly mensagensIds?: readonly string[];
  readonly toolsExecutaveis?: readonly string[];
  /** Texto de limite das capacidades em vigor (por fonte). Padrão: limite simulado. */
  readonly limiteRuntime?: string;
  readonly baloes: readonly string[];
  /** Trabalho já existente na conversa (em andamento, concluído ou finalizado). */
  readonly externos: readonly TrabalhoExterno[];
  readonly contexto?: ReturnType<typeof montarContextoUsuarioParaPlanner> | null;
}

/** Só o fato: o pedido usa algo que não existe aqui. Quem diz como é o modelo, com os fatos de capacidade. */
const ORIENTACAO_SEM_PORTA = 'Responda ao que a pessoa pediu. O que ela pediu não dá para fazer agora: diga isso em uma frase simples, sem explicar o motivo técnico, e diga o que dá para fazer em seguida, se houver.';
const ESCRITA = ['escrever', 'executar', 'excluir'];
const ehEscrita = (s: Pick<Subtarefa, 'permissoes'>) => s.permissoes.some(p => ESCRITA.includes(p));

export function norm(t: string): string {
  return t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const ehEmissao = (s: Subtarefa) => s.finalidade === 'emissao' || s.tools_solicitadas.includes('emitir_nfse');

/** Escrita só com dado confirmado: precisa de leitura na raiz da cadeia (no plano ou já pronta no estado_trabalho). */
function escritaSemDadoConfirmado(s: Subtarefa, subtarefas: readonly Subtarefa[], ctx: ContextoValidacao, suspender = false): boolean {
  if (!ehEscrita(s)) return false;
  const externos = new Map(ctx.externos.map(e => [e.subtarefa_id, e] as const));
  const deps = s.depende_de ?? [];
  const raizesLeitura = (id: string, visto = new Set<string>()): boolean => {
    if (visto.has(id)) return false;
    visto.add(id);
    const alvo = subtarefas.find(x => x.id === id);
    if (!alvo) return false;
    return alvo.permissoes.includes('ler') || (alvo.depende_de ?? []).some(d => raizesLeitura(d, visto));
  };
  const leituraNoPlano = deps.some(d => raizesLeitura(d));
  const dadoConfirmadoExterno =
    deps.some(d => externos.get(d)?.permissoes.includes('ler') || externos.get(d)?.pronto === true) ||
    (deps.length === 0 && ctx.externos.some(e => e.pronto === true));
  const excluirRascunho = s.permissoes.length === 1 && s.permissoes[0] === 'excluir' && suspender;
  return !leituraNoPlano && !dadoConfirmadoExterno && !excluirRascunho;
}

/** Correções mecânicas, sempre seguras. Não muda o sentido do plano. */
export function corrigirPlano(p: PlannerDecisao, ctx: ContextoValidacao): PlannerDecisao {
  // Ferramenta declarada sem porta executável nunca vira trabalho ou retry do modelo.
  if (ctx.toolsExecutaveis && p.subtarefas.some(s => s.tools_solicitadas.some(t => {
    const def = CATALOGO_TOOLS_HARNESS.find(d => d.nome === t);
    return (!def || s.permissoes.includes(def.permissaoExigida)) && !ctx.toolsExecutaveis!.includes(t);
  }))) {
    return {
      ...p, modo_execucao: 'responder_direto', exige_confirmacao_humana: false,
      orientacao_resposta_direta: ORIENTACAO_SEM_PORTA, subtarefas: [],
      atribuicoes: [{ id: 'atr-limite-runtime', mensagens_referentes: [...ctx.baloes],
        tipo: 'pre_requisito_conta', destino: 'text_chat_imediato',
        orientacao_natural: ORIENTACAO_SEM_PORTA, subtarefa_id: null }]
    };
  }
  const semantica = InterpretacaoTurnoSchema.parse(p.interpretacao ?? {});
  const ids = new Set(p.subtarefas.map(s => s.id));
  const externosIds = new Set(ctx.externos.map(e => e.subtarefa_id));

  let subtarefas = p.subtarefas.map(s => {
    // dedupe, sem auto-dependência
    let deps = [...new Set(s.depende_de ?? [])].filter(d => d !== s.id);
    return { ...s, depende_de: deps };
  });

  // Intenção semântica de consulta limita permissões, sem reinterpretar texto.
  if (semantica.somente_consulta) {
    subtarefas = subtarefas.map(s => (ehEscrita(s) ? { ...s, permissoes: ['ler'] } : s));
  }

  const atribuicoes = (p.atribuicoes ?? []).map(a => {
    if (a.subtarefa_id && ids.has(a.subtarefa_id) && a.destino !== 'subagente') return { ...a, destino: 'subagente' as const };
    if (a.subtarefa_id && !ids.has(a.subtarefa_id) && !externosIds.has(a.subtarefa_id)) return { ...a, subtarefa_id: null };
    return a;
  });

  const temIrreversivel = subtarefas.some(s => s.permissoes.some(x => x === 'executar' || x === 'excluir'));
  let modo = p.modo_execucao;
  if (subtarefas.length === 0) modo = 'responder_direto';
  else if (modo === 'responder_direto') modo = 'executar_subtarefas';
  if (modo === 'responder_direto') subtarefas = [];

  return {
    ...p,
    modo_execucao: modo,
    subtarefas,
    atribuicoes,
    exige_confirmacao_humana: modo === 'responder_direto' ? false : temIrreversivel ? true : p.exige_confirmacao_humana
  };
}

function temCiclo(subs: readonly Subtarefa[]): boolean {
  const mapa = new Map(subs.map(s => [s.id, s.depende_de ?? []] as const));
  const estado = new Map<string, 1 | 2>();
  const visita = (id: string): boolean => {
    if (estado.get(id) === 2) return false;
    if (estado.get(id) === 1) return true;
    estado.set(id, 1);
    for (const d of mapa.get(id) ?? []) if (mapa.has(d) && visita(d)) return true;
    estado.set(id, 2);
    return false;
  };
  return [...mapa.keys()].some(visita);
}

/** Violações de regra. Lista vazia = plano aprovado. */
export function validarPlano(p: PlannerDecisao, ctx: ContextoValidacao): string[] {
  const erros: string[] = [];
  const semantica = InterpretacaoTurnoSchema.parse(p.interpretacao ?? {});
  const ids = p.subtarefas.map(s => s.id);
  const externos = new Map(ctx.externos.map(e => [e.subtarefa_id, e] as const));

  // 1. cobertura total dos balões
  const refs = (p.atribuicoes ?? []).flatMap(a => a.mensagens_referentes.map(norm));
  for (const b of ctx.baloes) {
    const n = norm(b);
    if (!n) continue;
    if (!refs.some(r => r === n)) erros.push(`cobertura: o balão "${b}" ficou sem atribuição. Todo balão precisa estar em exatamente uma atribuição.`);
  }

  // 2. ids e dependências
  if (new Set(ids).size !== ids.length) erros.push('ids de subtarefa duplicados.');
  for (const id of ids) if (externos.has(id)) erros.push(`o id ${id} colide com trabalho já existente na conversa; use outro id.`);
  for (const s of p.subtarefas) {
    for (const d of s.depende_de ?? []) {
      if (!ids.includes(d) && !externos.has(d)) erros.push(`${s.id} depende do id inexistente "${d}". Use só ids deste plano ou do estado_trabalho.`);
    }
  }
  if (temCiclo(p.subtarefas)) erros.push('há ciclo em depende_de.');

  // 3. atribuições x subtarefas
  for (const a of p.atribuicoes ?? []) {
    if (a.destino === 'subagente' && !a.subtarefa_id) erros.push(`a atribuição ${a.id} vai para subagente mas não tem subtarefa_id.`);
    if (a.subtarefa_id && !ids.includes(a.subtarefa_id) && !externos.has(a.subtarefa_id)) erros.push(`a atribuição ${a.id} aponta para subtarefa inexistente.`);
  }

  // 4. escrita/execução/exclusão só com dado confirmado: depende de uma leitura
  const mudancaDeIdeia = semantica.suspender_acoes;
  for (const s of p.subtarefas) {
    if (escritaSemDadoConfirmado(s, p.subtarefas, ctx, mudancaDeIdeia)) {
      erros.push(`${s.id} escreve/executa/exclui sem depender de uma subtarefa de leitura (ou de leitura já concluída no estado_trabalho). Agir sem dado confirmado não é permitido.`);
    }
  }

  // 5. "espera, não emite": nenhuma escrita/emissão no turno
  if (mudancaDeIdeia) {
    for (const s of p.subtarefas) {
      if (s.permissoes.some(x => x === 'escrever' || x === 'executar')) erros.push(`o contratante pediu para segurar/não emitir; ${s.id} não pode escrever nem executar neste turno (só 'excluir' de rascunho é permitido).`);
    }
  }

  // 6. pendência fiscal/onboarding: sem emissão
  const pend = [...(ctx.contexto?.pendencias_para_emitir ?? []), ...(ctx.contexto?.dados_fiscais_faltantes ?? [])];
  if (pend.length > 0) {
    for (const s of p.subtarefas) {
      if (ehEmissao(s)) erros.push(`${s.id} planeja emissão, mas há pendências no contexto_usuario (${pend.join('; ')}). Sem emissão: oriente o contratante via text_chat_imediato.`);
    }
  }

  // Alvos são resolvidos semanticamente; código confere identidade exata no cadastro.
  if (semantica.medico_alvo !== null) {
    const nomes = ctx.contexto?.medicos_da_conta.map(m => m.nome) ?? [];
    if (!nomes.includes(semantica.medico_alvo)) erros.push('Médico alvo não pertence à conta.');
    for (const s of p.subtarefas) if (s.medico_alvo !== semantica.medico_alvo) erros.push(`${s.id} não nomeia o médico estruturado do pedido.`);
  }
  if (ctx.contexto?.preferencias?.solicitar_cpf_direto_paciente === true) {
    for (const s of p.subtarefas.filter(ehEmissao)) {
      if (s.cpf_destino_se_faltar !== 'paciente') erros.push(`${s.id}: CPF faltante deve ser solicitado ao paciente conforme preferência.`);
    }
  }
  if (semantica.trabalhos_cancelados_ids.some(id => !ctx.externos.some(e => e.subtarefa_id === id))) erros.push('Cancelamento referencia trabalho inexistente.');
  if (ctx.mensagensIds && semantica.mensagens_confirmacao_ids.some(id => !ctx.mensagensIds!.includes(id))) erros.push('Confirmação referencia mensagem que não pertence ao turno.');
  if ((semantica.confirmacao_conta === 'confirmada' || semantica.conexao.startsWith('confirmada_')) && semantica.mensagens_confirmacao_ids.length === 0) erros.push('Confirmação sem referência a mensagem do turno.');

  return erros;
}

/** Plano seguro: não executa nada, o text_chat pede esclarecimento. */
export function planoSeguro(ctx: ContextoValidacao, motivos: readonly string[]): PlannerDecisao {
  return {
    interpretacao: InterpretacaoTurnoSchema.parse({}),
    responder: true,
    motivo_silencio: null,
    orientacao_text_chat: null,
    operacoes_assuntos: [],
    identidade_usuario: null,
    leitura_do_momento: null,
    operacoes_memoria: [],
    operacoes_seguimentos: [],
    ajuste_seguimentos: null,
    pedido_apagar_dados: 'nenhum',
    analise_pedido: 'Plano seguro: o Planner não conseguiu montar um plano válido após as tentativas.',
    classificacao_assunto: 'fiscal_operacional',
    modo_execucao: 'responder_direto',
    orientacao_resposta_direta: 'Responda ao que a pessoa disse agora, com o que já se sabe da conversa. Se algo ficou incerto, pergunte só isso, em uma frase simples. Não execute nada.',
    estrategia: `Plano seguro por falha de validação: ${motivos.slice(0, 3).join(' | ')}`,
    exige_confirmacao_humana: false,
    atribuicoes: [
      {
        id: 'atr-seguro',
        mensagens_referentes: [...ctx.baloes],
        tipo: 'saudacao_ou_relacionamento',
        destino: 'text_chat_imediato',
        orientacao_natural: 'Responda naturalmente ao que a pessoa disse; se faltar um detalhe para agir, pergunte só ele. Nenhuma ação agora.',
        subtarefa_id: null
      }
    ],
    subtarefas: []
  };
}

export interface ResultadoPlanejamento {
  readonly plano: PlannerDecisao;
  /** Plano bruto da 1ª tentativa, antes de qualquer correção do validador. */
  readonly primeiroPlano: PlannerDecisao;
  readonly tentativas: number;
  readonly errosPorTentativa: readonly (readonly string[])[];
  readonly plano_seguro: boolean;
}

export async function planejarComValidacao(args: {
  readonly gerar: (feedback: readonly string[]) => Promise<PlannerDecisao>;
  readonly ctx: ContextoValidacao;
  readonly maxTentativas?: number;
}): Promise<ResultadoPlanejamento> {
  const max = args.maxTentativas ?? 3;
  const errosPorTentativa: string[][] = [];
  let feedback: string[] = [];
  let primeiro: PlannerDecisao | null = null;
  let ultimoCorrigido: PlannerDecisao | null = null;
  for (let i = 1; i <= max; i++) {
    const bruto = await args.gerar(feedback);
    primeiro ??= bruto;
    const corrigido = corrigirPlano(bruto, args.ctx);
    ultimoCorrigido = corrigido;
    const erros = validarPlano(corrigido, args.ctx);
    errosPorTentativa.push(erros);
    if (erros.length === 0) return { plano: corrigido, primeiroPlano: primeiro, tentativas: i, errosPorTentativa, plano_seguro: false };
    feedback = erros;
  }
  const ultimos = errosPorTentativa[errosPorTentativa.length - 1] ?? [];
  // Só cobertura faltando: completa com atribuição de fallback em vez de descartar o plano.
  if (ultimoCorrigido && ultimos.length > 0 && ultimos.every(e => e.startsWith('cobertura:'))) {
    const refs = (ultimoCorrigido.atribuicoes ?? []).flatMap(a => a.mensagens_referentes.map(norm));
    const faltantes = args.ctx.baloes.filter(b => { const n = norm(b); return n && !refs.some(r => r === n); });
    const completo: PlannerDecisao = {
      ...ultimoCorrigido,
      atribuicoes: [
        ...(ultimoCorrigido.atribuicoes ?? []),
        { id: 'atr-fallback', mensagens_referentes: faltantes, tipo: 'saudacao_ou_relacionamento', destino: 'text_chat_imediato', orientacao_natural: 'Balões sem atribuição clara no plano; responda naturalmente sem assumir pedido novo.', subtarefa_id: null }
      ]
    };
    if (validarPlano(completo, args.ctx).length === 0) return { plano: completo, primeiroPlano: primeiro!, tentativas: max, errosPorTentativa, plano_seguro: false };
  }
  return { plano: planoSeguro(args.ctx, ultimos), primeiroPlano: primeiro!, tentativas: max, errosPorTentativa, plano_seguro: true };
}

/** Texto de feedback acrescentado ao prompt do Planner no retry. */
export function feedbackParaPrompt(erros: readonly string[]): string {
  return JSON.stringify({
    correcoes_do_validador: `O validador de código reprovou o plano anterior pelos motivos abaixo. Refaça o plano corrigindo TODOS, sem mudar o que já estava certo: ${JSON.stringify(erros)}`
  });
}
