/** Serializa somente as falas. Execução e validação dos subs não entram nesta fila. */
export class FilaFalasTextChat {
  private readonly filas = new Map<string, Promise<unknown>>();
  enfileirar<T>(thread: string, falar: () => Promise<T>): Promise<T> {
    const anterior = this.filas.get(thread) ?? Promise.resolve();
    const atual = anterior.catch(() => undefined).then(falar);
    this.filas.set(thread, atual);
    void atual.finally(() => { if (this.filas.get(thread) === atual) this.filas.delete(thread); }).catch(() => undefined);
    return atual;
  }
}

/** Resultados que chegam antes do envio substituem a abertura, sem repetir a fala. */
export class ContinuidadeTextChat<T> {
  private pendentes: T[] = [];
  private readonly entregues = new Set<string>();
  private revisao = 0;
  private jobs: Promise<void>[] = [];
  private ultima: unknown;
  constructor(private readonly p: {
    fila: FilaFalasTextChat; thread: string;
    versaoContexto: () => number;
    gerar: (resultados: readonly T[], abertura: boolean) => Promise<unknown>;
    enviar: (fala: unknown, resultados: readonly T[], abertura: boolean) => Promise<void>;
    id: (resultado: T) => string;
  }) {}
  iniciar(): void { this.agendar(true); }
  resultado(r: T): void {
    if (this.entregues.has(this.p.id(r)) || this.pendentes.some(x => this.p.id(x) === this.p.id(r))) return;
    this.pendentes.push(r); this.revisao++; this.agendar(false);
  }
  private agendar(inicial: boolean): void {
    const job = this.p.fila.enfileirar(this.p.thread, async () => {
      if (!inicial && !this.pendentes.length) return;
      // Mudou o contexto ou chegaram resultados durante a geração: refaz antes de enviar.
      for (let tentativa = 0; tentativa < 3; tentativa++) {
        const rev = this.revisao;
        const contexto = this.p.versaoContexto();
        const lote = [...this.pendentes];
        const abertura = inicial && lote.length === 0 && tentativa === 0;
        const fala = await this.p.gerar(lote, abertura);
        if (rev !== this.revisao || contexto !== this.p.versaoContexto()) continue;
        await this.p.enviar(fala, lote, abertura);
        this.ultima = fala;
        for (const r of lote) this.entregues.add(this.p.id(r));
        this.pendentes = this.pendentes.filter(r => !this.entregues.has(this.p.id(r)));
        return;
      }
      throw new Error('TextChat: contexto mudou repetidamente antes do envio; continuação não enviada.');
    });
    // Anexa tratamento imediatamente, sem perder a falha na conclusão.
    void job.catch(() => undefined); this.jobs.push(job);
  }
  async concluir(): Promise<unknown> { await Promise.all(this.jobs); return this.ultima; }
}
