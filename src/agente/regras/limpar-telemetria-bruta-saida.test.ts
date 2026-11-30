import assert from 'node:assert/strict';
import test from 'node:test';
import { limparTelemetriaBrutaSaida } from './limpar-telemetria-bruta-saida.js';

test('remove contagens volumétricas e enumeração de onboarding quando o usuário só perguntou pendência ou "??"', () => {
  const bruto1 = 'As notas em andamento vazia, 1.519 notas já emitidas nas notas já emitidas. Não tem pendência nenhuma. Quer checar alguém específico?';
  const limpo1 = limparTelemetriaBrutaSaida(bruto1, { mensagemUsuario: 'Tem pendência.' });
  assert.doesNotMatch(limpo1, /1\.519|vazia/i);
  assert.match(limpo1, /Olha, vi aqui que não tem nenhuma pendência\./i);

  const bruto2 = 'As notas em andamento vazia (0 casos pendentes), ADN com 1.519 notas já emitidas, as 10 mais recentes são de 13/10/2026 (competência setembro/outubro). Não tem nenhuma nota travada nem pendência fiscal nova. O que ainda falta no onboarding são as preferências de emissão (comprovante, aprovação, envio, CPF) e o certificado A1.';
  const limpo2 = limparTelemetriaBrutaSaida(bruto2, { mensagemUsuario: '??' });
  assert.doesNotMatch(limpo2, /1\.519|0 casos pendentes|10 mais recentes|setembro\/outubro|onboarding|\(comprovante, aprovação, envio, CPF\)|certificado A1/i);
  assert.match(limpo2, /Não tem nenhuma nota travada nem pendência fiscal nova/i);

  const bruto3 = 'As notas em si não têm pendência nenhuma: não tem nenhuma nota pendente, 1.519 já emitidas, conferência completa.';
  const limpo3 = limparTelemetriaBrutaSaida(bruto3, { mensagemUsuario: 'Ficou pendência' });
  assert.doesNotMatch(limpo3, /1\.519|já emitidas|conferência completa/i);
  assert.match(limpo3, /não tem nenhuma nota pendente/i);

  const bruto4 = 'As 1.519 notas estão todas em dia e não apareceu nenhum atendimento novo.';
  const limpo4 = limparTelemetriaBrutaSaida(bruto4, { mensagemUsuario: 'Ficou pendência?' });
  assert.match(limpo4, /^As notas estão todas em dia/);
});

test('preserva contagem histórica quando o usuário pergunta explicitamente quantas notas foram emitidas', () => {
  const texto = 'Você tem 1.519 notas já emitidas no histórico. Quer conferir algum paciente específico?';
  const limpo = limparTelemetriaBrutaSaida(texto, { mensagemUsuario: 'Quantas notas já foram emitidas no total?' });
  assert.match(limpo, /1\.519 notas já emitidas/);
});
