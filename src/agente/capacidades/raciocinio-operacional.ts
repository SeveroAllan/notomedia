/**
 * Capacidade (Skill) de Raciocínio Operacional: método enxuto de investigação
 * multi-fonte, validação por descrição/competência fiscal, distinção de
 * remetente e retentativa automática silenciosa em falhas técnicas.
 */

import type { CapacidadeNoto } from './tipos-capacidade.js';

export const CAPACIDADE_RACIOCINIO_OPERACIONAL: CapacidadeNoto = {
  id: 'raciocinio_operacional',
  descricao: 'Método de raciocínio operacional orientado a objetivos, ciclos multi-fonte e validação por evidências.',
  quandoUsar: 'Qualquer investigação, conciliação fiscal, ambiguidade de datas/valores/pacientes ou situação inédita.',
  instrucoes: `### Capacidade ativa: Raciocínio Operacional
1. **Objetivo e turno atual:** identifique se a data pedida refere-se à consulta, pagamento ou emissão, e investigue no turno atual (nunca recicle erro antigo da conversa).
2. **Fontes relevantes:** não chame ferramentas à toa, mas não encerre enquanto faltar fonte pertinente (ex.: WhatsApp sem \`consultar_emissoes_conta({ pacienteNome })\`, que já retorna fila local e notas no ADN; ou emissão sem checar atendimento, valor e homônimos na agenda).
3. **Cruzamento e remetente:** PDF enviado pela \`clinica\` NÃO é comprovante do paciente (pode ser NFS-e ou documento enviado ao paciente). Em notas emitidas (XML/ADN/PDF), leia \`descricaoServico\`, \`informacoesAdicionais\` e \`dataCompetenciaIso\` — data posterior sozinha não prova vínculo.
4. **Incompletude e retentativa automática:** lista vazia com \`buscaCompleta: false\` não prova ausência. Em falha técnica ou busca em andamento, agende retentativa automática (\`agendar_retorno_ou_verificacao\`) sem expor erro técnico nem perguntar "se quiser eu tento de novo".
5. **Síntese verificada:** antes de responder, confirme que todas as afirmações têm evidência real deste turno e separe fato, hipótese e pendência.`
};
