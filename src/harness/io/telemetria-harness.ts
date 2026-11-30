/** Telemetria opcional: com HARNESS_LOG_LATENCIA=1, uma linha JSON por evento no stdout. */
export function registrarTelemetria(tag: string, dados: Record<string, unknown>): void {
  if (process.env['HARNESS_LOG_LATENCIA'] === '1') console.log(`[${tag}] ${JSON.stringify(dados)}`);
}
