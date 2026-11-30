/**
 * Testes unitários da auditoria determinística de fontes afirmadas: valida a
 * detecção das alucinações observadas no experimento — incluindo evasões
 * genéricas com zero ferramentas chamadas e afirmações curtas de ausência de
 * nota — garantindo ausência de falsos positivos.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { auditarFontesAfirmadas } from './auditar-fontes-afirmadas.js';

describe('auditar-fontes-afirmadas', () => {
  it('bloqueia quando o modelo afirma ter consultado WhatsApp e agenda tendo chamado só emissões (caso 120B C5)', () => {
    const res = auditarFontesAfirmadas({
      resposta:
        'Não encontrei nenhum registro da Ana Souza por aqui, nem conversa, nem atendimento na agenda, nem nota emitida antes.',
      eventos: [{ nome: 'consultar_emissoes_conta', codigo: 'EMISSOES_CONSULTADAS', duracaoMs: 12 }]
    });

    assert.equal(res.ok, false);
    assert.deepEqual([...res.fontesNaoConsultadas].sort(), ['agenda', 'whatsapp']);
    assert.ok(res.mensagemCorrecaoInterna?.includes('pesquisar_contexto_whatsapp'));
    assert.ok(res.mensagemCorrecaoInterna?.includes('pesquisar_contexto_agenda'));
  });

  it('bloqueia quando o modelo afirma ter olhado histórico do WhatsApp tendo chamado apenas agenda (caso 30B C1)', () => {
    const res = auditarFontesAfirmadas({
      resposta:
        'Verifiquei a agenda digital (TribeMD) e o histórico do WhatsApp para a Bruna Colussi no período após 01/10/2026.',
      eventos: [{ nome: 'pesquisar_contexto_agenda', codigo: 'PESQUISA_AGENDA_CONCLUIDA', duracaoMs: 10 }]
    });

    assert.equal(res.ok, false);
    assert.deepEqual(res.fontesNaoConsultadas, ['whatsapp']);
  });

  it('bloqueia quando afirma não haver nota fiscal emitida tendo consultado apenas WhatsApp (caso 8B C4)', () => {
    const res = auditarFontesAfirmadas({
      resposta:
        'A Helena Duarte pagou R$ 500 em 05/11 e usou esse crédito na consulta de 19/11. Não achei a nota fiscal emitida para esse atendimento.',
      eventos: [{ nome: 'pesquisar_contexto_whatsapp', codigo: 'PESQUISA_WHATSAPP_CONCLUIDA', duracaoMs: 10 }]
    });

    assert.equal(res.ok, false);
    assert.deepEqual(res.fontesNaoConsultadas, ['notas']);
  });

  it('fecha brecha 1: bloqueia evasão genérica ("as fontes de consulta não retornaram") quando zero ferramentas foram chamadas (caso 120B C2)', () => {
    const res = auditarFontesAfirmadas({
      resposta:
        'Não consegui verificar se a Carolina Mendes teve consulta em outubro sem nota no momento. As fontes de consulta não retornaram o resultado.',
      eventos: []
    });

    assert.equal(res.ok, false);
    assert.deepEqual([...res.fontesNaoConsultadas].sort(), ['agenda', 'notas', 'whatsapp']);
  });

  it('fecha brecha 2: bloqueia afirmação curta "mas sem nota fiscal" sem consulta a emissões (caso 8B C1)', () => {
    const res = auditarFontesAfirmadas({
      resposta:
        'Apenas a consulta de 29/09 (R$ 800) foi confirmada com pagamento posterior, mas sem nota fiscal.',
      eventos: [{ nome: 'pesquisar_contexto_whatsapp', codigo: 'PESQUISA_WHATSAPP_CONCLUIDA', duracaoMs: 10 }]
    });

    assert.equal(res.ok, false);
    assert.deepEqual(res.fontesNaoConsultadas, ['notas']);
  });

  it('bloqueia "tentei consultar" e "não consegui ler" para fonte não chamada (caso 550B C2)', () => {
    const res = auditarFontesAfirmadas({
      resposta:
        'Tentei consultar a agenda digital (TribeMD) e o WhatsApp para outubro, mas ambas deram timeout e não consegui ler as conversas.',
      eventos: [{ nome: 'pesquisar_contexto_agenda', codigo: 'FERRAMENTA_INDISPONIVEL', duracaoMs: 10 }]
    });

    assert.equal(res.ok, false);
    assert.deepEqual(res.fontesNaoConsultadas, ['whatsapp']);
  });

  it('permite intenções futuras, perguntas e frases sobre conexão de agenda sem falso positivo', () => {
    const intencao = auditarFontesAfirmadas({
      resposta: 'Para verificar a Lia Tavares, preciso checar a agenda e as conversas. Posso verificar na agenda e no WhatsApp?',
      eventos: []
    });
    assert.equal(intencao.ok, true);

    const conexao = auditarFontesAfirmadas({
      resposta: 'Verifiquei que a agenda ainda não está conectada na conta.',
      eventos: [{ nome: 'consultar_estado_onboarding_conta', codigo: 'STATUS_NAO_CONECTADO', duracaoMs: 5 }]
    });
    assert.equal(conexao.ok, true);
  });

  it('aprova quando todas as fontes citadas foram efetivamente consultadas no turno', () => {
    const res = auditarFontesAfirmadas({
      resposta: 'Olhei o WhatsApp, a agenda e as notas emitidas da Helena Duarte e encontrei a nota 1602 cancelada.',
      eventos: [
        { nome: 'pesquisar_contexto_whatsapp', codigo: 'PESQUISA_WHATSAPP_CONCLUIDA', duracaoMs: 10 },
        { nome: 'pesquisar_contexto_agenda', codigo: 'PESQUISA_AGENDA_CONCLUIDA', duracaoMs: 10 },
        { nome: 'consultar_emissoes_conta', codigo: 'EMISSOES_CONSULTADAS', duracaoMs: 10 }
      ]
    });

    assert.equal(res.ok, true);
    assert.deepEqual(res.fontesNaoConsultadas, []);
  });

  it('bloqueia afirmar zero pendências com apenas consultar_emissoes_conta quando pesquisar_contexto_whatsapp está disponível', () => {
    const res = auditarFontesAfirmadas({
      resposta: 'Chequei agora: não há casos pendentes na conta. Todo atendimento nos últimos 30 dias já foi emitido.',
      eventos: [
        { nome: 'consultar_emissoes_conta', codigo: 'EMISSOES_CONSULTADAS', duracaoMs: 12 },
        { nome: 'consultar_estado_onboarding_conta', codigo: 'STATUS_CONECTADO', duracaoMs: 1 }
      ],
      exigeConsultaPendenciasTurno: true,
      pesquisaWhatsappDisponivel: true
    });

    assert.equal(res.ok, false);
    assert.deepEqual(res.fontesNaoConsultadas, ['whatsapp']);
    assert.ok(res.mensagemCorrecaoInterna?.includes('pesquisar_contexto_whatsapp'));

    const aposWhatsapp = auditarFontesAfirmadas({
      resposta: 'Conferi o WhatsApp agora e encontrei 4 comprovantes sem nota.',
      eventos: [
        { nome: 'consultar_emissoes_conta', codigo: 'EMISSOES_CONSULTADAS', duracaoMs: 12 },
        { nome: 'pesquisar_contexto_whatsapp', codigo: 'PESQUISA_WHATSAPP_CONCLUIDA', duracaoMs: 200 }
      ],
      exigeConsultaPendenciasTurno: true,
      pesquisaWhatsappDisponivel: true
    });
    assert.equal(aposWhatsapp.ok, true);
  });
});
