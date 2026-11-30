import assert from 'node:assert/strict';
import { it } from 'node:test';
import { criarConexaoWhatsappHarness } from './conexao-whatsapp-harness.js';
it('usa sessão isolada, retorna código real e nunca confunde com conectado', async () => {
  const urls: string[] = [];
  const porta = criarConexaoWhatsappHarness({ fetchFn: (async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify(url.includes('connectionState') ? { instance: { state: 'close' } } : url.includes('/connect/') ? { pairingCode: 'ABCD1234' } : {}), {status:200});
  }) as typeof fetch });
  assert.deepEqual(await porta.iniciar('555193904763', 'codigo'), { status:'codigo', codigo:'ABCD1234' });
  assert.ok(urls.every(u => !u.includes('olheiro_noto')));
  assert.ok(urls.at(-1)!.endsWith('?number=5551993904763'));
  await assert.rejects(() => porta.iniciar('5511999999999', 'codigo'), /restrito/);
});
it('QR exige captura pelo navegador, não envia imagem crua nem cai nela como fallback', async () => {
  const semCaptura = criarConexaoWhatsappHarness({fetchFn: (async () => { throw Error('não deveria chamar'); }) as typeof fetch});
  assert.equal((await semCaptura.iniciar('5551993904763','qr')).status,'erro');
  let capturou = false;
  const porta = criarConexaoWhatsappHarness({capturarQr: async () => {capturou=true;return 'print-navegador';}, fetchFn: (async () => new Response(JSON.stringify({base64:'qr-evolution'}))) as typeof fetch});
  assert.deepEqual(await porta.iniciar('5551993904763','qr'),{status:'qr',printBase64:'print-navegador'});
  assert.equal(capturou,true);
  assert.equal((await porta.iniciar('5551993904763','codigo')).status,'erro');
});
it('destino configurado não muda remetente autorizado nem sessão receptora', async () => {
 const urls:string[]=[];const corpos:string[]=[];
 const p=criarConexaoWhatsappHarness({telefonePareamento:'5551981936133',fetchFn:(async (url: string,init?:RequestInit)=>{
 urls.push(url);if(init?.body)corpos.push(String(init.body));return new Response(JSON.stringify(url.includes('connectionState')?{instance:{state:'close'}}:url.includes('/connect/')?{pairingCode:'ABCD1234'}:{}));
 }) as typeof fetch});
 assert.equal((await p.iniciar('555193904763','codigo')).status,'codigo');
 assert.ok(urls.at(-1)!.endsWith('harness_teste_5551981936133?number=5551981936133'));
 assert.ok(corpos.some(c=>c.includes('harness_teste_5551981936133')));
 await assert.rejects(()=>p.iniciar('5551981936133','codigo'),/restrito/);
 assert.ok(urls.every(u=>!u.includes('olheiro_noto')));
});
it('troca completa autoriza novo remetente e bloqueia antigo sem solicitar código', async () => {
 const urls:string[]=[];const p=criarConexaoWhatsappHarness({telefonePareamento:'5551981936133',telefonesAutorizados:['5551981936133'],fetchFn:(async (url:string)=>{urls.push(url);return new Response(JSON.stringify({instance:{state:'close'}}));}) as typeof fetch});
 assert.equal(await p.consultar('5551981936133'),false);
 assert.equal(await p.consultar('555181936133'),false);
 await assert.rejects(()=>p.iniciar('5551993904763','codigo'),/restrito/);
 assert.ok(urls.every(u=>u.endsWith('/instance/connectionState/harness_teste_5551981936133')));
});
