/**
 * Adaptador de I/O que consulta apenas as mensagens recentes de uma conversa
 * privada na Evolution API (testando variantes com/sem 9º dígito brasileiro) e
 * aplica a regra pura `extrairDataConsultaConversa` em memória, sem nunca
 * persistir nem retornar conteúdo clínico da conversa.
 */

import { gerarVariantesTelefoneBrasileiro } from './variantes-telefone-brasileiro.js';
import {
  extrairDataConsultaConversa,
  type MensagemTextoConversa,
  type ResultadoDataConsultaConversa
} from './regras/extrair-data-consulta-conversa.js';

export interface LeitorMensagensConversa {
  listarMensagensTextoConversa(
    instancia: string,
    remoteJid: string,
    limite?: number
  ): Promise<MensagemTextoConversa[]>;
}

export async function buscarDataConsultaNaConversaWhatsapp(
  leitor: LeitorMensagensConversa,
  entrada: {
    instancia: string;
    telefonePaciente: string;
    dataReferenciaIso: string;
    limiteMensagens?: number;
  }
): Promise<ResultadoDataConsultaConversa | null> {
  if (!entrada.instancia || !entrada.telefonePaciente) return null;
  const variantes = gerarVariantesTelefoneBrasileiro(entrada.telefonePaciente)
    .filter(v => v.startsWith('55') && v.length >= 12);
  if (!variantes.length) return null;

  const mensagens: MensagemTextoConversa[] = [];
  const vistas = new Set<string>();
  const limite = entrada.limiteMensagens ?? 30;

  for (const tel of variantes.slice(0, 2)) {
    const lote = await leitor
      .listarMensagensTextoConversa(entrada.instancia, `${tel}@s.whatsapp.net`, limite)
      .catch(() => []);
    for (const m of lote) {
      if (vistas.has(m.id)) continue;
      vistas.add(m.id);
      mensagens.push(m);
    }
    if (mensagens.length >= limite) break;
  }

  if (!mensagens.length) return null;
  return extrairDataConsultaConversa({
    mensagens,
    dataReferenciaIso: entrada.dataReferenciaIso
  });
}
