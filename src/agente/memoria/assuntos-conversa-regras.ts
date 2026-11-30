/**
 * Regras puras do ciclo de vida de Assuntos e Tarefas da conversa:
 * distingue tarefas internas do agente de assuntos abertos com o usuário,
 * filtra deterministicamente o histórico/resumos de assuntos encerrados até
 * nova menção explícita e controla o único follow-up após hiato.
 */

export type CategoriaAssuntoConversa = 'assunto_usuario' | 'tarefa_interna';

export type EstadoAssuntoConversa =
  | 'em_tratamento_agente'
  | 'aguardando_usuario'
  | 'aguardando_externo'
  | 'adiado'
  | 'encerrado_resolvido'
  | 'encerrado_sem_resultado'
  | 'encerrado_pelo_usuario';

export interface AssuntoConversaRegistro {
  readonly id?: string;
  readonly contaId: string;
  readonly assuntoChave: string;
  readonly titulo: string;
  readonly categoria: CategoriaAssuntoConversa;
  readonly estado: EstadoAssuntoConversa;
  readonly resumoCurto: string;
  readonly followUpsEnviados: number;
  readonly ultimoFollowUpEm?: string | null;
  readonly ultimaMencaoEm: string;
  readonly encerradoEm?: string | null;
  readonly motivoEncerramento?: string | null;
  readonly atualizadoEm: string;
}

export const ATRASO_FOLLOWUP_ASSUNTO_MIN = 90;
export const MAX_FOLLOWUPS_ASSUNTO = 1;

const ESTADOS_ATIVOS = new Set<EstadoAssuntoConversa>([
  'em_tratamento_agente',
  'aguardando_usuario',
  'aguardando_externo',
  'adiado'
]);

const STOPWORDS_ASSUNTO = new Set([
  'para', 'como', 'nota', 'notas', 'fiscal', 'fiscais', 'consulta', 'paciente',
  'sobre', 'whatsapp', 'agenda', 'buscar', 'busca', 'baixar', 'emitir', 'verificar'
]);

export function normalizarTextoComparacaoAssunto(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizarChaveAssunto(titulo: string): string {
  return normalizarTextoComparacaoAssunto(titulo).slice(0, 80);
}

export function ehEstadoAssuntoAtivo(estado: EstadoAssuntoConversa): boolean {
  return ESTADOS_ATIVOS.has(estado);
}

export function ehEstadoAssuntoEncerrado(estado: EstadoAssuntoConversa): boolean {
  return !ESTADOS_ATIVOS.has(estado);
}

export function detectarEncerramentoExplicitoUsuario(texto: string): boolean {
  const norm = normalizarTextoComparacaoAssunto(texto);
  if (!norm) return false;
  return /^(?:pode encerrar|encerra(?:r)?(?: esse assunto| isso)?|encerramos|deixa pra la|nao precisa mais|pode deixar|esquece(?: isso)?|cancela(?: isso| esse assunto)?)\b/.test(norm)
    || /\b(?:pode encerrar esse assunto|vamos encerrar|encerra esse assunto|nao precisa continuar|pode esquecer isso)\b/.test(norm);
}

function extrairTokensAssunto(assunto: Pick<AssuntoConversaRegistro, 'assuntoChave' | 'titulo'>): string[] {
  const base = normalizarTextoComparacaoAssunto(`${assunto.titulo} ${assunto.assuntoChave}`);
  const tokens = base
    .split(' ')
    .filter(t => t.length >= 4 && !STOPWORDS_ASSUNTO.has(t));
  return [...new Set(tokens)];
}

export function mencionaAssuntoNoTexto(
  texto: string,
  assunto: Pick<AssuntoConversaRegistro, 'assuntoChave' | 'titulo'>
): boolean {
  const norm = normalizarTextoComparacaoAssunto(texto);
  if (!norm) return false;
  const tituloNorm = normalizarTextoComparacaoAssunto(assunto.titulo);
  if (tituloNorm.length >= 4 && norm.includes(tituloNorm)) return true;

  const tokens = extrairTokensAssunto(assunto);
  if (tokens.length === 0) return false;
  if (tokens.length === 1) return norm.includes(tokens[0]!);
  return tokens.filter(t => norm.includes(t)).length >= Math.min(2, tokens.length);
}

function assuntosEncerradosSilenciadosNoTurno(
  mensagemAtual: string,
  assuntosEncerrados: readonly AssuntoConversaRegistro[]
): AssuntoConversaRegistro[] {
  return assuntosEncerrados.filter(a =>
    ehEstadoAssuntoEncerrado(a.estado) && !mencionaAssuntoNoTexto(mensagemAtual, a)
  );
}

export function filtrarTurnosPorAssuntosEncerrados(entrada: {
  readonly turnos: readonly string[];
  readonly mensagemAtual: string;
  readonly assuntosEncerrados: readonly AssuntoConversaRegistro[];
}): string[] {
  const silenciados = assuntosEncerradosSilenciadosNoTurno(entrada.mensagemAtual, entrada.assuntosEncerrados);
  if (silenciados.length === 0) return [...entrada.turnos];
  return entrada.turnos.filter(turno => !silenciados.some(a => mencionaAssuntoNoTexto(turno, a)));
}

export function filtrarResumosPorAssuntosEncerrados<
  T extends { readonly periodo: string; readonly resumo: string; readonly fatosCombinados: readonly string[] }
>(entrada: {
  readonly resumos: readonly T[];
  readonly mensagemAtual: string;
  readonly assuntosEncerrados: readonly AssuntoConversaRegistro[];
}): Array<{ periodo: string; resumo: string; fatosCombinados: string[] }> {
  const silenciados = assuntosEncerradosSilenciadosNoTurno(entrada.mensagemAtual, entrada.assuntosEncerrados);
  if (silenciados.length === 0) {
    return entrada.resumos.map(r => ({ periodo: r.periodo, resumo: r.resumo, fatosCombinados: [...r.fatosCombinados] }));
  }

  return entrada.resumos
    .map(r => {
      const partesResumo = r.resumo
        .split(/\s*\|\s*/)
        .filter(parte => !silenciados.some(a => mencionaAssuntoNoTexto(parte, a)));
      const fatosFiltrados = r.fatosCombinados.filter(
        fato => !silenciados.some(a => mencionaAssuntoNoTexto(fato, a))
      );
      return {
        periodo: r.periodo,
        resumo: partesResumo.join(' | ').trim(),
        fatosCombinados: fatosFiltrados
      };
    })
    .filter(r => r.resumo.length > 0 || r.fatosCombinados.length > 0);
}

export function formatarAssuntosAbertosParaPrompt(
  assuntos: readonly AssuntoConversaRegistro[]
): string {
  const ativos = assuntos.filter(a => ehEstadoAssuntoAtivo(a.estado)).slice(0, 6);
  if (ativos.length === 0) return '';

  const linhas = ativos.map(a =>
    `- **${a.titulo}** [${a.categoria} | status: \`${a.estado}\`]: ${a.resumoCurto}`
  );
  return [
    '## Assuntos e pendências em aberto (apenas itens ainda NÃO encerrados)',
    'Assuntos encerrados ficam ocultos do contexto ativo até o usuário citá-los de novo. Para itens em `aguardando_usuario` ou `adiado`, confirme se o usuário quer continuar antes de retomar do zero.',
    ...linhas
  ].join('\n');
}

export function selecionarAssuntoParaFollowUp(entrada: {
  readonly assuntos: readonly AssuntoConversaRegistro[];
  readonly agoraMs?: number;
  readonly atrasoMinutos?: number;
}): AssuntoConversaRegistro | null {
  const agora = entrada.agoraMs ?? Date.now();
  const limiteMs = (entrada.atrasoMinutos ?? ATRASO_FOLLOWUP_ASSUNTO_MIN) * 60_000;

  const candidatos = entrada.assuntos
    .filter(a =>
      a.categoria === 'assunto_usuario'
      && (a.estado === 'aguardando_usuario' || a.estado === 'adiado')
      && a.followUpsEnviados < MAX_FOLLOWUPS_ASSUNTO
    )
    .filter(a => {
      const refMs = Date.parse(a.ultimaMencaoEm || a.atualizadoEm);
      return Number.isFinite(refMs) && agora - refMs >= limiteMs;
    })
    .sort((a, b) => a.atualizadoEm.localeCompare(b.atualizadoEm));

  return candidatos[0] ?? null;
}

export function selecionarAssuntoParaAgendarFollowUp(
  assuntos: readonly AssuntoConversaRegistro[]
): AssuntoConversaRegistro | null {
  return assuntos.find(a =>
    a.categoria === 'assunto_usuario'
    && (a.estado === 'aguardando_usuario' || a.estado === 'adiado')
    && a.followUpsEnviados < MAX_FOLLOWUPS_ASSUNTO
  ) ?? null;
}
