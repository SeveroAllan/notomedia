/** O catálogo descreve intenções; só esta lista representa portas executáveis. */
export const TOOLS_EXECUTAVEIS_HARNESS = [
  'abrir_conversa_wpp', 'extrair_historico_wpp', 'ler_janela_conversa', 'consultar_notas_paciente'
] as const;

/** Escopo operacional real de cada porta, para o modelo não transformar uma consulta pontual em listagem inexistente. */
export const ESCOPO_TOOLS_EXECUTAVEIS_HARNESS = [
  {
    nome: 'abrir_conversa_wpp',
    cobre: 'localizar uma conversa por nome ou telefone informado',
    requer: 'WhatsApp Web conectado e contato identificado',
    nao_cobre: 'listar todas as conversas, descobrir pacientes ou ler por período'
  },
  {
    nome: 'extrair_historico_wpp',
    cobre: 'extrair o histórico da conversa já localizada',
    requer: 'conversa aberta por nome ou telefone',
    nao_cobre: 'listar conversas ou pacientes sem contato identificado'
  },
  {
    nome: 'ler_janela_conversa',
    cobre: 'relê um trecho do histórico já extraído',
    requer: 'histórico em cache',
    nao_cobre: 'buscar novas conversas ou dados fora do cache'
  },
  {
    nome: 'consultar_notas_paciente',
    cobre: 'consultar notas de um paciente nomeado',
    requer: 'nome do paciente informado pelo contratante ou pelo contexto',
    nao_cobre: 'listar todas as notas, contar notas por dia/período ou descobrir pacientes'
  }
] as const;

export const LIMITE_RUNTIME = 'Esta versão de homologação só consulta dados de teste. Não existe ferramenta para listar ou contar notas por dia/período, nem para descobrir pacientes sem nome. Ferramentas ausentes desta lista não executam como subtarefas. Conexão, quando habilitada em portas_onboarding, é executada separadamente pelo sistema. Informe a limitação sem prometer envio, conclusão ou prazo, sem pedir nova confirmação para a mesma ação e sem oferecer uma consulta mais estreita como se respondesse o pedido original.';
