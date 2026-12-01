/** O catálogo descreve intenções; só esta lista representa portas executáveis. */
export const TOOLS_EXECUTAVEIS_HARNESS = [
  'abrir_conversa_wpp', 'extrair_historico_wpp', 'ler_janela_conversa', 'consultar_notas_paciente'
] as const;

const LIMITE_RUNTIME_SIMULADO = 'O QUE O NOTO PODE FAZER AGORA, sem restrição: conversar de forma natural, conduzir o onboarding passo a passo (cadastro, nome e tratamento, links seguros de agenda, certificado e profissionais), lembrar do que a pessoa conta, anotar combinados e agendar lembretes e retornos, apagar o que ela pedir para esquecer e mostrar o painel de memória e retornos. Não ter o certificado A1 ainda e estar em homologação NÃO impede nada disso: só impede EMITIR nota real. A emissão de nota é o único bloqueio (por enquanto só em homologação), e só se fala dela quando a pessoa pede nota ou pergunta. Leitura das conversas e notas do WhatsApp do contratante: é capacidade do produto e fica DISPONÍVEL depois que a própria pessoa conectar o WhatsApp dela pelo onboarding; antes da conexão não há o que ler (o Noto lê as conversas, inclusive de pacientes, só do WhatsApp que ela conectou), e até lá as ferramentas de leitura só exercitam dados de teste. Não existe ferramenta para listar ou contar notas por dia/período, nem para descobrir pacientes sem nome. Ferramentas ausentes desta lista não executam como subtarefas. Conexão, quando habilitada em portas_onboarding, é executada separadamente pelo sistema. Quando a pessoa pedir algo que ainda não dá, diga em uma frase simples o que não dá e o que dá para fazer em seguida, sem prometer envio, conclusão ou prazo e sem oferecer uma consulta simulada como se respondesse o pedido original.';

export type FonteDominio = 'simulada' | 'real';

export interface ConfigCapacidadesRuntime {
  /** Leitura de conversas por adaptador real, escopado e verificado. Padrão: simulada. */
  readonly conversas?: FonteDominio;
  /** Notas: leitura real só com vínculo de tenant/médico e adaptador próprio. Padrão: simulada. */
  readonly notas?: FonteDominio;
}

/**
 * Capacidades por fonte. Emissão é sempre homologação, separada da leitura.
 * Fonte real só aparece quando o adaptador foi ligado e verificado; o padrão é idêntico ao anterior (tudo simulado).
 */
export function montarCapacidadesRuntime(cfg: ConfigCapacidadesRuntime = {}) {
  const conversas: FonteDominio = cfg.conversas ?? 'simulada';
  const notas: FonteDominio = cfg.notas ?? 'simulada';
  const tools = [
    {
      nome: 'abrir_conversa_wpp',
      cobre: 'localizar uma conversa por nome ou telefone informado',
      requer: 'WhatsApp Web conectado e contato identificado',
      fonte: conversas,
      oferecer_ao_usuario: false,
      nao_cobre: 'listar todas as conversas, descobrir pacientes ou ler por período'
    },
    {
      nome: 'extrair_historico_wpp',
      cobre: 'extrair o histórico da conversa já localizada',
      requer: 'conversa aberta por nome ou telefone',
      fonte: conversas,
      oferecer_ao_usuario: false,
      nao_cobre: 'listar conversas ou pacientes sem contato identificado'
    },
    {
      nome: 'ler_janela_conversa',
      cobre: 'relê um trecho do histórico já extraído',
      requer: 'histórico em cache',
      fonte: conversas,
      oferecer_ao_usuario: false,
      nao_cobre: 'buscar novas conversas ou dados fora do cache'
    },
    {
      nome: 'consultar_notas_paciente',
      cobre: 'consultar notas de um paciente nomeado',
      requer: 'nome do paciente informado pelo contratante ou pelo contexto',
      fonte: notas,
      oferecer_ao_usuario: false,
      nao_cobre: 'listar todas as notas, contar notas por dia/período ou descobrir pacientes'
    }
  ] as const;
  const algumaReal = conversas === 'real' || notas === 'real';
  const partes: string[] = [];
  partes.push(conversas === 'real'
    ? 'Conversas: leitura real, só de contato identificado dentro do escopo autorizado.'
    : 'Conversas: leitura disponível depois que a pessoa conectar o WhatsApp dela no onboarding; antes da conexão, só dados simulados de teste.');
  partes.push(notas === 'real' ? 'Notas: leitura real.' : 'Notas: leitura real desligada nesta instância (ligável pelo responsável); sem contagem por dia/período.');
  partes.push('Agenda: sem fonte nesta versão.');
  partes.push('Emissão de nota: somente em homologação. Homologação é só da emissão e não limita a leitura.');
  const fontes = {
    modo: algumaReal ? 'por_fonte' : 'homologacao_simulada',
    real_disponivel: algumaReal,
    conversas: { fonte: conversas },
    notas: { fonte: notas },
    agenda: { fonte: 'sem_fonte' },
    emissao: 'homologacao',
    regra: `O QUE O NOTO PODE FAZER AGORA, sem restrição: conversar de forma natural, conduzir o onboarding passo a passo (cadastro, nome e tratamento, links seguros de agenda, certificado e profissionais), lembrar do que a pessoa conta, anotar combinados e agendar lembretes e retornos, apagar o que ela pedir para esquecer e mostrar o painel de memória e retornos. Não ter o certificado A1 ainda e estar em homologação NÃO impede nada disso: só impede EMITIR nota real. A emissão de nota é o único bloqueio (por enquanto só em homologação), e só se fala dela quando a pessoa pede nota ou pergunta. ${partes.join(' ')} Fonte simulada pode exercitar o harness, mas não sustenta oferta, promessa ou resposta operacional como se houvesse fonte real. Cada fonte vale só no que declara.`
  } as const;
  const limite = algumaReal
    ? `O QUE O NOTO PODE FAZER AGORA, sem restrição: conversar de forma natural, conduzir o onboarding passo a passo (cadastro, nome e tratamento, links seguros de agenda, certificado e profissionais), lembrar do que a pessoa conta, anotar combinados e agendar lembretes e retornos, apagar o que ela pedir para esquecer e mostrar o painel de memória e retornos. Não ter o certificado A1 ainda e estar em homologação NÃO impede nada disso: só impede EMITIR nota real. A emissão de nota é o único bloqueio (por enquanto só em homologação), e só se fala dela quando a pessoa pede nota ou pergunta. ${partes.join(' ')} Não existe ferramenta para listar ou contar notas por dia/período, nem para descobrir pacientes sem nome ou contato identificado. Ferramentas ausentes desta lista não executam como subtarefas. Conexão, quando habilitada em portas_onboarding, é executada separadamente pelo sistema. Informe o que a fonte não cobre sem prometer envio, conclusão ou prazo, sem pedir nova confirmação para a mesma ação e sem oferecer uma consulta simulada ou mais estreita como se respondesse o pedido original.`
    : LIMITE_RUNTIME_SIMULADO;
  return { fontes_dominio: fontes, tools_executaveis: tools, ofertas_ao_usuario: [] as string[], limite };
}

/** Escopo operacional real de cada porta (padrão simulado), para o modelo não transformar uma consulta pontual em listagem inexistente. */
export const ESCOPO_TOOLS_EXECUTAVEIS_HARNESS = montarCapacidadesRuntime().tools_executaveis;
export const FONTES_DOMINIO_HARNESS = montarCapacidadesRuntime().fontes_dominio;

export const LIMITE_RUNTIME = LIMITE_RUNTIME_SIMULADO;
export const ORIENTACAO_FISCAL_SEM_FONTE_REAL = 'Responda ao que a pessoa disse AGORA. Só se ela pediu para consultar, listar, emitir ou enviar nota: diga em linguagem simples que isso ainda não dá para fazer por aqui, sem citar motivo técnico, configuração, ambiente, instância ou escopo, sem confundir emitir/enviar com consultar, e sem oferecer consulta por paciente nem consulta simulada. Se ela só avisou, comentou, combinou um horário ou agradeceu, responda curto ao que disse e não repita a limitação já dita.';

export const CAPACIDADES_RUNTIME_HARNESS = montarCapacidadesRuntime();
export type CapacidadesRuntime = ReturnType<typeof montarCapacidadesRuntime>;
