/** O catálogo descreve intenções; só esta lista representa portas executáveis. */
export const TOOLS_EXECUTAVEIS_HARNESS = [
  'abrir_conversa_wpp', 'extrair_historico_wpp', 'ler_janela_conversa', 'consultar_notas_paciente'
] as const;

export const LIMITE_RUNTIME = 'Esta versão de homologação só consulta dados de teste. Ferramentas ausentes desta lista não executam como subtarefas. Conexão, quando habilitada em portas_onboarding, é executada separadamente pelo sistema. Informe a limitação sem prometer envio, conclusão ou prazo e sem pedir nova confirmação para a mesma ação.';
