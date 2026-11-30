/**
 * Porta de criação de conta do contratante. No app real é um adaptador fino sobre
 * `cadastrarNovoMedico({ telefone, nomePadrao })` do main; aqui o adaptador em memória
 * serve a homologação e os testes, sem tocar em dado real.
 */

export interface ContaContratante {
  readonly usuarioId: string;
  readonly medicoId: string;
}

export interface PortaContaHarness {
  buscarPorTelefone(telefone: string): Promise<ContaContratante | null>;
  /** Idempotente por telefone: se a conta já existe, devolve a mesma com `criada: false`. */
  criarContaParaContratante(params: { telefone: string; nome?: string }): Promise<ContaContratante & { criada: boolean }>;
}

export function criarContaEmMemoria(): PortaContaHarness {
  const contas = new Map<string, ContaContratante>();
  return {
    async buscarPorTelefone(telefone) {
      return contas.get(telefone) ?? null;
    },
    async criarContaParaContratante({ telefone }) {
      const existente = contas.get(telefone);
      if (existente) return { ...existente, criada: false };
      const nova = { usuarioId: `usr-homolog-${contas.size + 1}`, medicoId: `med-homolog-${contas.size + 1}` };
      contas.set(telefone, nova);
      return { ...nova, criada: true };
    }
  };
}
