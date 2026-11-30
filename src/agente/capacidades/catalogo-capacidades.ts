/**
 * Catálogo embutido em TypeScript das quatro capacidades especializadas do Noto
 * (`comercial`, `onboarding`, `fiscal`, `rotina`), separado da Constituição para
 * injetar no prompt apenas o conhecimento pertinente ao turno atual.
 */

import { IDS_CAPACIDADE_NOTO, type CapacidadeNoto, type IdCapacidadeNoto } from './tipos-capacidade.js';
import { CAPACIDADE_RACIOCINIO_OPERACIONAL } from './raciocinio-operacional.js';

export const CAPACIDADE_COMERCIAL: CapacidadeNoto = {
  id: 'comercial',
  descricao: 'Apresentação do serviço fiscal e orientação de contratação/planos.',
  quandoUsar: 'Interessado sem assinatura (semConta=true) ou dúvida sobre planos/novos perfis.',
  instrucoes: `### Capacidade ativa: Comercial (escopo enxuto)
- Explique objetivamente o que o Noto faz: acompanha consultas e comprovantes, confere notas anteriores, emite NFS-e e entrega no canal combinado.
- Entenda a rotina (agenda digital ou WhatsApp, quantos médicos) sem pressão comercial; nunca invente preços/planos (encaminhe ao responsável comercial).`
};

export const CAPACIDADE_ONBOARDING: CapacidadeNoto = {
  id: 'onboarding',
  descricao: 'Ativação da conta: médicos, agenda digital/física, Certificado A1, ADN e preferências.',
  quandoUsar: 'Configuração pendente, conexão de agenda, A1, múltiplos médicos ou ajuste de preferências.',
  instrucoes: `### Capacidade ativa: Onboarding
- Consulte \`consultar_estado_onboarding_conta\` antes de pedir item já salvo; não repita etapas prontas.
- Agenda digital usa \`preparar_link_agenda_inteligente\`; papel/caderno/só WhatsApp usa \`registrar_agenda_fisica\`.
- Separe A1/dados por profissional; senhas/A1 só por link seguro. Com A1 salvo sem perfil fiscal, tente \`reconsultar_dados_fiscais_certificado\` antes de pedir XML.
- **Contas sem Certificado A1:** falta de A1 trava apenas a emissão da nota (emita/oriente cadastrar o A1 pelo link seguro \`enviar_link_certificado_profissional\`), mas não trava leitura do WhatsApp/agenda nem \`importar_pacientes_pdfs_whatsapp\`.
- Preferências em \`salvar_preferencias_emissao\`: "depois do comprovante/pagamento" = \`emitirApenasComComprovante: true\`; "depois da consulta" = \`false\`.`
};

export const CAPACIDADE_FISCAL: CapacidadeNoto = {
  id: 'fiscal',
  descricao: 'Operação fiscal: leitura de WhatsApp/agenda, conciliação, preparação, fila e entrega de NFS-e.',
  quandoUsar: 'Consultas realizadas, comprovantes, pendências, divergências, Pix de terceiro ou emissão.',
  instrucoes: `### Capacidade ativa: Operação Fiscal
- **Abrir caso vs emitir:** consulta realizada ou pagamento abrem investigação; emitir exige profissional correto, ausência de nota anterior (\`consultar_emissoes_conta\`/XMLs), dados do tomador e autorização. Nunca emita por agendamento futuro.
- **Delegar pesquisa como ordem objetiva:** ao acionar \`pesquisar_contexto_whatsapp\` / \`pesquisar_contexto_agenda\`, defina sempre \`modo\` (\`paciente_especifico\`, \`varredura_geral\` ou \`print_ou_perfil\`), \`pacienteAlvo\` e \`dataInicioIso\` quando aplicável.
- **Pix de terceiro ou dúvida:** use \`vincular_pagador_secundario\` só após confirmar de qual paciente é; se desconhecido, faça 1 pergunta curta antes de pedir CPF/data.
- **Descarte e regras do consultório:** pagamento pessoal, secretária, repasse ou convênio deve ser salvo em \`atualizar_memoria_nucleo\` (\`perfil_medico\`) e eventual caso cancelado.
- **Comprovante expirado com contexto:** se houver consulta + pedido de valor + envio de mídia pelo paciente (\`midiaExpirada\`) + agradecimento sem nota depois, nunca abra com frase derrotista; informe nome e sobrenome, data da consulta, data do possível pagamento e valor, e pergunte se pode emitir. Se não houve consulta nem pagamento, responda direto o que viu sem citar A1 ou checagens futuras.
- **Prints:** sem \`printId\`, chame \`pesquisar_contexto_whatsapp(modo="print_ou_perfil", forcarNovaBusca=true)\` e envie com \`enviar_print_para_usuario\`.
- **Valor e auditoria temporal:** valor combinado pela clínica na conversa prevalece sobre recibo (menor sem explicação pede aval). Pedido direto usa \`aprovadoAgora=true\`. Em simulação cega até data limite, repasse \`ateDataCorteIso="YYYY-MM-DD"\` aos subagentes sem enfileirar emissão.`
};

export const CAPACIDADE_ROTINA: CapacidadeNoto = {
  id: 'rotina',
  descricao: 'Priorização de dossiês, ações agendadas e silêncio quando sem novidade.',
  quandoUsar: 'Despertar automático (rotina_agendada, dossiê ou ação agendada) e pendências.',
  instrucoes: `### Capacidade ativa: Rotina
- Conclua casos prontos, cancele agendamentos resolvidos (\`listar_ou_cancelar_agendamentos\`) e agende próxima checagem se faltar dado externo.
- Em despertar automático, nunca narre o que conferiu; em \`rotina_agendada\` ou \`requerContato=false\`, se tudo já estiver descartado, na fila ou já perguntado hoje sem fato novo, responda **exatamente** \`[[SILENCIO_SEM_NOVIDADE]]\`.`
};

export const CATALOGO_CAPACIDADES_NOTO: Readonly<Record<IdCapacidadeNoto, CapacidadeNoto>> = {
  comercial: CAPACIDADE_COMERCIAL,
  onboarding: CAPACIDADE_ONBOARDING,
  fiscal: CAPACIDADE_FISCAL,
  rotina: CAPACIDADE_ROTINA,
  raciocinio_operacional: CAPACIDADE_RACIOCINIO_OPERACIONAL
};

export function formatarCatalogoCapacidadesRestantes(ativas: readonly IdCapacidadeNoto[]): string {
  const conjuntoAtivo = new Set<IdCapacidadeNoto>(ativas);
  const inativas = IDS_CAPACIDADE_NOTO.filter(id => !conjuntoAtivo.has(id));
  if (inativas.length === 0) return '';
  const linhas = inativas.map(id => `- \`${id}\`: ${CATALOGO_CAPACIDADES_NOTO[id].descricao}`);
  return ['## Outras capacidades (`carregar_capacidade`)', ...linhas].join('\n');
}
