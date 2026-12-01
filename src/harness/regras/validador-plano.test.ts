import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CONTEXTO_USUARIO_HOMOLOGACAO, montarContextoUsuarioParaPlanner } from './contexto-usuario.js';
import type { PlannerDecisao } from './harness-schemas.js';
import { corrigirPlano, planejarComValidacao, validarPlano } from './validador-plano.js';

const sub = (id: string, permissoes: string[], extra: Record<string, unknown> = {}) => ({
  id, titulo: `T ${id}`, papel: 'p', objetivo: `objetivo ${id}`, finalidade: permissoes.includes('executar') ? 'emissao' : 'consulta', permissoes, tools_solicitadas: [], resultado_esperado: 'r',
  rubrica: [{ id: 'r1', criterio: 'c', obrigatorio: true, evidencia_exigida: 'ancora_whatsapp', como_verificar: 'v' }],
  depende_de: [], max_tentativas: 3, ...extra
});
const plano = (subtarefas: unknown[], atribuicoes: unknown[], extra: Record<string, unknown> = {}) =>
  ({ analise_pedido: 'a', classificacao_assunto: 'fiscal_operacional', modo_execucao: 'executar_subtarefas', estrategia: 'e', exige_confirmacao_humana: false, atribuicoes, subtarefas, ...extra }) as unknown as PlannerDecisao;
const atr = (id: string, balao: string, subtarefa_id: string | null = null, destino = subtarefa_id ? 'subagente' : 'text_chat_imediato') =>
  ({ id, mensagens_referentes: [balao], tipo: 'demanda_servico_com_acao', destino, orientacao_natural: 'o', subtarefa_id });
const ctx = (baloes: string[], contexto = montarContextoUsuarioParaPlanner(CONTEXTO_USUARIO_HOMOLOGACAO), externos: never[] = []) => ({ baloes, externos, contexto });

describe('validador-plano', () => {
  it('aprova leitura + emissão dependente e força confirmação humana', () => {
    const c = ctx(['emite a nota da Ana']);
    const p = corrigirPlano(plano([sub('a', ['ler']), sub('b', ['executar'], { depende_de: ['a'], titulo: 'Emitir NFS-e' })], [atr('1', 'emite a nota da Ana', 'a'), atr('2', 'emite a nota da Ana', 'b')]), c);
    assert.equal(p.exige_confirmacao_humana, true);
    assert.deepEqual(validarPlano(p, c), []);
  });
  it('reprova escrita sem leitura, id inexistente e ciclo', () => {
    const c = ctx(['x']);
    assert.ok(validarPlano(plano([sub('b', ['executar'])], [atr('1', 'x', 'b')]), c).some(e => e.includes('sem depender')));
    assert.ok(validarPlano(plano([sub('a', ['ler'], { depende_de: ['zzz'] })], [atr('1', 'x', 'a')]), c).some(e => e.includes('inexistente')));
    assert.ok(validarPlano(plano([sub('a', ['ler'], { depende_de: ['b'] }), sub('b', ['ler'], { depende_de: ['a'] })], [atr('1', 'x', 'a'), atr('2', 'x', 'b')]), c).some(e => e.includes('ciclo')));
  });
  it('corrige destino/subtarefa_id e preserva dependência decidida semanticamente', () => {
    const c = ctx(['x']);
    const p = corrigirPlano(plano([sub('a', ['ler'], { objetivo: 'Conferir Ana Paula' }), sub('b', ['ler'], { objetivo: 'Consultar NF 1043', depende_de: ['a'] })], [atr('1', 'x', 'a', 'text_chat_imediato'), atr('2', 'x', 'b')]), c);
    assert.equal(p.atribuicoes[0]!.destino, 'subagente');
    assert.deepEqual(p.subtarefas[1]!.depende_de, ['a']);
  });
  it('espera, não emite: sem escrita', () => {
    const c = ctx(['espera, não emite ainda']);
    const p = plano([sub('a', ['ler']), sub('b', ['executar'], { depende_de: ['a'] })], [atr('1', 'espera, não emite ainda', 'a'), atr('2', 'espera, não emite ainda', 'b')], {interpretacao:{suspender_acoes:true}});
    assert.ok(validarPlano(p, c).some(e => e.includes('segurar')));
  });
  it('sem emissão com pendência fiscal', () => {
    const base = structuredClone(CONTEXTO_USUARIO_HOMOLOGACAO);
    base.onboarding.certificado_valido = false;
    const c = ctx(['emite'], montarContextoUsuarioParaPlanner(base));
    const p = plano([sub('a', ['ler']), sub('b', ['executar'], { depende_de: ['a'], titulo: 'Emitir NFS-e' })], [atr('1', 'emite', 'a'), atr('2', 'emite', 'b')]);
    assert.ok(validarPlano(p, c).some(e => e.includes('pendências')));
  });
  it('médico certo', () => {
    const base = structuredClone(CONTEXTO_USUARIO_HOMOLOGACAO);
    base.medicos_da_conta = [{ nome: 'Dra. Marina Lopes', certificado_valido: true }, { nome: 'Dr. Pedro Alves', certificado_valido: true }];
    const c = ctx(['Emite a nota do Dr. Pedro Alves, 400'], montarContextoUsuarioParaPlanner(base));
    const mk = (nome: string) => plano([sub('a', ['ler'], { medico_alvo: nome === 'Pedro Alves' ? 'Dr. Pedro Alves' : 'Dra. Marina Lopes', objetivo: `Conferir pedido do ${nome}` }), sub('b', ['executar'], { depende_de: ['a'], medico_alvo: nome === 'Pedro Alves' ? 'Dr. Pedro Alves' : 'Dra. Marina Lopes', titulo: `Emitir NFS-e prestador ${nome}` })], [atr('1', 'Emite a nota do Dr. Pedro Alves, 400', 'a'), atr('2', 'Emite a nota do Dr. Pedro Alves, 400', 'b')],{interpretacao:{medico_alvo:'Dr. Pedro Alves'}});
    assert.ok(validarPlano(mk('Marina Lopes'), c).length > 0);
    assert.deepEqual(validarPlano(mk('Pedro Alves'), c), []);
  });
  it('pedido só de conferir: escrita sem leitura vira leitura em código (sem retry)', () => {
    const c = ctx(['Confere se a Ana Paula pediu nota da consulta de hoje']);
    const p = corrigirPlano(plano([sub('a', ['ler', 'executar'], { objetivo: 'Conferir Ana Paula' })], [atr('1', 'Confere se a Ana Paula pediu nota da consulta de hoje', 'a')], { exige_confirmacao_humana: true, interpretacao:{somente_consulta:true} }), c);
    assert.deepEqual(p.subtarefas[0]!.permissoes, ['ler']);
    assert.deepEqual(validarPlano(p, c), []);
  });
  it('pedido com ação (emitir) NÃO rebaixa: continua reprovando escrita sem leitura', () => {
    const c = ctx(['Confere e emite a nota da Ana']);
    const p = corrigirPlano(plano([sub('b', ['executar'], { titulo: 'Emitir NFS-e' })], [atr('1', 'Confere e emite a nota da Ana', 'b')]), c);
    assert.deepEqual(p.subtarefas[0]!.permissoes, ['executar']);
    assert.ok(validarPlano(p, c).some(e => e.includes('sem depender')));
  });
  it('retry com feedback e plano seguro no limite', async () => {
    const c = ctx(['x']);
    let n = 0;
    const r = await planejarComValidacao({ ctx: c, gerar: async f => { n++; return n === 1 ? plano([sub('b', ['executar'])], [atr('1', 'x', 'b')]) : plano([], [atr('1', 'x')], { modo_execucao: 'responder_direto' }); } });
    assert.equal(r.tentativas, 2);
    assert.equal(r.plano_seguro, false);
    const ruim = await planejarComValidacao({ ctx: c, gerar: async () => plano([sub('b', ['executar'])], [atr('1', 'x', 'b')]) });
    assert.equal(ruim.plano_seguro, true);
    assert.equal(ruim.plano.subtarefas.length, 0);
  });
});

describe('validador-plano (cadeia)', () => {
  it('aceita ler -> emitir -> enviar (leitura na raiz)', () => {
    const c = ctx(['x']);
    const p = plano([sub('a', ['ler']), sub('b', ['executar'], { depende_de: ['a'], titulo: 'Emitir' }), sub('c', ['escrever'], { depende_de: ['b'], titulo: 'Enviar' })], [atr('1', 'x', 'a'), atr('2', 'x', 'b'), atr('3', 'x', 'c')]);
    assert.deepEqual(validarPlano(corrigirPlano(p, c), c), []);
  });
});

describe('validador-plano (preferência CPF e médico em toda subtarefa)', () => {
  it('exige tratar CPF direto ao paciente quando a preferência está ativa', () => {
    const base = structuredClone(CONTEXTO_USUARIO_HOMOLOGACAO);
    base.preferencias.solicitar_cpf_direto_paciente = true;
    const c = ctx(['Emite a nota da Maria, 200'], montarContextoUsuarioParaPlanner(base));
    const mk = (obj: string) => plano([sub('a', ['ler']), sub('b', ['executar'], { depende_de: ['a'], titulo: 'Emitir NFS-e', objetivo: obj, cpf_destino_se_faltar: obj === 'emitir' ? 'nao_aplicavel' : 'paciente' })], [atr('1', 'Emite a nota da Maria, 200', 'a'), atr('2', 'Emite a nota da Maria, 200', 'b')]);
    assert.ok(validarPlano(mk('emitir'), c).some(e => e.includes('CPF')));
    assert.deepEqual(validarPlano(mk('emitir; se faltar o CPF, pedir direto ao paciente'), c), []);
  });
  it('toda subtarefa nomeia o médico citado', () => {
    const base = structuredClone(CONTEXTO_USUARIO_HOMOLOGACAO);
    base.medicos_da_conta = [{ nome: 'Dra. Marina Lopes', certificado_valido: true }, { nome: 'Dr. Pedro Alves', certificado_valido: true }];
    const c = ctx(['Emite a nota do Dr. Pedro Alves, 400'], montarContextoUsuarioParaPlanner(base));
    const p = plano([sub('a', ['ler'])], [atr('1', 'Emite a nota do Dr. Pedro Alves, 400', 'a')],{interpretacao:{medico_alvo:'Dr. Pedro Alves'}});
    assert.ok(validarPlano(p, c).some(e => e.includes('não nomeia')));
  });
});

describe('limite real da runtime', () => {
  it('QR sem porta executável vira resposta honesta sem retry ou escrita', async () => {
    const c = { ...ctx(['Podemos conectar']), toolsExecutaveis: ['abrir_conversa_wpp'] };
    let chamadas = 0;
    const r = await planejarComValidacao({ ctx: c, gerar: async () => {
      chamadas++;
      return plano([sub('qr', ['escrever'], { tools_solicitadas: ['enviar_qr_ou_codigo_wpp'] })], [atr('1', 'Podemos conectar', 'qr')]);
    }});
    assert.equal(chamadas, 1);
    assert.equal(r.plano.modo_execucao, 'responder_direto');
    assert.deepEqual(r.plano.subtarefas, []);
    assert.match(r.plano.orientacao_resposta_direta!, /não dá para fazer agora/);
  });
});

it('consulta semântica não ganha escrita mesmo com leitura dependente; IDs de confirmação são do turno', () => {
 const c={...ctx(['faz uma checagem']),mensagensIds:['m1']};
 const p=plano([sub('a',['ler']),sub('b',['executar'],{depende_de:['a']})],[atr('1','faz uma checagem','a')],{interpretacao:{somente_consulta:true}});
 assert.ok(corrigirPlano(p,c).subtarefas.every(s=>!s.permissoes.includes('executar')));
 const q=plano([], [atr('1','faz uma checagem')],{interpretacao:{confirmacao_conta:'confirmada',mensagens_confirmacao_ids:['outro']}});
 assert.ok(validarPlano(q,c).some(e=>e.includes('não pertence')));
});
