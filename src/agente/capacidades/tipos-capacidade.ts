/**
 * Contrato tipado das Capacidades (Skills) em TypeScript do Agente Principal.
 * Evita leitura de arquivos Markdown ou frontmatter em produção e mantém a
 * seleção de instruções testável de forma determinística.
 */

export const IDS_CAPACIDADE_NOTO = [
  'comercial',
  'onboarding',
  'fiscal',
  'rotina',
  'raciocinio_operacional'
] as const;

export type IdCapacidadeNoto = (typeof IDS_CAPACIDADE_NOTO)[number];

export interface CapacidadeNoto {
  readonly id: IdCapacidadeNoto;
  readonly descricao: string;
  readonly quandoUsar: string;
  readonly instrucoes: string;
}
