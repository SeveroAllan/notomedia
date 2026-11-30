/**
 * Repositório efêmero em memória de prints capturados pelo subagente visual do
 * WhatsApp Web, isolados estritamente por `contaId` e com TTL curto (30 min),
 * para que o Agente Principal possa enviar imagens ao contratante por `printId`
 * sem trafegar megabytes de base64 nos prompts nem gravar telas em banco.
 */

import { randomBytes } from 'node:crypto';

export interface PrintTemporarioRegistro {
  readonly printId: string;
  readonly contaId: string;
  readonly base64Jpeg: string;
  readonly legendaSugerida: string;
  readonly criadoEmMs: number;
}

const TTL_PRINT_MS = 30 * 60_000;
const MAX_PRINTS_MEMORIA = 40;

export function criarRepositorioPrintsTemporarios(agoraFn: () => number = () => Date.now()) {
  const itens = new Map<string, PrintTemporarioRegistro>();

  function limparExpirados(): void {
    const limite = agoraFn() - TTL_PRINT_MS;
    for (const [id, reg] of itens) {
      if (reg.criadoEmMs < limite) itens.delete(id);
    }
    while (itens.size > MAX_PRINTS_MEMORIA) {
      const maisAntigo = itens.keys().next().value;
      if (!maisAntigo) break;
      itens.delete(maisAntigo);
    }
  }

  return {
    salvar(entrada: { contaId: string; base64Jpeg: string; legendaSugerida: string }): string {
      limparExpirados();
      const printId = `prt_${randomBytes(6).toString('hex')}`;
      itens.set(printId, {
        printId,
        contaId: entrada.contaId,
        base64Jpeg: entrada.base64Jpeg,
        legendaSugerida: entrada.legendaSugerida.trim().slice(0, 240),
        criadoEmMs: agoraFn()
      });
      return printId;
    },

    obter(entrada: { contaId: string; printId: string }): PrintTemporarioRegistro | null {
      limparExpirados();
      const reg = itens.get(entrada.printId);
      if (!reg || reg.contaId !== entrada.contaId) return null;
      return reg;
    }
  };
}

export type RepositorioPrintsTemporarios = ReturnType<typeof criarRepositorioPrintsTemporarios>;
