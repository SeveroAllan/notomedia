/**
 * Ferramenta do Agente Principal para enviar ao contratante um print de tela
 * previamente capturado pelo subagente visual de WhatsApp Web (`printId`),
 * preservando o princípio de que apenas o Noto Principal fala/envia mídia ao
 * usuário e garantindo isolamento estrito por conta.
 */

import { tool } from '@openai/agents';
import { z } from 'zod';
import type { CodigoFerramenta, FerramentaNoto } from './diagnostico.js';

export interface DependenciasPrintsUsuario {
  enviarPrintParaUsuario?: (entrada: {
    printId: string;
    legenda: string;
  }) => Promise<{ ok: boolean; motivo?: string }>;
}

export function criarFerramentasPrintsUsuario(
  deps: DependenciasPrintsUsuario,
  registrar: (nome: FerramentaNoto, codigo: CodigoFerramenta, inicio: number) => void
): ReturnType<typeof tool>[] {
  if (!deps.enviarPrintParaUsuario) return [];

  return [
    tool({
      name: 'enviar_print_para_usuario',
      description:
        'Envia no WhatsApp do contratante um print capturado pelo subagente visual (usando o printId recebido em printsCapturados) com legenda curta e clara. Use quando o usuário pedir print ou quando a imagem ajudar a confirmar um comprovante, perfil ou conversa.',
      parameters: z.object({
        printId: z.string().trim().min(4).max(80).describe('ID do print retornado pelo subagente em printsCapturados.'),
        legenda: z.string().trim().min(1).max(240).describe('Legenda curta explicando o que aparece no print (com nome e sobrenome + data quando houver).')
      }),
      async execute({ printId, legenda }) {
        const inicio = Date.now();
        try {
          const res = await deps.enviarPrintParaUsuario!({ printId, legenda });
          registrar('enviar_print_para_usuario', res.ok ? 'PRINT_ENVIADO_USUARIO' : 'FERRAMENTA_INDISPONIVEL', inicio);
          return res;
        } catch {
          registrar('enviar_print_para_usuario', 'FERRAMENTA_INDISPONIVEL', inicio);
          return { ok: false, motivo: 'FALHA_ENVIO_PRINT' };
        }
      }
    })
  ];
}
