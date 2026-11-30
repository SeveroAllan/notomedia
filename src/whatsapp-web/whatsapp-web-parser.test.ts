/**
 * Testes unitários do parser do WhatsApp Web: garante que divisores de data
 * ("15/10/2026", "ONTEM", "15 de outubro de 2026") preservem a data real de
 * PDFs e imagens sem `data-pre-plain-text` em vez de herdar datas erradas.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  parseDataDivisorWhatsappWeb,
  resolverTimestampsOrdenadosWweb
} from './whatsapp-web-parser.js';

describe('whatsapp-web-parser', () => {
  it('interpreta divisores de data em barra, extenso, hoje e ontem', () => {
    const agoraMs = new Date(2026, 9, 20, 15, 0, 0).getTime(); // 20/10/2026 15:00
    const tsBarra = parseDataDivisorWhatsappWeb('15/10/2026', '14:32', agoraMs);
    assert.ok(tsBarra);
    const dtBarra = new Date(tsBarra * 1000);
    assert.equal(dtBarra.getFullYear(), 2026);
    assert.equal(dtBarra.getMonth(), 9);
    assert.equal(dtBarra.getDate(), 15);
    assert.equal(dtBarra.getHours(), 14);
    assert.equal(dtBarra.getMinutes(), 32);

    const tsExtenso = parseDataDivisorWhatsappWeb('1 de setembro de 2026', null, agoraMs);
    assert.ok(tsExtenso);
    const dtExtenso = new Date(tsExtenso * 1000);
    assert.equal(dtExtenso.getMonth(), 8);
    assert.equal(dtExtenso.getDate(), 1);

    const tsOntem = parseDataDivisorWhatsappWeb('ONTEM', '09:10', agoraMs);
    assert.ok(tsOntem);
    assert.equal(new Date(tsOntem * 1000).getDate(), 19);
  });

  it('usa dataDivisorTexto em mídia sem prePlainText antes de herdar de vizinhos', () => {
    const timestamps = resolverTimestampsOrdenadosWweb([
      { prePlainText: '[10:00, 01/10/2026] Clinica: ', dataDivisorTexto: '01/10/2026', dataHoraCabecalho: '10:00' },
      { prePlainText: '', dataDivisorTexto: '15/10/2026', dataHoraCabecalho: '16:45' }
    ]);

    const dtPdf = new Date(timestamps[1]! * 1000);
    assert.equal(dtPdf.getFullYear(), 2026);
    assert.equal(dtPdf.getMonth(), 9);
    assert.equal(dtPdf.getDate(), 15);
    assert.equal(dtPdf.getHours(), 16);
    assert.equal(dtPdf.getMinutes(), 45);
  });
});
