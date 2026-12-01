import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { RepositorioPedidosGrafo, simularMudancas } from './pedidos-grafo-studio.js';

const base = { porque: 'motivo escrito pelo autor', significa: 'significado escrito pelo autor', em: '2026-12-01T01:00:00Z' };

function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pedidos-'));
  return { r: new RepositorioPedidosGrafo(path.join(d, 'local'), path.join(d, 'repo'), () => 'abc123'), d };
}

test('pedido exige porque e significa em cada mudança', () => {
  const { r } = repo();
  assert.throws(() => r.criar({ mudancas: [{ tipo: 'linha_removida', source: 'planner', target: 'harness', porque: '', significa: 'x', em: 'a' }] }));
  assert.throws(() => r.criar({ mudancas: [] }));
});

test('pedido grava json e md, lista e obtém', () => {
  const { r, d } = repo();
  const p = r.criar({ mudancas: [{ tipo: 'linha_removida', source: 'planner', target: 'harness', ...base }] }, new Date(2026, 11, 1, 1, 2, 3));
  assert.equal(p.id, '2026-12-01-010203');
  assert.equal(p.branch_destino, 'feat/noto-harness-studio-standalone');
  assert.ok(fs.existsSync(path.join(d, 'local', `${p.id}.md`)));
  assert.match(fs.readFileSync(path.join(d, 'local', `${p.id}.md`), 'utf8'), /Por que: motivo escrito/);
  assert.equal(r.listar()[0]!.status, 'aberto');
  assert.equal(r.obter(p.id)!.pedido.base_commit, 'abc123');
  assert.equal(r.obter('../etc/passwd'), null);
});

test('pedido commitado no repo tem precedência e mostra aplicado', () => {
  const { r, d } = repo();
  const p = r.criar({ mudancas: [{ tipo: 'tag_adicionada', id: 'nova', label: 'Nova', ...base }] });
  fs.mkdirSync(path.join(d, 'repo'), { recursive: true });
  fs.writeFileSync(path.join(d, 'repo', `${p.id}.json`), JSON.stringify({ ...p, status: 'aplicado', aplicado_em: 'x' }));
  const l = r.listar();
  assert.equal(l.length, 1);
  assert.equal(l[0]!.status, 'aplicado');
});

test('simulação avisa quando o rascunho diverge do código', () => {
  const s = simularMudancas([{ tipo: 'linha_removida', source: 'fantasma', target: 'x', ...base }]);
  assert.ok(s.avisos.length > 0);
});
