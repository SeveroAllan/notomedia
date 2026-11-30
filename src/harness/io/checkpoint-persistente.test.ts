import assert from 'node:assert/strict';
import { it } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CheckpointerHarness } from './checkpointer-harness.js';
it('preserva conversa e estado entre reinícios sem arquivo compartilhado de teste', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'checkpoint-'));
  try {
    const arquivo=path.join(dir,'estado.json');
    const a=new CheckpointerHarness(arquivo);
    a.registrarMensagemMemoria('t','noto','Código enviado, aguardando pareamento.');
    a.atualizarEstadoConta('t',{whatsapp_web_conectado:false});
    const b=new CheckpointerHarness(arquivo);
    assert.equal(b.obterMemoriaRecente('t')[0]!.texto,'Código enviado, aguardando pareamento.');
    assert.equal(b.obterOuCriar('t').estado_conta.whatsapp_web_conectado,false);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
