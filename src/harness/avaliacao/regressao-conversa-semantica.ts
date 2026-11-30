/** Regressão com modelos reais, portas falsas e nenhum envio ao WhatsApp. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { executarHarnessFluxo } from '../fluxos/executar-harness-fluxo.js';
import { CheckpointerHarness } from '../io/checkpointer-harness.js';
import { criarClienteNvidiaUltra } from '../io/cliente-nvidia-ultra.js';
import { criarFontesDominioEmMemoria } from '../io/repositorio-historico-wpp.js';
import { carregarPromptsHarness } from '../io/carregar-prompts-harness.js';
import { criarClassificadorEspera } from '../io/classificar-espera-baloes.js';
const modelo = criarClienteNvidiaUltra({apiKeyPrincipal:process.env.NVIDIA_API_KEY_ULTRA || process.env.NVIDIA_API_KEY || '',apiKeySecundaria:process.env.NVIDIA_API_KEY});
const checkpointer = new CheckpointerHarness();
const deps = { modelo, checkpointer, fontes:criarFontesDominioEmMemoria(), prompts:carregarPromptsHarness(),
  conexaoHarness:{consultar:async()=>false,iniciar:async()=>({status:'codigo' as const,codigo:'TEST1234'})} };
const casos = [
 {texto:'Oi noto\nFicou algo pra amanhã?',esperado:'nenhuma'},
 {texto:'Podemos conectar',esperado:'confirmada_codigo'},
 {texto:'Ok',esperado:'nenhuma'},
 {texto:'Prefiro QR code',esperado:'confirmada_qr'},
 {texto:'Não, deixa para depois',esperado:'recusada'}
];
const saida: unknown[]=[];
for (const [i,c] of casos.entries()) {
 const r=await executarHarnessFluxo({thread_id:'regressao-semantica',tenant_id:'homolog',remetente_whatsapp:'5551993904763',texto_consolidado:c.texto,mensagens_acumuladas:[{message_id:`r${i}`,timestamp:new Date().toISOString(),texto:c.texto,tipo:'texto'}]},deps);
 const x={pedido:c.texto,interpretacao:r.planner?.interpretacao,resposta:r.resposta?.mensagem_whatsapp};saida.push(x);console.log(JSON.stringify(x));
 assert.equal(r.planner?.interpretacao.conexao,c.esperado);
 if(i===0)assert.match(r.resposta!.mensagem_whatsapp,/amanh[aã]/i);
 if(i===2)assert.equal(r.planner?.interpretacao.saudacao,'nenhuma');
}
const espera=criarClassificadorEspera(modelo);
for (const [texto,valor] of [['Oi',true],['Ok',false],['Podemos conectar',false],['Ficou algo para amanhã?',false]] as const) {
 const r=await espera([texto]);console.log(JSON.stringify({espera:texto,resultado:r}));assert.equal(r,valor);
}
fs.writeFileSync('/tmp/regressao-semantica-resultados.json',JSON.stringify(saida,null,2));
console.log('PASSOU regressão semântica e espera, nenhum envio WhatsApp.');
