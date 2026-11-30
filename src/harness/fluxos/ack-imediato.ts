/**
 * Aviso imediato: o sintetizador responde ao contratante enquanto o planner ainda planeja.
 * Falha do aviso nunca derruba o turno; se o planner decidir responder direto, o aviso é descartado.
 */
export interface AckImediato {
  /** Evita o envio se o texto ainda não saiu (resposta direta cobre o turno). */
  descartar(): void;
  /** Resolve com o texto enviado, ou null se descartado ou se falhou. */
  aguardar(): Promise<string | null>;
}

export function iniciarAckImediato(portas: {
  gerarTexto: () => Promise<string>;
  enviar: (texto: string) => Promise<void>;
  aoFalhar?: (erro: unknown) => void;
}): AckImediato {
  let descartado = false;
  const execucao = (async (): Promise<string | null> => {
    try {
      const texto = await portas.gerarTexto();
      if (descartado) return null;
      await portas.enviar(texto);
      return texto;
    } catch (erro) {
      portas.aoFalhar?.(erro);
      return null;
    }
  })();
  return { descartar: () => { descartado = true; }, aguardar: () => execucao };
}
