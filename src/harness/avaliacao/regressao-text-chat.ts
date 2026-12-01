/** Teste real planner -> fala/subs -> planner -> fala, sem canal de envio. */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {executarHarnessFluxo} from '../fluxos/executar-harness-fluxo.js';
import {criarClienteNvidiaUltra} from '../io/cliente-nvidia-ultra.js';
import {carregarPromptsHarness} from '../io/carregar-prompts-harness.js';
import {CheckpointerHarness} from '../io/checkpointer-harness.js';
import {criarFontesDominioEmMemoria} from '../io/repositorio-historico-wpp.js';
const checkpointer=new CheckpointerHarness();
const modelo=criarClienteNvidiaUltra({apiKeyPrincipal:process.env.NVIDIA_API_KEY_ULTRA || process.env.NVIDIA_API_KEY || '',apiKeySecundaria:process.env.NVIDIA_API_KEY});
const chamadas:string[]=[];
const rastreado={gerarJson:async <T,>(req:Parameters<typeof modelo.gerarJson<T>>[0])=>{
 chamadas.push(req.userPrompt.includes('"fase":"planejar_continuidade"')?'planner_continuidade':req.systemPrompt.startsWith('# Planner')?'planner_entrada':req.systemPrompt.startsWith('# TextChat')?'text_chat':req.modelo);
 return modelo.gerarJson(req);
}};
const r=await executarHarnessFluxo({thread_id:'regressao-text-chat',tenant_id:'homolog',remetente_whatsapp:'5551993904763',texto_consolidado:'Oi, confere o pedido de nota da Ana Paula e se já foi emitida.',mensagens_acumuladas:[{message_id:'real-tc-1',timestamp:new Date().toISOString(),texto:'Oi, confere o pedido de nota da Ana Paula e se já foi emitida.',tipo:'texto'}]},
{modelo:rastreado,checkpointer,fontes:criarFontesDominioEmMemoria(),prompts:carregarPromptsHarness(),whatsappWebConectadoPadrao:true});
const etapas=checkpointer.obterOuCriar('regressao-text-chat').etapas;
fs.writeFileSync('/tmp/regressao-text-chat-resultado.json',JSON.stringify({r,chamadas,etapas},null,2));
console.log(JSON.stringify({ok:r.ok,aprovado:r.aprovadoNaRubrica,chamadas,falas:etapas.filter(e=>e.node_id==='text_chat').map(e=>e.dados_estruturados)}));
assert.equal(r.ok,true);assert.ok(!chamadas.includes('planner_continuidade'));assert.ok(etapas.some(e=>e.node_id==='text_chat'));console.log('PASSOU percurso real sem canal WhatsApp.');
