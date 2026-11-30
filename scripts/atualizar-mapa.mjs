/**
 * Comando único de atualização e verificação do Mapa Visual do Harness:
 * gera `harness-map.cheio.json` + `mapa-do-harness.html` atualizando linhas
 * deslocadas pelas âncoras, roda `--verificar` e imprime resumo objetivo.
 */

import { processarMapaHarness } from './montar-mapa.mjs';

const gerado = processarMapaHarness({ verificar: false });
for (const av of gerado.avisos || []) console.warn('[aviso]', av);

if (!gerado.ok) {
  console.error('[atualizar-mapa] Falha ao gerar mapa:');
  for (const e of gerado.erros) console.error(' -', e);
  process.exit(1);
}

const verificado = processarMapaHarness({ verificar: true });
if (!verificado.ok) {
  console.error('[atualizar-mapa] Falha na verificação pós-geração:');
  for (const e of verificado.erros) console.error(' -', e);
  process.exit(1);
}

console.log('=== Resumo atualizar-mapa ===');
console.log(`Blocos mapeados: ${verificado.blocos}`);
console.log(`Peças verificadas: ${verificado.pecas}`);
console.log(`Âncoras realocadas nesta execução: ${gerado.avisos.length}`);
console.log(`Arquivos sem peça: ${verificado.arquivosSemPeca.length}`);
console.log(`Redações de segurança: ${verificado.redacoes.length}`);
console.log('Status final: OK');
