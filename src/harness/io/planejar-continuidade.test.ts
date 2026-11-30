import assert from 'node:assert/strict';
import {it} from 'node:test';
import {planejarContinuidade} from './planejar-continuidade.js';
it('continuação sempre usa planner Ultra máximo e contrato exclusivo de encaminhamento',async()=>{
 const r=await planejarContinuidade({plannerMd:'planner',contexto:{resultados:[{subtarefa_id:'s'}]},modelo:{gerarJson:async req=>{
  assert.equal(req.modelo,'nvidia/nemotron-3-ultra-550b-a55b');assert.equal(req.raciocinio,'maximo');
  assert.equal(JSON.parse(req.userPrompt).fase,'planejar_continuidade');
  return {tokensEntrada:0,tokensSaida:0,dados:req.schema.parse({falar:true,orientacao_text_chat:'Explique somente a leitura confirmada.',fatos_autorizados:['Histórico consultado.'],resultados_utilizados_ids:['s'],motivo_silencio:null})};
 }}});assert.equal(r.orientacao_text_chat,'Explique somente a leitura confirmada.');
});
