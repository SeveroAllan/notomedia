/**
 * Helper curto de normalização de texto antes do envio no WhatsApp Web.
 */

import { repararMojibakeUtf8 } from '../agente/humanizar-saida-whatsapp.js';

export function normalizarTextoEnvioWweb(texto: string): string {
  return repararMojibakeUtf8(texto).trim();
}
