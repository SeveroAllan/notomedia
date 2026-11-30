import assert from 'node:assert/strict';
import {it} from 'node:test';
import {ContinuidadeTextChat, FilaFalasTextChat} from './continuidade-text-chat.js';
const pausa=(n:number)=>new Promise(r=>setTimeout(r,n));
it('resultado pronto durante abertura substitui a fala; não duplica evento',async()=>{
 const envios:string[]=[];const c=new ContinuidadeTextChat<string>({fila:new FilaFalasTextChat(),thread:'t',versaoContexto:()=>0,id:r=>r,
 gerar:async(rs,ab)=>{await pausa(15);return ab?'vou ver':rs.join(',');},enviar:async(f)=>{envios.push(String(f));}});
 c.iniciar();await pausa(3);c.resultado('Ana');c.resultado('Ana');await c.concluir();assert.deepEqual(envios,['Ana']);
});
it('primeiro resultado continua sem esperar o lento; fila só serializa falas',async()=>{
 const envios:string[]=[];const c=new ContinuidadeTextChat<string>({fila:new FilaFalasTextChat(),thread:'t',versaoContexto:()=>0,id:r=>r,
 gerar:async(rs,ab)=>ab?'vendo':rs.join(','),enviar:async(f)=>{envios.push(String(f));}});
 c.iniciar();await pausa(2);c.resultado('rápido');await pausa(5);assert.deepEqual(envios,['vendo','rápido']);c.resultado('lento');await c.concluir();assert.deepEqual(envios,['vendo','rápido','lento']);
});
it('contexto novo durante geração é reavaliado antes de enviar',async()=>{
 let versao=0;let geracoes=0;const envios:number[]=[];
 const c=new ContinuidadeTextChat<string>({fila:new FilaFalasTextChat(),thread:'t',versaoContexto:()=>versao,id:r=>r,
 gerar:async()=>{geracoes++;const v=versao;await pausa(12);return v;},enviar:async(f)=>{envios.push(Number(f));}});
 c.iniciar();await pausa(3);versao++;await c.concluir();assert.equal(geracoes,2);assert.deepEqual(envios,[1]);
});
it('não registra sucesso se envio falhar',async()=>{
 const c=new ContinuidadeTextChat<string>({fila:new FilaFalasTextChat(),thread:'t',versaoContexto:()=>0,id:r=>r,gerar:async()=>'',enviar:async()=>{throw Error('não enviado');}});
 c.iniciar();await assert.rejects(()=>c.concluir(),/não enviado/);
});
it('mensagem recebida antes de consolidar buffer invalida contexto de envio',async()=>{
 const {CheckpointerHarness}=await import('./checkpointer-harness.js');const cp=new CheckpointerHarness();
 const antes=cp.versaoContexto('t');cp.registrarRecebida('t',{id:'m'},'espera, não envia');
 assert.ok(cp.versaoContexto('t')>antes);assert.equal(cp.obterMensagensEmBuffer('t')[0]!.texto,'espera, não envia');
});
