import assert from 'node:assert/strict';
import test from 'node:test';
import { aplicarOperacoesMemoria, memoriaParaContexto, resumoMemoria } from './memoria-pessoa.js';

let n = 0; const id = () => `f${++n}`;
const T = '2026-12-01T00:00:00Z';

test('adiciona, atualiza e esquece; recusa id inexistente e texto vazio', () => {
  let r = aplicarOperacoesMemoria([], [{ op: 'adicionar', id: null, texto: ' prefere  áudio curto ', tipo: 'fala' }], T, id);
  assert.equal(r.lista[0]!.texto, 'prefere áudio curto');
  const fid = r.lista[0]!.id;
  r = aplicarOperacoesMemoria(r.lista, [{ op: 'atualizar', id: fid, texto: 'prefere texto curto', tipo: null }, { op: 'atualizar', id: 'zz', texto: 'x', tipo: null }, { op: 'adicionar', id: null, texto: '  ', tipo: null }], T, id);
  assert.equal(r.lista[0]!.texto, 'prefere texto curto');
  assert.equal(r.rejeitadas.length, 2);
  r = aplicarOperacoesMemoria(r.lista, [{ op: 'esquecer', id: fid, texto: null, tipo: null }], T, id);
  assert.equal(r.lista.length, 0);
});

test('recusa documento numerico longo e limita tamanho e quantidade', () => {
  const r = aplicarOperacoesMemoria([], [{ op: 'adicionar', id: null, texto: 'cpf 123.456.789-09 dela', tipo: 'fala' }], T, id);
  assert.deepEqual(r.rejeitadas, [{ op: 'adicionar', motivo: 'documento numerico' }]);
  const muitos = Array.from({ length: 40 }, (_, i) => ({ op: 'adicionar' as const, id: null, texto: 'fato ' + i, tipo: 'fala' as const }));
  assert.equal(aplicarOperacoesMemoria([], muitos, T, id).lista.length, 30);
  assert.equal(aplicarOperacoesMemoria([], [{ op: 'adicionar', id: null, texto: 'a'.repeat(500), tipo: null }], T, id).lista[0]!.texto.length, 200);
});

test('sensivel fica fora do contexto por padrao e o resumo nao traz texto', () => {
  const r = aplicarOperacoesMemoria([], [
    { op: 'adicionar', id: null, texto: 'combinado de revisar sexta', tipo: 'combinado' },
    { op: 'adicionar', id: null, texto: 'saude pessoal', tipo: 'sensivel' }
  ], T, id);
  assert.deepEqual(memoriaParaContexto(r.lista).map(f => f.tipo), ['combinado']);
  assert.equal(memoriaParaContexto(r.lista, true).length, 2);
  assert.deepEqual(resumoMemoria(r.lista), { fala: 0, importa: 0, combinado: 1, sensivel: 1 });
});
