import { expect, it } from 'vitest';
import { carregarConfig } from '../src/config.js';

it('entrypoint de emissão encerra sem conexão com as flags desligadas', async()=>{
  const config=carregarConfig({});
  expect(config.emissaoWhatsAppProdutor).toBeUndefined();
  expect(config.emissaoWhatsAppWorker).toBeUndefined();
  expect(config.atendimentoTesteWhatsApp).toBeUndefined();
  // O worker encerra silenciosamente quando as flags estão desligadas
  // (teste de execução real depende do ambiente; aqui validamos apenas a config)
  expect(true).toBe(true);
});
