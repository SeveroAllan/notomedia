/**
 * Testes unitários de `schemas-ferramentas-flexiveis`: garante que valores
 * serializados por parsers de Chat Completions (booleanos como `"True"`/`"False"`,
 * datas ISO completas e cercas Markdown em JSON) sejam aceitos e normalizados
 * sem quebrar `strict: true` da OpenAI.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extrairDataIsoCurta,
  lerBooleanoFlexivel,
  limparCercaJsonMarkdown,
  SchemaBooleanoFlexivel
} from './schemas-ferramentas-flexiveis.js';

describe('schemas-ferramentas-flexiveis', () => {
  it('aceita booleanos nativos, strings True/False e null em SchemaBooleanoFlexivel', () => {
    assert.equal(SchemaBooleanoFlexivel.safeParse(true).success, true);
    assert.equal(SchemaBooleanoFlexivel.safeParse('False').success, true);
    assert.equal(SchemaBooleanoFlexivel.safeParse('True').success, true);
    assert.equal(SchemaBooleanoFlexivel.safeParse(null).success, true);

    assert.equal(lerBooleanoFlexivel(true), true);
    assert.equal(lerBooleanoFlexivel('True'), true);
    assert.equal(lerBooleanoFlexivel('true'), true);
    assert.equal(lerBooleanoFlexivel('False'), false);
    assert.equal(lerBooleanoFlexivel(false), false);
    assert.equal(lerBooleanoFlexivel(null), false);
  });

  it('extrai YYYY-MM-DD tanto de datas curtas quanto de timestamps ISO completos', () => {
    assert.equal(extrairDataIsoCurta('2026-10-01'), '2026-10-01');
    assert.equal(extrairDataIsoCurta('2026-09-24T23:59:59Z'), '2026-09-24');
    assert.equal(extrairDataIsoCurta(null), null);
    assert.equal(extrairDataIsoCurta('sem-data'), null);
  });

  it('remove cercas Markdown ou texto ao redor de objeto JSON', () => {
    assert.equal(limparCercaJsonMarkdown('```json\n{"ok":true}\n```'), '{"ok":true}');
    assert.equal(limparCercaJsonMarkdown('Segue dossiê:\n{"ok":true,"casos":[]}\nFim.'), '{"ok":true,"casos":[]}');
  });
});
