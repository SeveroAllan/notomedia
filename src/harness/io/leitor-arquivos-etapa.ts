/**
 * Mapeia cada etapa principal do Harness para seus arquivos reais (`.ts`, `.md`
 * e configurações) dentro de `src/harness/` e lê o conteúdo atualizado do disco
 * com proteção contra leitura fora da raiz do módulo.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ArquivoEtapaStudio {
  readonly nome: string;
  readonly caminho_relativo: string;
  readonly tipo: 'ts' | 'md' | 'json';
  readonly linhas: number;
  readonly conteudo: string;
}

const ARQUIVOS_POR_ETAPA: Record<string, readonly string[]> = {
  start: [
    'io/buffer-baloes-whatsapp.ts',
    'io/adaptador-evolution-docker.ts'
  ],
  guardrails: [
    'regras/guardrails-entrada.ts',
    'regras/harness-config.ts'
  ],
  planner: [
    'prompts/planner.md',
    'regras/harness-schemas.ts',
    'fluxos/executar-harness-fluxo.ts'
  ],
  harness: [
    'regras/montar-harness.ts',
    'regras/harness-config.ts',
    'prompts/skills/triagem-whatsapp-nf.md'
  ],
  subagent: [
    'prompts/skills/triagem-whatsapp-nf.md',
    'io/coletar-evidencias-dominio.ts',
    'io/repositorio-historico-wpp.ts',
    'io/cliente-nvidia-ultra.ts'
  ],
  validador: [
    'prompts/validador.md',
    'regras/avaliar-rubrica-loop.ts'
  ],
  sintetizador: [
    'prompts/sintetizador.md',
    'io/adaptador-evolution-docker.ts'
  ],
  end: [
    'io/checkpointer-harness.ts',
    'regras/construir-estado-studio.ts'
  ]
};

function detectarTipoArquivo(rel: string): 'ts' | 'md' | 'json' {
  if (rel.endsWith('.md')) return 'md';
  if (rel.endsWith('.json')) return 'json';
  return 'ts';
}

export function lerArquivosDaEtapa(
  nodeId: string,
  raizHarness?: string
): ArquivoEtapaStudio[] {
  const base = path.resolve(
    raizHarness ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  );
  const listaRel = ARQUIVOS_POR_ETAPA[nodeId] ?? ['studio/grafo-customizado.json', 'fluxos/executar-harness-fluxo.ts'];
  const resultado: ArquivoEtapaStudio[] = [];

  for (const rel of listaRel) {
    const absoluto = path.resolve(base, rel);
    if (!absoluto.startsWith(base + path.sep) && absoluto !== base) continue;
    if (!fs.existsSync(absoluto)) continue;
    const conteudo = fs.readFileSync(absoluto, 'utf8');
    resultado.push({
      nome: path.basename(rel),
      caminho_relativo: rel.replace(/\\/g, '/'),
      tipo: detectarTipoArquivo(rel),
      linhas: conteudo.split(/\r?\n/).length,
      conteudo
    });
  }

  return resultado;
}
