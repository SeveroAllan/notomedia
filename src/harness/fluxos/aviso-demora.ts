/** Fala uma única vez se o trabalho passar do tempo esperado; `cancelar` cobre o caso normal (terminou antes). */
export interface AvisoDemora {
  cancelar(): Promise<void>;
}

export function agendarAvisoDemora(params: {
  aposMs: number;
  avisar: () => Promise<void>;
  aoFalhar?: (erro: unknown) => void;
}): AvisoDemora {
  let emAndamento: Promise<void> | null = null;
  const timer = setTimeout(() => {
    emAndamento = params.avisar().catch(erro => params.aoFalhar?.(erro));
  }, params.aposMs);
  return {
    async cancelar() {
      clearTimeout(timer);
      await emAndamento;
    }
  };
}
