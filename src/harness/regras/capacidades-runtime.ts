/** O catálogo descreve intenções; só esta lista representa portas executáveis. */
export const TOOLS_EXECUTAVEIS_HARNESS = [
  'abrir_conversa_wpp', 'extrair_historico_wpp', 'ler_janela_conversa', 'consultar_notas_paciente'
] as const;

/** Escopo operacional real de cada porta, para o modelo não transformar uma consulta pontual em listagem inexistente. */
export const FONTES_DOMINIO_HARNESS = {
  modo: 'homologacao_simulada',
  real_disponivel: false,
  regra: 'As fontes de conversa e notas desta branch são simuladas. Elas podem exercitar o harness, mas não sustentam oferta, promessa ou resposta operacional como se houvesse fonte real.'
} as const;

export const ESCOPO_TOOLS_EXECUTAVEIS_HARNESS = [
  {
    nome: 'abrir_conversa_wpp',
    cobre: 'localizar uma conversa por nome ou telefone informado',
    requer: 'WhatsApp Web conectado e contato identificado',
    fonte: 'simulada',
    oferecer_ao_usuario: false,
    nao_cobre: 'listar todas as conversas, descobrir pacientes ou ler por período'
  },
  {
    nome: 'extrair_historico_wpp',
    cobre: 'extrair o histórico da conversa já localizada',
    requer: 'conversa aberta por nome ou telefone',
    fonte: 'simulada',
    oferecer_ao_usuario: false,
    nao_cobre: 'listar conversas ou pacientes sem contato identificado'
  },
  {
    nome: 'ler_janela_conversa',
    cobre: 'relê um trecho do histórico já extraído',
    requer: 'histórico em cache',
    fonte: 'simulada',
    oferecer_ao_usuario: false,
    nao_cobre: 'buscar novas conversas ou dados fora do cache'
  },
  {
    nome: 'consultar_notas_paciente',
    cobre: 'consultar notas de um paciente nomeado',
    requer: 'nome do paciente informado pelo contratante ou pelo contexto',
    fonte: 'simulada',
    oferecer_ao_usuario: false,
    nao_cobre: 'listar todas as notas, contar notas por dia/período ou descobrir pacientes'
  }
] as const;

export const LIMITE_RUNTIME = 'Esta versão de homologação só consulta dados de teste/simulados. Não existe fonte real de conversas ou notas nesta branch, nem ferramenta para listar ou contar notas por dia/período, nem para descobrir pacientes sem nome. Ferramentas ausentes desta lista não executam como subtarefas. Conexão, quando habilitada em portas_onboarding, é executada separadamente pelo sistema. Informe a limitação sem prometer envio, conclusão ou prazo, sem pedir nova confirmação para a mesma ação e sem oferecer uma consulta simulada ou mais estreita como se respondesse o pedido original.';

export const ORIENTACAO_FISCAL_SEM_FONTE_REAL = 'Explique que esta versão de homologação não tem fonte real de conversas ou notas e que não é possível listar, contar ou consultar dados fiscais reais por período. Não ofereça consulta por paciente, verificação de outro paciente, consulta simulada, conexão ou pareamento como alternativa.';

export const CAPACIDADES_RUNTIME_HARNESS = {
  fontes_dominio: FONTES_DOMINIO_HARNESS,
  tools_executaveis: ESCOPO_TOOLS_EXECUTAVEIS_HARNESS,
  ofertas_ao_usuario: [] as string[],
  limite: LIMITE_RUNTIME
} as const;
