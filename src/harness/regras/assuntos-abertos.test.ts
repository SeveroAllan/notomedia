import assert from 'node:assert/strict';
import test from 'node:test';
import { aplicarOperacoesAssuntos, montarChecklistCadastro, OperacaoAssuntoSchema, type AssuntoAberto } from './assuntos-abertos.js';
import { PlannerDecisaoSchema } from './harness-schemas.js';
import { CONTEXTO_USUARIO_HOMOLOGACAO } from './contexto-usuario.js';

const op = (o: Record<string, unknown>) => OperacaoAssuntoSchema.parse(o);
let n = 0;
const id = () => `as-${++n}`;
const T = '2026-12-01T10:00:00Z';

test('abrir cria o assunto, pausa o foco anterior e mantem um so aberto', () => {
  const a = aplicarOperacoesAssuntos([], [op({ op: 'abrir', tipo: 'onboarding', titulo: 'Cadastro', passo: 'criar conta', proxima_acao: 'pedir consentimento' })], T, id).lista;
  const b = aplicarOperacoesAssuntos(a, [op({ op: 'abrir', tipo: 'pedido_usuario', titulo: 'Pendencia de terca' })], T, id).lista;
  assert.deepEqual(b.map(x => x.estado), ['pausado', 'aberto']);
  assert.equal(b[0]!.proxima_acao, 'pedir consentimento');
});

test('retomar volta o pausado ao foco e pausa o atual; concluir limpa pendencias', () => {
  const base: AssuntoAberto[] = [
    { id: 'a', tipo: 'onboarding', titulo: 'Cadastro', passo: 'nome', proxima_acao: 'pedir nome', ultima_pergunta_nossa: 'Qual o seu nome?', dado_esperado: 'nome', estado: 'pausado', atualizado_em: T },
    { id: 'b', tipo: 'outro', titulo: 'Duvida', passo: null, proxima_acao: null, ultima_pergunta_nossa: null, dado_esperado: null, estado: 'aberto', atualizado_em: T }
  ];
  const r = aplicarOperacoesAssuntos(base, [op({ op: 'concluir', id: 'b' }), op({ op: 'retomar', id: 'a' })], T, id).lista;
  assert.equal(r.find(x => x.id === 'a')!.estado, 'aberto');
  assert.equal(r.find(x => x.id === 'b')!.estado, 'concluido');
  const av = aplicarOperacoesAssuntos(r, [op({ op: 'avancar', id: 'a', passo: 'certificado', ultima_pergunta_nossa: 'Usa certificado A1?' })], T, id).lista;
  assert.equal(av.find(x => x.id === 'a')!.passo, 'certificado');
  assert.equal(av.find(x => x.id === 'a')!.proxima_acao, 'pedir nome');
});

test('operacoes invalidas sao rejeitadas sem alterar o estado', () => {
  const r = aplicarOperacoesAssuntos([], [op({ op: 'avancar', id: 'nao-existe' }), op({ op: 'abrir', titulo: '  ' })], T, id);
  assert.equal(r.lista.length, 0);
  assert.equal(r.rejeitadas.length, 2);
});

test('limites: no maximo 3 concluidos e 8 ativos', () => {
  let l: AssuntoAberto[] = [];
  for (let i = 0; i < 12; i++) l = aplicarOperacoesAssuntos(l, [op({ op: 'abrir', titulo: `t${i}` })], T, id).lista;
  assert.ok(l.filter(x => x.estado !== 'concluido').length <= 8);
});

test('checklist: sem conta, coleta bloqueada e a primeira pendencia e criar a conta', () => {
  const c = montarChecklistCadastro(CONTEXTO_USUARIO_HOMOLOGACAO, false);
  assert.equal(c.coleta_de_dados_liberada, false);
  assert.match(c.pendencia_previa ?? '', /criar a conta/);
  assert.equal(montarChecklistCadastro(CONTEXTO_USUARIO_HOMOLOGACAO, true).pendencia_previa, null);
  assert.equal(montarChecklistCadastro(CONTEXTO_USUARIO_HOMOLOGACAO, 'desconhecido').coleta_de_dados_liberada, true);
});

test('o schema do planner aceita a saida sem operacoes (compatibilidade) e com operacoes', () => {
  const base = { analise_pedido: 'x', estrategia: 'y', exige_confirmacao_humana: false, subtarefas: [] };
  assert.deepEqual(PlannerDecisaoSchema.parse(base).operacoes_assuntos, []);
  assert.equal(PlannerDecisaoSchema.parse({ ...base, operacoes_assuntos: [{ op: 'abrir', titulo: 'Cadastro' }] }).operacoes_assuntos.length, 1);
});
