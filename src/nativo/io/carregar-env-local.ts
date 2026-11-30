/**
 * Carrega variáveis de ambiente de um arquivo `.env` local (padrão: `.env`
 * na raiz do pacote) para `process.env`, sem sobrescrever variáveis já
 * definidas no ambiente. Linhas vazias e comentários (`#`) são ignorados;
 * valores podem vir entre aspas simples ou duplas.
 */

import fs from 'node:fs';
import path from 'node:path';

export function carregarEnvLocal(caminhoEnv?: string): void {
  const arquivo = caminhoEnv ?? path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(arquivo)) return;
  const conteudo = fs.readFileSync(arquivo, 'utf8');
  for (const linhaBruta of conteudo.split(/\r?\n/)) {
    const linha = linhaBruta.trim();
    if (!linha || linha.startsWith('#')) continue;
    const indiceIgual = linha.indexOf('=');
    if (indiceIgual <= 0) continue;
    const chave = linha.slice(0, indiceIgual).trim();
    let valor = linha.slice(indiceIgual + 1).trim();
    if (
      (valor.startsWith('"') && valor.endsWith('"')) ||
      (valor.startsWith("'") && valor.endsWith("'"))
    ) {
      valor = valor.slice(1, -1);
    }
    if (chave && process.env[chave] === undefined) {
      process.env[chave] = valor;
    }
  }
}
