import { CATALOGO_TOOLS_HARNESS } from './harness-config.js';
import { LIMITE_RUNTIME } from './capacidades-runtime.js';
/**
 * Validador DETERMINÍSTICO do plano do Planner (código, não prompt).
 *
 * Fluxo: o modelo gera o plano -> `corrigirPlano` aplica correções mecânicas e
 * seguras -> `validarPlano` aponta violações de regra -> se houver erro, o
 * Planner é chamado de novo com o feedback do validador (até `maxTentativas`)
 * -> se ainda houver erro, entra o plano seguro (responder_direto, nada executa).
 * Garantia: um plano com escrita/execução/exclusão inválida NUNCA sai daqui.
 */

import type { PlannerDecisao } from './harness-schemas.js';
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
  readonly toolsExecutaveis?: readonly string[];
  readonly baloes: readonly string[];
  /** Trabalho já existente na conversa (em andamento, concluído ou finalizado). */
  readonly externos: readonly TrabalhoExterno[];
  readonly contexto?: ReturnType<typeof montarContextoUsuarioParaPlanner> | null;
}

const ESCRITA = ['escrever', 'executar', 'excluir'];
const ehEscrita = (s: Pick<Subtarefa, 'permissoes'>) => s.permissoes.some(p => ESCRITA.includes(p));
const soLeitura = (s: Pick<Subtarefa, 'permissoes'>) => !ehEscrita(s);

export function norm(t: string): string {
  return t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const textoSub = (s: Subtarefa) => norm(`${s.titulo} ${s.objetivo} ${s.resultado_esperado} ${(s.tools_solicitadas ?? []).join(' ')}`);
const ehEmissao = (s: Subtarefa) =>
  s.permissoes.some(p => p === 'executar' || p === 'escrever') && /emit|nfs|nota fiscal|\bnf\b/.test(textoSub(s));

/** Tokens distintivos (nomes, números) para ligar duas subtarefas pelo mesmo assunto. */
function tokensDistintivos(t: string): Set<string> {
  const stop = new Set(['para', 'com', 'dos', 'das', 'nota', 'fiscal', 'paciente', 'conversa', 'whatsapp', 'status', 'atual', 'sistema', 'retornar', 'consultar', 'conferir', 'confirmar', 'pedido', 'dados', 'ler', 'abrir', 'historico', 'verificar', 'numero']);
  return new Set(norm(t).split(/[^a-z0-9]+/).filter(w => (w.length >= 4 || /^\d{2,}$/.test(w)) && !stop.has(w)));
}

function compartilhaAssunto(a: string, b: string): boolean {
  const ta = tokensDistintivos(a);
  const tb = tokensDistintivos(b);
  if (ta.size === 0 || tb.size === 0) return true; // sem evidência de assunto distinto: mantém a dependência
  for (const w of tb) if (ta.has(w)) return true;
  return false;
}

/** Escrita só com dado confirmado: precisa de leitura na raiz da cadeia (no plano ou já pronta no estado_trabalho). */
function escritaSemDadoConfirmado(s: Subtarefa, subtarefas: readonly Subtarefa[], ctx: ContextoValidacao): boolean {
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
  const excluirRascunho = s.permissoes.length === 1 && s.permissoes[0] === 'excluir' && RE_SEGURAR.test(ctx.baloes.join(' '));
  return !leituraNoPlano && !dadoConfirmadoExterno && !excluirRascunho;
}

const RE_VERBO_CONFERIR = /\b(confer\w*|ver|veja|verific\w*|checa\w*|olha\w*|consult\w*)\b/;
const RE_VERBO_ACAO = /\b(emit\w*|reemit\w*|gera\w*|fa[cz]\w*|mand\w*|envi\w*|cancel\w*|exclu\w*|apag\w*|corrig\w*|lanc\w*)\b/;
/** Pedido só de conferir: nenhum verbo de ação (emitir, enviar, cancelar...) em nenhum balão. */
const pedidoSoConferir = (ctx: ContextoValidacao): boolean => {
  const t = norm(ctx.baloes.join(' '));
  return RE_VERBO_CONFERIR.test(t) && !RE_VERBO_ACAO.test(t);
};

/** Correções mecânicas, sempre seguras. Não muda o sentido do plano. */
export function corrigirPlano(p: PlannerDecisao, ctx: ContextoValidacao): PlannerDecisao {
  // Ferramenta declarada sem porta executável nunca vira trabalho ou retry do modelo.
  if (ctx.toolsExecutaveis && p.subtarefas.some(s => s.tools_solicitadas.some(t => {
    const def = CATALOGO_TOOLS_HARNESS.find(d => d.nome === t);
    return (!def || s.permissoes.includes(def.permissaoExigida)) && !ctx.toolsExecutaveis!.includes(t);
  }))) {
    return {
      ...p, modo_execucao: 'responder_direto', exige_confirmacao_humana: false,
      orientacao_resposta_direta: LIMITE_RUNTIME, subtarefas: [],
      atribuicoes: [{ id: 'atr-limite-runtime', mensagens_referentes: [...ctx.baloes],
        tipo: 'pre_requisito_conta', destino: 'sintetizador_imediato',
        orientacao_natural: LIMITE_RUNTIME, subtarefa_id: null }]
    };
  }
  const ids = new Set(p.subtarefas.map(s => s.id));
  const externosIds = new Set(ctx.externos.map(e => e.subtarefa_id));
  const porId = new Map(p.subtarefas.map(s => [s.id, s] as const));

  let subtarefas = p.subtarefas.map(s => {
    // dedupe, sem auto-dependência
    let deps = [...new Set(s.depende_de ?? [])].filter(d => d !== s.id);
    // Leitura é livre: dependência de uma leitura só se justifica quando usa o resultado
    // de outra (mesmo assunto). Sem assunto em comum, roda em paralelo.
    if (soLeitura(s)) {
      deps = deps.filter(d => {
        const alvo = porId.get(d);
        const ext = ctx.externos.find(e => e.subtarefa_id === d);
        const textoAlvo = alvo ? `${alvo.titulo} ${alvo.objetivo}` : `${ext?.titulo ?? ''} ${ext?.objetivo ?? ''}`;
        if (!alvo && !ext) return true; // id inexistente: o validador reprova
        return compartilhaAssunto(`${s.titulo} ${s.objetivo}`, textoAlvo);
      });
    }
    return { ...s, depende_de: deps };
  });

  // "Conferir/ver/verificar" é só leitura: escrita sem leitura num pedido assim vira leitura (menos poder, nunca mais).
  if (pedidoSoConferir(ctx)) {
    subtarefas = subtarefas.map(s => (escritaSemDadoConfirmado(s, subtarefas, ctx) ? { ...s, permissoes: ['ler'] } : s));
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

const RE_SEGURAR = /(espera|aguarda|segura|calma|pera)[^.!?\n]{0,40}(n[aã]o\s+(emit|envi|mand)|ainda\s+n[aã]o)|n[aã]o\s+(emit[ae]|envi[ae]|mand[ae])\s+(ainda|agora|nada)|n[aã]o\s+(precisa|vai)\s+mais\s+emitir|cancela\s+(a\s+)?emiss/i;

const TITULOS = new Set(['dr', 'dra', 'doutor', 'doutora']);
function tokensMedico(nome: string): string[] {
  return norm(nome).split(/[^a-z]+/).filter(w => w.length >= 3 && !TITULOS.has(w));
}

/** Médico da conta citado nos balões (se exatamente um for o mais citado). */
function medicoAlvo(ctx: ContextoValidacao): { alvo: string[]; outros: string[] } | null {
  const medicos = ctx.contexto?.medicos_da_conta ?? [];
  if (medicos.length < 2) return null;
  const texto = ` ${norm(ctx.baloes.join(' '))} `;
  const tokens = medicos.map(m => tokensMedico(m.nome));
  const unicos = tokens.map((ts, i) => ts.filter(t => !tokens.some((o, j) => j !== i && o.includes(t))));
  const score = unicos.map(us => us.filter(t => new RegExp(`[^a-z]${t}[^a-z]`).test(texto)).length);
  const max = Math.max(...score);
  if (max === 0 || score.filter(s => s === max).length !== 1) return null;
  const i = score.indexOf(max);
  return { alvo: unicos[i]!, outros: unicos.filter((_, j) => j !== i).flat() };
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
  const ids = p.subtarefas.map(s => s.id);
  const externos = new Map(ctx.externos.map(e => [e.subtarefa_id, e] as const));

  // 1. cobertura total dos balões
  const refs = (p.atribuicoes ?? []).flatMap(a => a.mensagens_referentes.map(norm));
  for (const b of ctx.baloes) {
    const n = norm(b);
    if (!n) continue;
    if (!refs.some(r => r === n || r.includes(n) || n.includes(r))) erros.push(`cobertura: o balão "${b}" ficou sem atribuição. Todo balão precisa estar em exatamente uma atribuição.`);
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
  const mudancaDeIdeia = RE_SEGURAR.test(ctx.baloes.join(' '));
  for (const s of p.subtarefas) {
    if (escritaSemDadoConfirmado(s, p.subtarefas, ctx)) {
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
      if (ehEmissao(s)) erros.push(`${s.id} planeja emissão, mas há pendências no contexto_usuario (${pend.join('; ')}). Sem emissão: oriente o contratante via sintetizador_imediato.`);
    }
  }

  // 7. médico certo: pedido que cita um médico da conta -> TODA subtarefa o nomeia; ninguém cita o outro
  const med = medicoAlvo(ctx);
  if (med) {
    for (const s of p.subtarefas) {
      const t = ` ${textoSub(s)} `;
      const cita = (ts: string[]) => ts.some(x => new RegExp(`[^a-z]${x}[^a-z]`).test(t));
      if (cita(med.outros)) erros.push(`${s.id} cita outro médico da conta; o pedido é do médico "${med.alvo.join(' ')}".`);
      if (!cita(med.alvo)) erros.push(`${s.id} não nomeia o médico do pedido ("${med.alvo.join(' ')}"). Toda subtarefa deve citá-lo no objetivo (prestador/profissional).`);
    }
  }

  // 8. preferência de CPF: emissão sem CPF informado precisa tratar o pedido direto ao paciente
  if (ctx.contexto?.preferencias?.solicitar_cpf_direto_paciente === true) {
    const emissoes = p.subtarefas.filter(ehEmissao);
    const cpfNoPedido = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/.test(ctx.baloes.join(' '));
    const pedidoDeEmissao = emissoes.length > 0 || /\bemit|\bnota\b|\bnf\b/.test(norm(ctx.baloes.join(' ')));
    if (pedidoDeEmissao && p.modo_execucao !== 'responder_direto' && !cpfNoPedido) {
      const t = norm(p.subtarefas.map(s => `${s.objetivo} ${s.resultado_esperado}`).join(' ') + ' ' + (p.atribuicoes ?? []).map(a => a.orientacao_natural).join(' '));
      if (!(/cpf/.test(t) && /paciente|tomador/.test(t))) {
        erros.push('a preferência do médico é pedir o CPF faltante direto ao paciente (solicitar_cpf_direto_paciente=true). O plano de emissão deve dizer, no objetivo da subtarefa de leitura ou emissão, que se o CPF do paciente não constar, ele é pedido diretamente ao paciente (nunca presumido).');
      }
    }
  }

  return erros;
}

/** Plano seguro: não executa nada, o sintetizador pede esclarecimento. */
export function planoSeguro(ctx: ContextoValidacao, motivos: readonly string[]): PlannerDecisao {
  return {
    analise_pedido: 'Plano seguro: o Planner não conseguiu montar um plano válido após as tentativas.',
    classificacao_assunto: 'fiscal_operacional',
    modo_execucao: 'responder_direto',
    orientacao_resposta_direta: 'Diga com naturalidade que vai precisar confirmar um detalhe antes de agir e peça ao contratante que repita ou esclareça o pedido. Não execute nada.',
    estrategia: `Plano seguro por falha de validação: ${motivos.slice(0, 3).join(' | ')}`,
    exige_confirmacao_humana: false,
    atribuicoes: [
      {
        id: 'atr-seguro',
        mensagens_referentes: [...ctx.baloes],
        tipo: 'saudacao_ou_relacionamento',
        destino: 'sintetizador_imediato',
        orientacao_natural: 'Peça ao contratante que confirme ou repita o pedido com mais detalhe antes de qualquer ação.',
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
    const faltantes = args.ctx.baloes.filter(b => { const n = norm(b); return n && !refs.some(r => r === n || r.includes(n) || n.includes(r)); });
    const completo: PlannerDecisao = {
      ...ultimoCorrigido,
      atribuicoes: [
        ...(ultimoCorrigido.atribuicoes ?? []),
        { id: 'atr-fallback', mensagens_referentes: faltantes, tipo: 'saudacao_ou_relacionamento', destino: 'sintetizador_imediato', orientacao_natural: 'Balões sem atribuição clara no plano; responda naturalmente sem assumir pedido novo.', subtarefa_id: null }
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
