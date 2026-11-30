/**
 * Roteador transparente de canais WhatsApp da clínica: despacha instâncias
 * `wweb_*` (contas sem agenda digital) para o navegador virtual WhatsApp Web e
 * todas as demais para a Evolution API, preservando o canal oficial do Noto.
 */

import type { EvolutionApiClient } from '../io/evolution/evolution-api-client.js';
import { ehInstanciaWhatsappWeb } from '../whatsapp-web/whatsapp-web-parser.js';
import type { CanalWhatsappClinica } from '../whatsapp-web/whatsapp-web-tipos.js';

export function criarRoteadorCanalWhatsapp(deps: {
  readonly evolution: EvolutionApiClient;
  readonly whatsappWeb?: CanalWhatsappClinica | null;
}): CanalWhatsappClinica {
  const resolver = (instancia: string): CanalWhatsappClinica =>
    ehInstanciaWhatsappWeb(instancia) && deps.whatsappWeb ? deps.whatsappWeb : deps.evolution;

  return {
    listarContatosChats: inst => resolver(inst).listarContatosChats(inst),
    listarMensagensMidia: (inst, opcoes) => resolver(inst).listarMensagensMidia(inst, opcoes),
    listarMensagensDocumentos: (inst, opcoes) => resolver(inst).listarMensagensDocumentos(inst, opcoes),
    listarMensagensTextoConversa: (inst, remoteJid, limite) =>
      resolver(inst).listarMensagensTextoConversa(inst, remoteJid, limite),
    listarHistoricoCompletoConversa: (inst, remoteJid, opcoes) =>
      resolver(inst).listarHistoricoCompletoConversa(inst, remoteJid, opcoes),
    obterBase64MensagemMidia: (inst, mensagemId) =>
      resolver(inst).obterBase64MensagemMidia(inst, mensagemId),
    enviarTexto: params => resolver(params.instanciaNome).enviarTexto(params),
    enviarPdf: params => resolver(params.instanciaNome).enviarPdf(params)
  };
}
