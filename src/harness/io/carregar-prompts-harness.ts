/**
 * Carregador dos arquivos `.md` estáticos do Harness (`planner`, `validador`,
 * `sintetizador` e skills). Mantido em `io/` para que o fluxo possa receber
 * prompts em memória durante testes sem acessar disco.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface PromptsHarness {
  readonly plannerMd: string;
  readonly validadorMd: string;
  readonly sintetizadorMd: string;
  readonly skillTriagemWppMd: string;
  readonly skillOnboardingMd: string;
}

export function carregarPromptsHarness(diretorioBase?: string): PromptsHarness {
  const raiz =
    diretorioBase ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'prompts');

  const ler = (rel: string): string => fs.readFileSync(path.join(raiz, rel), 'utf8').trim();
  return {
    plannerMd: ler('planner.md'),
    validadorMd: ler('validador.md'),
    sintetizadorMd: ler('sintetizador.md'),
    skillTriagemWppMd: ler(path.join('skills', 'triagem-whatsapp-nf.md')),
    skillOnboardingMd: ler(path.join('skills', 'onboarding.md'))
  };
}
