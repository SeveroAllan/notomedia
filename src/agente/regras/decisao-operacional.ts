/**
 * Contrato estruturado `DecisaoOperacional` com proveniência (`evidenciaIds`)
 * para auditar internamente o raciocínio operacional do modelo (separação entre
 * fatos comprovados, hipóteses, lacunas, fontes e próxima ação) sem vazar
 * cadeia de pensamento no WhatsApp.
 */

import { z } from 'zod';
import { instrumentar } from '../harness-eventos.js';

export const COMPLETUDES_DECISAO = ['completa', 'parcial', 'interrompida'] as const;
export type CompletudeDecisaoOperacional = (typeof COMPLETUDES_DECISAO)[number];

export const PROXIMAS_ACOES_OPERACIONAIS = [
  'investigar',
  'executar',
  'perguntar',
  'concluir',
  'bloqueado'
] as const;
export type ProximaAcaoOperacional = (typeof PROXIMAS_ACOES_OPERACIONAIS)[number];

export const FatoConfirmadoSchema = z.object({
  descricao: z.string().trim().min(3).max(320),
  evidenciaIds: z.array(z.string().trim().min(2).max(80)).max(20)
});

export const DecisaoOperacionalSchema = z.object({
  objetivo: z.string().trim().min(3).max(320),
  fatosConfirmados: z.array(FatoConfirmadoSchema).max(30),
  hipoteses: z.array(z.string().trim().min(2).max(280)).max(20),
  evidenciasPendentes: z.array(z.string().trim().min(2).max(240)).max(20),
  fontesConsultadas: z.array(z.string().trim().min(2).max(100)).max(20),
  completude: z.enum(COMPLETUDES_DECISAO),
  proximaAcao: z.enum(PROXIMAS_ACOES_OPERACIONAIS),
  justificativa: z.string().trim().min(3).max(500)
});

export type FatoConfirmadoComProveniencias = z.infer<typeof FatoConfirmadoSchema>;
export type DecisaoOperacional = z.infer<typeof DecisaoOperacionalSchema>;

export interface AuditoriaProvenienciasDecisao {
  readonly valida: boolean;
  readonly totalFatos: number;
  readonly fatosSemProveniencias: readonly string[];
  readonly idsValidados: readonly string[];
  readonly idsInventados: readonly string[];
  readonly taxaCoberturaProveniencias: number;
}

const auditarProvenienciasDecisaoImpl = instrumentar(
  'objetivo-testavel',
  function auditarProvenienciasBase(
    decisao: DecisaoOperacional,
    evidenciaIdsValidos: ReadonlySet<string> | readonly string[]
  ): AuditoriaProvenienciasDecisao {
  const conjuntoValido = evidenciaIdsValidos instanceof Set
    ? evidenciaIdsValidos
    : new Set(evidenciaIdsValidos);

  const fatosSemProveniencias: string[] = [];
  const idsValidados = new Set<string>();
  const idsInventados = new Set<string>();
  let fatosComIdValido = 0;

  for (const fato of decisao.fatosConfirmados) {
    if (fato.evidenciaIds.length === 0) {
      fatosSemProveniencias.push(fato.descricao);
      continue;
    }
    let temValido = false;
    for (const id of fato.evidenciaIds) {
      if (conjuntoValido.has(id)) {
        idsValidados.add(id);
        temValido = true;
      } else {
        idsInventados.add(id);
      }
    }
    if (temValido) fatosComIdValido += 1;
  }

  const totalFatos = decisao.fatosConfirmados.length;
  const taxaCoberturaProveniencias = totalFatos === 0 ? 1 : fatosComIdValido / totalFatos;
  const valida = fatosSemProveniencias.length === 0 && idsInventados.size === 0;

    return {
      valida,
      totalFatos,
      fatosSemProveniencias,
      idsValidados: Array.from(idsValidados),
      idsInventados: Array.from(idsInventados),
      taxaCoberturaProveniencias
    };
  },
  { tipo: 'decisao' }
);

export function auditarProvenienciasDecisao(
  decisao: DecisaoOperacional,
  evidenciaIdsValidos: ReadonlySet<string> | readonly string[]
): AuditoriaProvenienciasDecisao {
  return auditarProvenienciasDecisaoImpl(decisao, evidenciaIdsValidos);
}
