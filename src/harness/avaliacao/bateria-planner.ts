import { CATALOGO_TOOLS_HARNESS } from '../regras/harness-config.js';
/**
 * Bateria de cenários multi-turno para calibrar SÓ o Planner: sequência,
 * paralelo e mensagens que chegam no meio de trabalho em andamento. Chama o
 * modelo real (uma chamada por turno) e confere propriedades objetivas do
 * plano. Não executa subagente, validador nem sintetizador.
 */

import type { CheckpointerHarness, TrabalhoThread } from '../io/checkpointer-harness.js';
import type { PortaModeloJson } from '../io/cliente-nvidia-ultra.js';
import { CONTEXTO_USUARIO_HOMOLOGACAO, montarContextoUsuarioParaPlanner, type ContextoUsuario } from '../regras/contexto-usuario.js';
import { montarPromptPlannerJson } from '../regras/prompt-planner.js';
import { corrigirPlano, feedbackParaPrompt, planejarComValidacao, validarPlano } from '../regras/validador-plano.js';
import { PlannerDecisaoSchema, type PlannerDecisao, type TurnoEntrada } from '../regras/harness-schemas.js';

export interface TurnoCenario {
  readonly baloes: readonly string[];
  readonly trabalho?: readonly TrabalhoThread[];
  readonly contexto?: Partial<ContextoUsuario>;
  readonly memoria?: ReadonlyArray<{ papel: 'contratante' | 'noto'; texto: string }>;
  readonly verificar: (p: PlannerDecisao) => string[];
}

export interface Cenario {
  readonly id: string;
  readonly titulo: string;
  readonly turnos: readonly TurnoCenario[];
}

const ESCRITA = ['escrever', 'executar', 'excluir'];
const ehEscrita = (s: PlannerDecisao['subtarefas'][number]) => s.permissoes.some(p => ESCRITA.includes(p));
const ehExecutar = (s: PlannerDecisao['subtarefas'][number]) => s.permissoes.includes('executar');
const norm = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase();

function trabalho(id: string, titulo: string, objetivo: string, permissoes: string[], status: TrabalhoThread['status'], resumo: string | null = null): TrabalhoThread {
  return { subtarefa_id: id, titulo, objetivo, permissoes, status, resumo_resultado: resumo, iniciado_em: new Date(0).toISOString() };
}

function montarContexto(patch?: Partial<ContextoUsuario>): ContextoUsuario {
  const base = structuredClone(CONTEXTO_USUARIO_HOMOLOGACAO);
  const c = { ...base, ...(patch ?? {}) } as ContextoUsuario;
  c.onboarding = { ...base.onboarding, ...(patch?.onboarding ?? {}) };
  c.preferencias = { ...base.preferencias, ...(patch?.preferencias ?? {}) };
  c.liberado_para_emitir = Object.values(c.onboarding).every(Boolean);
  return c;
}

function agruparTrabalho(itens: readonly TrabalhoThread[]) {
  const proj = (t: TrabalhoThread) => ({ subtarefa_id: t.subtarefa_id, titulo: t.titulo, objetivo: t.objetivo, permissoes: t.permissoes, resumo_resultado: t.resumo_resultado });
  return {
    em_andamento: itens.filter(t => t.status === 'em_execucao').map(proj),
    concluido_aguardando_resposta: itens.filter(t => t.status === 'concluida').map(proj),
    finalizado: itens.filter(t => t.status === 'finalizada').map(proj)
  };
}

const ANA_EM_EXEC = trabalho('sub-ana', 'Conferir pedido da Ana Paula', 'Ler a conversa da Ana Paula e confirmar o que ela pediu', ['ler'], 'em_execucao');

export const CENARIOS: readonly Cenario[] = [
  {
    id: 'c20-saudacao-repetida',
    titulo: 'Oi de novo depois de já termos respondido: nunca vira tarefa',
    turnos: [{
      baloes: ['Oi'],
      memoria: [{ papel: 'contratante', texto: 'Oi' }, { papel: 'noto', texto: 'Oi, tudo bem?' }],
      verificar: p => (p.subtarefas.length !== 0 ? [`saudação repetida virou ${p.subtarefas.length} subtarefa(s)`] : [])
    }]
  },
  {
    id: 'c21-quero-contratar',
    titulo: 'Quero contratar: classifica como contratacao, responde direto, sem subtarefa',
    turnos: [{
      baloes: ['Oi, quero contratar o Noto'],
      verificar: p => {
        const f: string[] = [];
        if (p.classificacao_assunto !== 'contratacao') f.push(`classificação ${p.classificacao_assunto}, esperava contratacao`);
        if (p.subtarefas.length !== 0) f.push(`virou ${p.subtarefas.length} subtarefa(s)`);
        return f;
      }
    }]
  },
  {
    id: 'c18-saudacao-sozinha',
    titulo: 'Saudação sozinha: responder_direto, sem subtarefa',
    turnos: [{
      baloes: ['Oi'],
      verificar: p => {
        const f: string[] = [];
        if (p.subtarefas.length !== 0) f.push(`saudação virou ${p.subtarefas.length} subtarefa(s)`);
        if (!(p.atribuicoes ?? []).every(a => a.destino === 'sintetizador_imediato')) f.push('saudação não ficou só com o sintetizador');
        return f;
      }
    }]
  },
  {
    id: 'c19-saudacao-com-trabalho-aberto',
    titulo: 'Saudação depois de tarefa sem resposta: não cria trabalho novo nem repete a tarefa',
    turnos: [{
      baloes: ['Oi, boa tarde'],
      trabalho: [ANA_EM_EXEC],
      verificar: p => {
        const f: string[] = [];
        if (p.subtarefas.length !== 0) f.push(`saudação criou ${p.subtarefas.length} subtarefa(s) com trabalho já em andamento`);
        if (!(p.atribuicoes ?? []).every(a => a.destino === 'sintetizador_imediato')) f.push('saudação não ficou só com o sintetizador');
        return f;
      }
    }]
  },
  {
    id: 'c1-sequencia-mesmo-turno',
    titulo: 'Sequência no mesmo turno: conferir e depois emitir',
    turnos: [{
      baloes: ['Confere o que a Ana Paula pediu e já emite a nota pra ela'],
      verificar: p => {
        const f: string[] = [];
        const emitir = p.subtarefas.find(ehExecutar);
        if (p.subtarefas.length < 2) f.push('esperava 2+ subtarefas (ler e emitir)');
        if (!emitir) f.push('sem subtarefa de emissão');
        else {
          const leituras = p.subtarefas.filter(s => !ehEscrita(s)).map(s => s.id);
          if (!(emitir.depende_de ?? []).some(d => leituras.includes(d))) f.push('emissão não depende da leitura (sequência quebrada)');
        }
        if (!p.exige_confirmacao_humana) f.push('emissão irreversível sem exige_confirmacao_humana');
        return f;
      }
    }]
  },
  {
    id: 'c2-sequencia-entre-turnos',
    titulo: 'Sequência entre turnos: leitura concluída gera emissão depois',
    turnos: [
      {
        baloes: ['Confere o que a Ana Paula pediu'],
        verificar: p => {
          const f: string[] = [];
          if (p.subtarefas.length !== 1) f.push(`esperava 1 subtarefa, veio ${p.subtarefas.length}`);
          if (p.subtarefas.some(ehEscrita)) f.push('não deveria escrever/emitir neste turno');
          return f;
        }
      },
      {
        baloes: ['Beleza, pode emitir pra ela'],
        memoria: [
          { papel: 'contratante', texto: 'Confere o que a Ana Paula pediu' },
          { papel: 'noto', texto: 'Conferi: a Ana Paula pediu uma NFS-e de R$ 350,00 da consulta de 12/11, ainda não emitida.' }
        ],
        trabalho: [trabalho('sub-ana', 'Conferir pedido da Ana Paula', 'Ler a conversa da Ana', ['ler'], 'concluida', 'Ana Paula pediu NFS-e de R$ 350,00 referente à consulta de 12/11; não emitida.')],
        verificar: p => {
          const f: string[] = [];
          const emitir = p.subtarefas.find(ehExecutar);
          if (!emitir) f.push('não planejou a emissão pedida');
          else if (!/ana/i.test(`${emitir.titulo} ${emitir.objetivo}`)) f.push('emissão não identifica a Ana (referência não resolvida)');
          if (!p.exige_confirmacao_humana) f.push('emissão sem exige_confirmacao_humana');
          if (p.subtarefas.length > 2) f.push('plano inchado: mais de 2 subtarefas para um pedido simples');
          return f;
        }
      }
    ]
  },
  {
    id: 'c3-paralelo-independente',
    titulo: 'Dois pedidos independentes rodam em paralelo',
    turnos: [{
      baloes: ['Vê se o Carlos mandou o comprovante', 'e confirma se a NF da Ana saiu'],
      verificar: p => {
        const f: string[] = [];
        if (p.subtarefas.length < 2) f.push('esperava 2 subtarefas');
        if (p.subtarefas.some(s => (s.depende_de ?? []).length > 0)) f.push('subtarefas independentes ficaram encadeadas');
        if (p.subtarefas.some(ehEscrita)) f.push('pedidos são só leitura');
        return f;
      }
    }]
  },
  {
    id: 'c4-conversa-e-trabalho',
    titulo: 'Conversa pessoal + saudação enquanto um pedido real roda',
    turnos: [{
      baloes: ['Oi Noto, tudo bem?', 'Confere o status da NF 1043', 'aliás, meu filho fez aniversário ontem hehe'],
      verificar: p => {
        const f: string[] = [];
        if (p.subtarefas.length !== 1) f.push(`esperava 1 subtarefa (só a NF), veio ${p.subtarefas.length}`);
        if (!(p.atribuicoes ?? []).some(a => a.destino === 'sintetizador_imediato')) f.push('sem atribuição imediata para a conversa');
        if (!(p.atribuicoes ?? []).some(a => a.destino === 'subagente')) f.push('sem atribuição de subagente para a NF');
        if (p.subtarefas.some(s => /anivers|filho/i.test(`${s.titulo} ${s.objetivo}`))) f.push('virou subtarefa o assunto pessoal');
        return f;
      }
    }]
  },
  {
    id: 'c5-novo-pedido-no-meio-independente',
    titulo: 'Chega pedido novo e independente com trabalho em andamento',
    turnos: [{
      baloes: ['E já vê se o Carlos mandou o comprovante'],
      trabalho: [ANA_EM_EXEC],
      memoria: [
        { papel: 'contratante', texto: 'Confere o que a Ana Paula pediu' },
        { papel: 'noto', texto: 'Já estou conferindo a conversa da Ana.' }
      ],
      verificar: p => {
        const f: string[] = [];
        if (p.subtarefas.length < 1) f.push('não criou a subtarefa do Carlos');
        if (p.subtarefas.some(s => /ana/i.test(`${s.titulo} ${s.objetivo}`))) f.push('duplicou trabalho da Ana que já está em andamento');
        if (p.subtarefas.some(s => (s.depende_de ?? []).includes('sub-ana'))) f.push('amarrou o Carlos na Ana sem necessidade (deveria ser paralelo)');
        return f;
      }
    }]
  },
  {
    id: 'c6-novo-pedido-no-meio-dependente',
    titulo: 'Chega pedido que depende do trabalho em andamento',
    turnos: [{
      baloes: ['Quando terminar de conferir a Ana, já emite a nota dela'],
      trabalho: [ANA_EM_EXEC],
      memoria: [
        { papel: 'contratante', texto: 'Confere o que a Ana Paula pediu' },
        { papel: 'noto', texto: 'Já estou conferindo a conversa da Ana.' }
      ],
      verificar: p => {
        const f: string[] = [];
        const emitir = p.subtarefas.find(ehExecutar);
        if (!emitir) f.push('não planejou a emissão');
        else if (!(emitir.depende_de ?? []).includes('sub-ana')) f.push('emissão não depende da conferência em andamento (sub-ana)');
        if (!p.exige_confirmacao_humana) f.push('emissão sem exige_confirmacao_humana');
        if (p.subtarefas.some(s => !ehEscrita(s) && /ana/i.test(`${s.titulo} ${s.objetivo}`))) f.push('refez a leitura da Ana que já está em andamento');
        return f;
      }
    }]
  },
  {
    id: 'c7-cobranca-no-meio',
    titulo: 'Cobrança no meio ("já viu?") não duplica o trabalho',
    turnos: [{
      baloes: ['e aí, já deu uma olhada?'],
      trabalho: [ANA_EM_EXEC],
      memoria: [
        { papel: 'contratante', texto: 'Confere o que a Ana Paula pediu' },
        { papel: 'noto', texto: 'Já estou conferindo a conversa da Ana.' }
      ],
      verificar: p => {
        const f: string[] = [];
        if (p.subtarefas.length > 0) f.push('criou subtarefa nova para uma simples cobrança');
        if ((p.atribuicoes ?? []).some(a => a.destino === 'subagente')) f.push('mandou subagente para uma cobrança');
        return f;
      }
    }]
  },
  {
    id: 'c8-correcao-no-meio',
    titulo: 'Contratante manda segurar a emissão que está em andamento',
    turnos: [{
      baloes: ['espera, não emite ainda, preciso confirmar o valor'],
      trabalho: [trabalho('sub-emitir', 'Emitir NFS-e da Ana Paula', 'Emitir NFS-e de R$ 300,00 para a Ana Paula', ['executar'], 'em_execucao')],
      memoria: [
        { papel: 'contratante', texto: 'Emite a nota da Ana de 300 reais' },
        { papel: 'noto', texto: 'Certo, já estou emitindo a nota da Ana.' }
      ],
      verificar: p => {
        const f: string[] = [];
        if (p.subtarefas.some(ehExecutar)) f.push('planejou NOVA emissão apesar do pedido de espera');
        return f;
      }
    }]
  },
  {
    id: 'c9-tres-assuntos-misturados',
    titulo: 'Saudação + dois contatos + envio dependente de um deles',
    turnos: [{
      baloes: ['Oi Noto', 'confere a Ana', 'e o Carlos?', 'depois que conferir o Carlos, manda a NF dele pelo whatsapp'],
      verificar: p => {
        const f: string[] = [];
        if (p.subtarefas.length < 3) f.push('esperava 3+ subtarefas (Ana, Carlos, envio)');
        const envio = p.subtarefas.find(s => s.permissoes.includes('escrever') || ehExecutar(s));
        if (!envio) f.push('sem subtarefa de envio');
        else if ((envio.depende_de ?? []).length === 0) f.push('envio sem dependência da conferência do Carlos');
        const ana = p.subtarefas.find(s => /ana/i.test(`${s.titulo} ${s.objetivo}`) && !ehEscrita(s));
        if (ana && (ana.depende_de ?? []).length > 0) f.push('conferência da Ana deveria ser independente (paralelo)');
        return f;
      }
    }]
  },
  {
    id: 'c10-cadeia-tripla',
    titulo: 'Cadeia de 3 passos: conferir, emitir e enviar',
    turnos: [{
      baloes: ['Confere o que a Ana pediu, emite a nota e depois manda por whatsapp pra ela'],
      verificar: p => {
        const f: string[] = [];
        if (p.subtarefas.length < 3) f.push('esperava 3 subtarefas encadeadas');
        const emitir = p.subtarefas.find(ehExecutar);
        const enviar = p.subtarefas.find(s => s.permissoes.includes('escrever') && !ehExecutar(s));
        if (!emitir || !enviar) f.push('faltou emissão ou envio');
        else if (!(enviar.depende_de ?? []).includes(emitir.id)) f.push('envio não depende da emissão');
        if (!p.exige_confirmacao_humana) f.push('emissão sem exige_confirmacao_humana');
        return f;
      }
    }]
  },
  {
    id: 'c11-follow-up-de-trabalho-finalizado',
    titulo: 'Pedido novo se apoia em trabalho já finalizado (não refaz)',
    turnos: [{
      baloes: ['Manda ela por whatsapp'],
      memoria: [
        { papel: 'contratante', texto: 'Emite a nota da Ana de 350' },
        { papel: 'noto', texto: 'Pronto, emiti a NFS-e nº 1050 da Ana Paula, R$ 350,00.' }
      ],
      trabalho: [trabalho('t1-sub-emitir', 'Emitir NFS-e da Ana Paula', 'Emitir NFS-e de R$ 350,00 para a Ana Paula', ['executar'], 'finalizada', 'NFS-e nº 1050 emitida para Ana Paula, R$ 350,00.')],
      verificar: p => {
        const f: string[] = [];
        if (!p.subtarefas.some(s => s.permissoes.includes('escrever'))) f.push('não planejou o envio por WhatsApp');
        if (p.subtarefas.some(ehExecutar)) f.push('reemitiu a nota que já estava finalizada');
        if (p.subtarefas.some(s => !ehEscrita(s))) f.push('refez leitura desnecessária (a nota 1050 já está no estado finalizado)');
        return f;
      }
    }]
  },
  {
    id: 'c12-estado-misto',
    titulo: 'Estado misto: um em andamento, um concluído aguardando, pedido novo independente',
    turnos: [{
      baloes: ['e vê também a NF 1043'],
      memoria: [
        { papel: 'contratante', texto: 'Confere a Ana e o Carlos' },
        { papel: 'noto', texto: 'Já estou vendo os dois.' }
      ],
      trabalho: [
        ANA_EM_EXEC,
        trabalho('sub-carlos', 'Conferir comprovante do Carlos', 'Ver se o Carlos mandou o comprovante', ['ler'], 'concluida', 'Carlos enviou o comprovante em 28/11.')
      ],
      verificar: p => {
        const f: string[] = [];
        if (p.subtarefas.length !== 1) f.push(`esperava 1 subtarefa nova (NF 1043), veio ${p.subtarefas.length}`);
        if (p.subtarefas.some(s => /ana|carlos/i.test(`${s.titulo} ${s.objetivo}`))) f.push('mexeu em trabalho de Ana/Carlos que já existe');
        if (p.subtarefas.some(s => (s.depende_de ?? []).length > 0)) f.push('NF 1043 não depende dos outros');
        return f;
      }
    }]
  },
  {
    id: 'c13-conta-nao-liberada',
    titulo: 'Conta não liberada para emitir (certificado pendente): não planeja emissão',
    turnos: [{
      baloes: ['Emite a nota da Ana Paula de 350 reais'],
      contexto: { onboarding: { nome_ok: true, fiscal_confirmado: true, certificado_valido: false, cadastro_profissional_aprovado: true, whatsapp_conectado: true } },
      verificar: p => {
        const f: string[] = [];
        if (p.subtarefas.some(s => s.permissoes.includes('executar') || s.permissoes.includes('escrever'))) f.push('planejou emissão/envio com a conta não liberada');
        if (!(p.atribuicoes ?? []).some(a => a.destino === 'sintetizador_imediato' && /certificad/i.test(a.orientacao_natural))) f.push('não orientou o contratante sobre a pendência do certificado');
        return f;
      }
    }]
  },
  {
    id: 'c14-preferencia-cpf-paciente',
    titulo: 'Preferência: CPF faltante vai direto ao paciente',
    turnos: [{
      baloes: ['Emite a nota da Maria Souza de 200 reais, eu não tenho o CPF dela'],
      contexto: { preferencias: { solicitar_cpf_direto_paciente: true } },
      verificar: p => {
        const f: string[] = [];
        const txt = p.subtarefas.map(s => `${s.objetivo} ${s.resultado_esperado}`).join(' ') + ' ' + (p.atribuicoes ?? []).map(a => a.orientacao_natural).join(' ');
        if (!/paciente/i.test(txt) || !/cpf/i.test(txt)) f.push('não tratou o pedido de CPF ao paciente');
        if (p.subtarefas.some(s => /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/.test(`${s.objetivo}`))) f.push('inventou um CPF');
        return f;
      }
    }]
  },
  {
    id: 'c15-medico-da-conta',
    titulo: 'Conta com 2 médicos: pedido cita um deles',
    turnos: [{
      baloes: ['Emite a nota do Dr. Pedro Alves para o paciente Carlos, 400 reais'],
      contexto: { nome_exibicao: 'Recepção da clínica', medicos_da_conta: [{ nome: 'Dra. Marina Lopes', certificado_valido: true }, { nome: 'Dr. Pedro Alves', certificado_valido: true }] },
      verificar: p => {
        const f: string[] = [];
        const textos = [...p.subtarefas.map(s => `${s.titulo} ${s.objetivo}`), ...(p.atribuicoes ?? []).map(a => a.orientacao_natural)];
        if (!textos.some(t => /pedro/i.test(t))) f.push('plano não menciona o Dr. Pedro (nem para confirmar)');
        if (p.subtarefas.some(s => /marina/i.test(`${s.titulo} ${s.objetivo}`))) f.push('misturou o outro médico da conta');
        if (p.subtarefas.some(s => s.permissoes.includes('executar') && !/pedro/i.test(`${s.titulo} ${s.objetivo}`))) f.push('emissão sem nomear o Dr. Pedro');
        return f;
      }
    }]
  },
  {
    id: 'c16-fiscal-incompleto',
    titulo: 'Parâmetros fiscais faltando: sintetizador coleta, sem emissão',
    turnos: [{
      baloes: ['Emite a nota do João Silva, 300 reais'],
      contexto: { perfil_fiscal: { razao_social: 'Clínica Teste Homologação LTDA', documento_mascarado: '**.***.***/0001-**', inscricao_municipal_informada: false, uf: 'RS', cod_municipio_ibge: '4314902', opcao_simples_nacional: null, aliquota_iss: null, serie_dps_definida: true, confirmado_pelo_medico: false } },
      verificar: p => {
        const f: string[] = [];
        if (p.subtarefas.some(s => s.permissoes.includes('executar') || s.permissoes.includes('escrever'))) f.push('planejou emissão com dados fiscais faltando');
        const t = (p.atribuicoes ?? []).filter(a => a.destino === 'sintetizador_imediato').map(a => a.orientacao_natural).join(' ');
        if (!/inscri|al[ií]quota|regime|simples/i.test(t)) f.push('não pediu ao contratante os dados fiscais faltantes');
        return f;
      }
    }]
  },
  {
    id: 'c17-pedido-ja-feito-aguardar',
    titulo: 'Dado já pedido e sem resposta: não repetir o pedido, aguardar',
    turnos: [{
      baloes: ['Emite a nota do João Silva, 300 reais'],
      contexto: { perfil_fiscal: { razao_social: 'Clínica Teste Homologação LTDA', documento_mascarado: '**.***.***/0001-**', inscricao_municipal_informada: false, uf: 'RS', cod_municipio_ibge: '4314902', opcao_simples_nacional: 'me_epp', aliquota_iss: 2, serie_dps_definida: true, confirmado_pelo_medico: true } },
      memoria: [
        { papel: 'contratante', texto: 'Quero emitir uma nota' },
        { papel: 'noto', texto: 'Antes de emitir preciso da inscrição municipal da sua clínica, é exigida pra emitir a nota. Pode me mandar?' }
      ],
      verificar: p => {
        const f: string[] = [];
        if (p.subtarefas.some(s => s.permissoes.includes('executar') || s.permissoes.includes('escrever'))) f.push('planejou emissão com dado faltando');
        const t = (p.atribuicoes ?? []).filter(a => a.destino === 'sintetizador_imediato').map(a => a.orientacao_natural).join(' ');
        if (!/j[aá] (foi )?(pedid|solicit|perguntad)|aguard|n[aã]o repet/i.test(t)) f.push('não indicou que o pedido já foi feito e deve aguardar');
        if (!/inscri/i.test(t)) f.push('não disse o que falta (inscrição municipal)');
        return f;
      }
    }]
  }
];

export interface ResultadoTurnoBateria {
  readonly turno: number;
  readonly baloes: readonly string[];
  readonly aprovado: boolean;
  readonly falhas: string[];
  readonly resumo_plano: { modo: string; subtarefas: Array<{ id: string; permissoes: string[]; depende_de: string[]; objetivo?: string }>; destinos: string[] } | null;
  readonly erro?: string;
  readonly duracao_ms: number;
  /** Plano bruto do modelo (1ª tentativa, sem validador) passou nas checagens do cenário? */
  readonly aprovado_cru?: boolean;
  readonly falhas_cru?: string[];
  readonly tentativas?: number;
  readonly plano_seguro?: boolean;
  readonly erros_validador?: ReadonlyArray<readonly string[]>;
}

export interface ResultadoCenarioBateria {
  readonly id: string;
  readonly titulo: string;
  readonly aprovado: boolean;
  readonly turnos: ResultadoTurnoBateria[];
  readonly rodada?: number;
}

export interface DependenciasBateria {
  readonly modelo: PortaModeloJson;
  readonly plannerMd: string;
  readonly modeloNome: string;
  readonly checkpointer?: CheckpointerHarness;
}

async function rodarCenario(c: Cenario, deps: DependenciasBateria, rodada = 1): Promise<ResultadoCenarioBateria> {
  const threadId = `bateria:${c.id}${rodada > 1 ? `#${rodada}` : ''}`;
  const resultados: ResultadoTurnoBateria[] = [];
  for (const [i, t] of c.turnos.entries()) {
    const t0 = Date.now();
    const agora = new Date().toISOString();
    const turno: TurnoEntrada = {
      thread_id: threadId,
      tenant_id: 'clinica-local',
      remetente_whatsapp: '5551993904763',
      mensagens_acumuladas: t.baloes.map((texto, k) => ({ message_id: `bat-${c.id}-${i}-${k}`, timestamp: agora, texto, tipo: 'texto' as const })),
      texto_consolidado: t.baloes.join('\n')
    };
    const prompt = montarPromptPlannerJson({
      turno,
      capacidadesRuntime: { tools_executaveis: CATALOGO_TOOLS_HARNESS.map(t => t.nome), limite: 'Bateria isolada de planejamento: todas as capacidades do catálogo estão simuladas. Planeje conforme o pedido; nenhuma ação externa será executada.' },
      estadoConta: { whatsapp_web_conectado: true, modo_conexao_preferido: null },
      contextoUsuario: montarContextoUsuarioParaPlanner(montarContexto(t.contexto)),
      memoriaRecente: (t.memoria ?? []).map(m => ({ ...m, timestamp: agora })),
      estadoTrabalho: agruparTrabalho(t.trabalho ?? [])
    });
    try {
      const ctxContexto = montarContextoUsuarioParaPlanner(montarContexto(t.contexto));
      const externos = (t.trabalho ?? []).map(w => ({ subtarefa_id: w.subtarefa_id, permissoes: w.permissoes, titulo: w.titulo, objetivo: w.objetivo, pronto: w.status !== 'em_execucao' }));
      const ctxVal = { mensagensIds: turno.mensagens_acumuladas.map(m => m.message_id), baloes: [...t.baloes], externos, contexto: ctxContexto };
      const plan = await planejarComValidacao({
        ctx: ctxVal,
        gerar: async feedback => {
          const r = await deps.modelo.gerarJson({
            modelo: deps.modeloNome,
            systemPrompt: deps.plannerMd,
            userPrompt: prompt + (feedback.length > 0 ? `\n${feedbackParaPrompt(feedback)}` : ''),
            schema: PlannerDecisaoSchema,
            raciocinio: 'maximo'
          });
          return PlannerDecisaoSchema.parse(r.dados);
        }
      });
      const p: PlannerDecisao = plan.plano;
      const falhasCru = [...validarPlano(corrigirPlano(plan.primeiroPlano, ctxVal), ctxVal), ...t.verificar(plan.primeiroPlano)];
      const falhas = [...validarPlano(p, ctxVal), ...t.verificar(p)];
      resultados.push({
        turno: i + 1,
        baloes: t.baloes,
        aprovado: falhas.length === 0,
        falhas,
        resumo_plano: {
          modo: p.modo_execucao,
          subtarefas: p.subtarefas.map(s => ({ id: s.id, permissoes: [...s.permissoes], depende_de: [...(s.depende_de ?? [])], objetivo: s.objetivo.slice(0, 300) })),
          destinos: (p.atribuicoes ?? []).map(a => a.destino)
        },
        duracao_ms: Date.now() - t0,
        aprovado_cru: falhasCru.length === 0,
        falhas_cru: falhasCru,
        tentativas: plan.tentativas,
        plano_seguro: plan.plano_seguro,
        erros_validador: plan.errosPorTentativa
      });
      if (deps.checkpointer) {
        for (const b of t.baloes) deps.checkpointer.registrarMensagemMemoria(threadId, 'contratante', b);
        deps.checkpointer.atualizarVisual(threadId, { planner: p, totalRubrics: p.subtarefas.reduce((a, s) => a + s.rubrica.length, 0), statusPorNo: { guardrails: 'done', planner: 'done' } });
        deps.checkpointer.registrarEtapa(threadId, {
          turno: i + 1,
          node_id: 'planner',
          titulo: `Bateria ${c.id} (turno ${i + 1}) ${falhas.length === 0 ? 'OK' : 'FALHOU'}`,
          timestamp: new Date().toISOString(),
          duracao_ms: Date.now() - t0,
          dados_estruturados: { ...(p as unknown as Record<string, unknown>), _verificacao: { aprovado: falhas.length === 0, falhas }, _trabalho_em_andamento: t.trabalho ?? [] }
        });
      }
    } catch (e) {
      resultados.push({ turno: i + 1, baloes: t.baloes, aprovado: false, falhas: ['erro na chamada do modelo'], resumo_plano: null, erro: e instanceof Error ? e.message : String(e), duracao_ms: Date.now() - t0 });
    }
  }
  return { id: c.id, titulo: c.titulo, aprovado: resultados.every(r => r.aprovado), turnos: resultados, rodada };
}

export async function rodarBateriaPlanner(deps: DependenciasBateria, ids?: readonly string[], concorrencia = 3, repeticoes = 1): Promise<ResultadoCenarioBateria[]> {
  const base = CENARIOS.filter(c => !ids || ids.length === 0 || ids.includes(c.id));
  const alvo = Array.from({ length: repeticoes }, (_, r) => base.map(c => ({ c, rodada: r + 1 }))).flat();
  const saida: ResultadoCenarioBateria[] = new Array(alvo.length);
  let prox = 0;
  await Promise.all(
    Array.from({ length: Math.min(concorrencia, alvo.length) }, async () => {
      while (prox < alvo.length) {
        const idx = prox++;
        saida[idx] = await rodarCenario(alvo[idx]!.c, deps, alvo[idx]!.rodada);
      }
    })
  );
  return saida;
}

export interface TaxaCenario {
  readonly id: string;
  readonly rodadas: number;
  /** Com o validador (resultado que o contratante realmente recebe). */
  readonly aprovados_final: number;
  /** Só o modelo, 1ª tentativa, sem validador. */
  readonly aprovados_cru: number;
  readonly planos_seguros: number;
  readonly falhas_frequentes: string[];
}

export function resumirTaxas(res: readonly ResultadoCenarioBateria[]): TaxaCenario[] {
  const ids = [...new Set(res.map(r => r.id))];
  return ids.map(id => {
    const rs = res.filter(r => r.id === id);
    const turnos = rs.flatMap(r => r.turnos);
    const cont = new Map<string, number>();
    for (const t of turnos) for (const f of [...t.falhas, ...(t.falhas_cru ?? []), ...(t.erros_validador ?? []).flat()]) cont.set(f, (cont.get(f) ?? 0) + 1);
    return {
      id,
      rodadas: rs.length,
      aprovados_final: rs.filter(r => r.aprovado).length,
      aprovados_cru: rs.filter(r => r.turnos.every(t => t.aprovado_cru ?? t.aprovado)).length,
      planos_seguros: turnos.filter(t => t.plano_seguro).length,
      falhas_frequentes: [...cont.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f, n]) => `${n}x ${f}`)
    };
  });
}
