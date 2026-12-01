import type { BalaoWhatsapp } from '../regras/harness-schemas.js';
import type { PortaCanalEvolution } from './adaptador-evolution-docker.js';

export interface ComprovanteEnvioBalao {
  readonly ordem: number;
  readonly papel: BalaoWhatsapp['papel'];
  readonly idempotency_key: string;
  readonly message_id: string | null;
  readonly duplicado: boolean;
}

/** Envia os balões na ordem decidida pelo text_chat e guarda só comprovantes reais retornados pela Evolution. */
export async function enviarBaloesWhatsapp(params: {
  readonly canal: PortaCanalEvolution;
  readonly telefone: string;
  readonly baloes: readonly BalaoWhatsapp[];
  readonly idempotencyBase: string;
}): Promise<ComprovanteEnvioBalao[]> {
  const comprovantes: ComprovanteEnvioBalao[] = [];
  for (const [indice, balao] of params.baloes.entries()) {
    const ordem = indice + 1;
    const idempotencyKey = `${params.idempotencyBase}:balao-${ordem}`;
    const enviado = await params.canal.enviarTexto({
      telefone: params.telefone,
      texto: balao.texto,
      idempotencyKey
    });
    if (!enviado.ok) {
      throw new Error(`Falha ao enviar balão ${ordem} de ${params.baloes.length}.`);
    }
    comprovantes.push({
      ordem,
      papel: balao.papel,
      idempotency_key: idempotencyKey,
      message_id: enviado.messageId ?? null,
      duplicado: enviado.duplicado === true
    });
  }
  return comprovantes;
}
