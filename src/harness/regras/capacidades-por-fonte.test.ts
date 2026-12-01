import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CAPACIDADES_RUNTIME_HARNESS, LIMITE_RUNTIME, montarCapacidadesRuntime } from './capacidades-runtime.js';
import { registrarSkills } from './contexto-comum-harness.js';

describe('capacidades por fonte', () => {
  it('padrão continua tudo simulado, igual ao anterior', () => {
    const c = montarCapacidadesRuntime();
    assert.equal(c.fontes_dominio.real_disponivel, false);
    assert.equal(c.fontes_dominio.modo, 'homologacao_simulada');
    assert.equal(c.limite, LIMITE_RUNTIME);
    assert.deepEqual(c, CAPACIDADES_RUNTIME_HARNESS);
  });

  it('conversas reais: só as portas de conversa viram reais; notas e agenda não; emissão segue homologação', () => {
    const c = montarCapacidadesRuntime({ conversas: 'real' });
    const fonte = (n: string) => c.tools_executaveis.find(t => t.nome === n)?.fonte;
    assert.equal(fonte('abrir_conversa_wpp'), 'real');
    assert.equal(fonte('extrair_historico_wpp'), 'real');
    assert.equal(fonte('ler_janela_conversa'), 'real');
    assert.equal(fonte('consultar_notas_paciente'), 'simulada');
    assert.equal(c.fontes_dominio.real_disponivel, true);
    assert.equal(c.fontes_dominio.agenda.fonte, 'sem_fonte');
    assert.equal(c.fontes_dominio.emissao, 'homologacao');
    assert.ok(c.limite.includes('Conversas: leitura real'));
    assert.ok(!c.limite.includes('Não existe fonte real de conversas'));
    assert.ok(c.limite.includes('Notas: leitura real desligada nesta instância'));
    assert.deepEqual(c.ofertas_ao_usuario, []);
  });

  it('skills declaram a fonte em vigor', () => {
    const real = registrarSkills(montarCapacidadesRuntime({ conversas: 'real' })).find(s => s.id === 'triagem-whatsapp-nf');
    assert.ok(real?.fonte.includes('conversas: real'));
    assert.ok(real?.limites.includes('notas simuladas'));
    assert.equal(registrarSkills().find(s => s.id === 'triagem-whatsapp-nf')?.fonte, 'simulada nesta branch');
  });
});
