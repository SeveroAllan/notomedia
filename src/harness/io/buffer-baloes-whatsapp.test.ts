/**
 * Testes unitários do acumulador/debounce de balões do WhatsApp.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { criarBufferBaloesWhatsapp } from './buffer-baloes-whatsapp.js';
import type { TurnoEntrada } from '../regras/harness-schemas.js';

describe('buffer-baloes-whatsapp', () => {
  it('agrupa múltiplos balões seguidos no mesmo turno e ignora duplicados', async () => {
    const turnos: TurnoEntrada[] = [];
    const buffer = criarBufferBaloesWhatsapp(turno => {
      turnos.push(turno);
    }, 30);

    const r1 = buffer.enfileirar({
      tenantId: 't1',
      remetenteWhatsapp: '5511999990000',
      messageId: 'msg-1',
      timestamp: '2026-11-28T14:00:01Z',
      texto: 'Oi'
    });
    const rDup = buffer.enfileirar({
      tenantId: 't1',
      remetenteWhatsapp: '5511999990000',
      messageId: 'msg-1',
      timestamp: '2026-11-28T14:00:01Z',
      texto: 'Oi'
    });
    const r2 = buffer.enfileirar({
      tenantId: 't1',
      remetenteWhatsapp: '5511999990000',
      messageId: 'msg-2',
      timestamp: '2026-11-28T14:00:02Z',
      texto: 'Confere a nota da Ana'
    });

    assert.equal(r1.aceito, true);
    assert.equal(rDup.aceito, false);
    assert.equal(r2.aceito, true);

    await new Promise(r => setTimeout(r, 80));
    buffer.encerrar();

    assert.equal(turnos.length, 1);
    assert.equal(turnos[0]?.mensagens_acumuladas.length, 2);
    assert.equal(turnos[0]?.texto_consolidado, 'Oi\nConfere a nota da Ana');
  });

  it('estende a janela enquanto usuário estiver digitando (PRESENCE_UPDATE)', async () => {
    const turnos: TurnoEntrada[] = [];
    const buffer = criarBufferBaloesWhatsapp(
      turno => {
        turnos.push(turno);
      },
      {
        janelaInicialMs: 30,
        janelaPreambuloMs: 40,
        janelaRajadaMs: 30,
        ttlDigitandoMs: 120,
        gracaAposPausarMs: 25,
        maxEsperaMs: 400
      }
    );

    buffer.enfileirar({
      tenantId: 't1',
      remetenteWhatsapp: '5551993904763',
      messageId: 'p1',
      timestamp: '2026-11-28T16:00:01Z',
      texto: 'Oi'
    });
    buffer.registrarPresencaDigitando('t1', '5551993904763', true);
    await new Promise(r => setTimeout(r, 60));
    assert.equal(turnos.length, 0);

    buffer.enfileirar({
      tenantId: 't1',
      remetenteWhatsapp: '5551993904763',
      messageId: 'p2',
      timestamp: '2026-11-28T16:00:02Z',
      texto: 'Hoje estou com dor de cabeça'
    });
    buffer.registrarPresencaDigitando('t1', '5551993904763', false);
    await new Promise(r => setTimeout(r, 80));
    buffer.encerrar();

    assert.equal(turnos.length, 1);
    assert.equal(turnos[0]?.texto_consolidado, 'Oi\nHoje estou com dor de cabeça');
  });

  it('saudações seguidas continuam na janela longa de preâmbulo (junta tudo numa resposta)', async () => {
    const turnos: TurnoEntrada[] = [];
    const buffer = criarBufferBaloesWhatsapp(t => { turnos.push(t); }, { decidirEspera: async () => true, janelaInicialMs: 20, janelaPreambuloMs: 120, janelaRajadaMs: 20, ttlDigitandoMs: 30, gracaAposPausarMs: 10, maxEsperaMs: 400 });
    const base = { tenantId: 't1', remetenteWhatsapp: '5551993904763', timestamp: '2026-11-28T16:00:01Z' };
    buffer.enfileirar({ ...base, messageId: 'g1', texto: 'Oi' });
    await new Promise(r => setTimeout(r, 40));
    buffer.enfileirar({ ...base, messageId: 'g2', timestamp: '2026-11-28T16:00:02Z', texto: 'tudo bem?' });
    await new Promise(r => setTimeout(r, 60));
    assert.equal(turnos.length, 0);
    await new Promise(r => setTimeout(r, 120));
    buffer.encerrar();
    assert.equal(turnos.length, 1);
    assert.equal(turnos[0]?.mensagens_acumuladas.length, 2);
  });
});

it('resposta atrasada do classificador não troca a classificação de um lote mais novo', async () => {
  let resolver: (x:boolean)=>void=()=>{};
  const turnos: TurnoEntrada[]=[];
  let n=0;
  const b=criarBufferBaloesWhatsapp(t=>{turnos.push(t);},{janelaInicialMs:40,janelaRajadaMs:40,janelaPreambuloMs:200,maxEsperaMs:300,
    decidirEspera:async()=>++n===1 ? new Promise<boolean>(r=>{resolver=r;}) : false});
  const base={tenantId:'t',remetenteWhatsapp:'5551993904763',timestamp:new Date().toISOString()};
  b.enfileirar({...base,messageId:'1',texto:'Oi'});
  b.enfileirar({...base,messageId:'2',texto:'Confere a Ana'});
  await new Promise(r=>setTimeout(r,5));resolver(true);
  await new Promise(r=>setTimeout(r,90));b.encerrar();assert.equal(turnos.length,1);
});
