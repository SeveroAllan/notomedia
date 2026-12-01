/** Todo retorno de sub volta ao planner. Text_chat recebe somente a parte de conversa. */
import { z } from 'zod';
import type { PortaModeloJson } from './cliente-nvidia-ultra.js';
import { MODELO_NVIDIA_ULTRA } from '../regras/harness-config.js';
import { EntregaTextChatSchema } from '../regras/harness-schemas.js';
export const EncaminhamentoTextChatSchema = z.object({
  falar: z.boolean(),
  orientacao_text_chat: z.string(),
  fatos_autorizados: z.array(z.string()),
  entrega_text_chat: EntregaTextChatSchema.default({}),
  resultados_utilizados_ids: z.array(z.string()),
  motivo_silencio: z.string().nullable()
});
export async function planejarContinuidade(p: { modelo: PortaModeloJson; plannerMd: string; contexto: object }) {
  const r = await p.modelo.gerarJson({ modelo: MODELO_NVIDIA_ULTRA, raciocinio: 'maximo',
    systemPrompt: p.plannerMd,
    userPrompt: JSON.stringify({ fase: 'planejar_continuidade', ...p.contexto }),
    schema: EncaminhamentoTextChatSchema });
  return EncaminhamentoTextChatSchema.parse(r.dados);
}
