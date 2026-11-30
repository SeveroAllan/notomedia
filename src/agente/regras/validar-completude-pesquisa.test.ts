import test from 'node:test';
import assert from 'node:assert/strict';
import {
  avaliarCompletudeDossie,
  respostaRespeitaCompletudePesquisa
} from './validar-completude-pesquisa.js';
import { PROXIMA_ACAO_NENHUMA, type DossiePesquisaWhatsapp } from '../subagentes/contratos-pesquisa.js';

const baseDossie: DossiePesquisaWhatsapp = {
  ok: true,
  emAndamentoSegundoPlano: false,
  resumoExecutivo: 'Conferência concluída.',
  casos: [],
  printsCapturados: [],
  oportunidadesRelacionadas: [],
  proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
};

test('classifica busca interrompida quando ok=false ou interrompida=true', () => {
  const av = avaliarCompletudeDossie({ ...baseDossie, ok: false }, { interrompida: true });
  assert.equal(av.completude, 'interrompida');
});

test('impede afirmar "não encontrei mensagens" quando a busca foi interrompida', () => {
  const r = respostaRespeitaCompletudePesquisa(
    'Não encontrei mensagens da Bruna entre 20/09 e 01/10.',
    'interrompida'
  );
  assert.equal(r.ok, false);
});

test('permite resposta honesta qualificada quando a busca foi interrompida', () => {
  const r = respostaRespeitaCompletudePesquisa(
    'Não consegui carregar todo o histórico da Bruna agora, então não posso afirmar se há mensagens nesse período.',
    'interrompida'
  );
  assert.equal(r.ok, true);
});
