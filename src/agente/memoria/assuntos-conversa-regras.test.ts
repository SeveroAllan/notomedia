import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectarEncerramentoExplicitoUsuario,
  ehEstadoAssuntoAtivo,
  filtrarResumosPorAssuntosEncerrados,
  filtrarTurnosPorAssuntosEncerrados,
  formatarAssuntosAbertosParaPrompt,
  selecionarAssuntoParaFollowUp,
  type AssuntoConversaRegistro
} from './assuntos-conversa-regras.js';

function criarAssunto(parcial: Partial<AssuntoConversaRegistro> & { titulo: string; estado: AssuntoConversaRegistro['estado'] }): AssuntoConversaRegistro {
  return {
    contaId: 'c1',
    assuntoChave: parcial.titulo.toLowerCase(),
    categoria: 'assunto_usuario',
    resumoCurto: 'Busca sem resultados na base.',
    followUpsEnviados: 0,
    ultimaMencaoEm: '2026-11-27T15:00:00.000Z',
    atualizadoEm: '2026-11-27T15:00:00.000Z',
    ...parcial
  };
}

test('oculta turnos e resumos de assunto encerrado quando o usuário não menciona o tema agora', () => {
  const encerrado = criarAssunto({
    titulo: 'Nicole Kraemer',
    assuntoChave: 'nicole kraemer',
    estado: 'encerrado_sem_resultado'
  });

  const turnosFiltrados = filtrarTurnosPorAssuntosEncerrados({
    turnos: [
      'Médico: Baixa a nota da Nicole Kraemer',
      'Noto: A busca direta pela Nicole Kraemer não encontrou nada.',
      'Médico: Tem pendências?'
    ],
    mensagemAtual: 'Tem pendências?',
    assuntosEncerrados: [encerrado]
  });
  assert.deepEqual(turnosFiltrados, ['Médico: Tem pendências?']);

  const resumosFiltrados = filtrarResumosPorAssuntosEncerrados({
    resumos: [{
      periodo: '2026-11-26',
      resumo: '[2026-11-26] Médico: Manda o link | [2026-11-26] Médico: Nicole Kraemer | [2026-11-26] Noto: A busca da Nicole Kraemer tá rodando',
      fatosCombinados: ['2026-11-26: Manda o link', '2026-11-26: Nicole Kraemer']
    }],
    mensagemAtual: 'Tem pendências?',
    assuntosEncerrados: [encerrado]
  });
  assert.equal(resumosFiltrados[0]?.resumo, '[2026-11-26] Médico: Manda o link');
  assert.deepEqual(resumosFiltrados[0]?.fatosCombinados, ['2026-11-26: Manda o link']);
});

test('libera o histórico do assunto encerrado assim que o usuário volta a mencioná-lo', () => {
  const encerrado = criarAssunto({
    titulo: 'Nicole Kraemer',
    assuntoChave: 'nicole kraemer',
    estado: 'encerrado_sem_resultado'
  });

  const turnosFiltrados = filtrarTurnosPorAssuntosEncerrados({
    turnos: [
      'Médico: Baixa a nota da Nicole Kraemer',
      'Noto: A busca direta pela Nicole Kraemer não encontrou nada.'
    ],
    mensagemAtual: 'E sobre a Nicole Kraemer, achou algo?',
    assuntosEncerrados: [encerrado]
  });
  assert.equal(turnosFiltrados.length, 2);
});

test('detecta encerramento explícito e formata apenas assuntos ativos no prompt', () => {
  assert.equal(detectarEncerramentoExplicitoUsuario('Pode encerrar esse assunto'), true);
  assert.equal(detectarEncerramentoExplicitoUsuario('deixa pra lá'), true);
  assert.equal(detectarEncerramentoExplicitoUsuario('Tem pendências?'), false);

  const aberto = criarAssunto({ titulo: 'Certificado A1', estado: 'aguardando_usuario', resumoCurto: 'Aguardando envio do certificado.' });
  const encerrado = criarAssunto({ titulo: 'Nicole Kraemer', estado: 'encerrado_sem_resultado' });

  assert.equal(ehEstadoAssuntoAtivo(aberto.estado), true);
  assert.equal(ehEstadoAssuntoAtivo(encerrado.estado), false);

  const bloco = formatarAssuntosAbertosParaPrompt([aberto, encerrado]);
  assert.match(bloco, /Certificado A1/);
  assert.doesNotMatch(bloco, /Nicole Kraemer/);
});

test('seleciona no máximo 1 assunto em aberto do usuário após hiato mínimo e respeita teto de follow-up', () => {
  const agoraMs = Date.parse('2026-11-27T17:00:00.000Z');
  const elegivel = criarAssunto({
    titulo: 'Tokens gratuitos startup',
    estado: 'aguardando_usuario',
    ultimaMencaoEm: '2026-11-27T15:00:00.000Z',
    atualizadoEm: '2026-11-27T15:00:00.000Z',
    followUpsEnviados: 0
  });
  const jaPerguntado = criarAssunto({
    titulo: 'Outro assunto',
    estado: 'aguardando_usuario',
    ultimaMencaoEm: '2026-11-27T14:00:00.000Z',
    atualizadoEm: '2026-11-27T14:00:00.000Z',
    followUpsEnviados: 1
  });
  const tarefaInterna = criarAssunto({
    titulo: 'Varredura background',
    categoria: 'tarefa_interna',
    estado: 'em_tratamento_agente',
    ultimaMencaoEm: '2026-11-27T14:00:00.000Z'
  });

  const escolhido = selecionarAssuntoParaFollowUp({
    assuntos: [jaPerguntado, tarefaInterna, elegivel],
    agoraMs,
    atrasoMinutos: 90
  });
  assert.equal(escolhido?.titulo, 'Tokens gratuitos startup');
});
