import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  configurarEmissorHarness,
  descarregarEventosHarness,
  executarNoContextoHarness,
  instrumentar,
  obterErrosInternosEmissorHarness,
  resetarEmissorHarnessParaTeste
} from './harness-eventos.js';

test('instrumentar emite inicio e fim com redacao de segredos, truncamento e contexto encadeado', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'harness-ev-'));
  try {
    resetarEmissorHarnessParaTeste();
    configurarEmissorHarness({
      diretorioEventos: dir,
      coletorUrl: 'http://127.0.0.1:59999/offline-nao-quebra',
      payloadsAtivos: true
    });

    const segundaPeca = instrumentar(
      'peca-beta',
      async (payload: { readonly texto: string; readonly cpf: string; readonly token: string }) => {
        return { resumo: `Contato 5511998765432 e email medico@clinica.com.br`, grande: 'detalhe longo '.repeat(800), ok: Boolean(payload) };
      }
    );

    const primeiraPeca = instrumentar('peca-alfa', async (entrada: string) => {
      return segundaPeca({ texto: entrada, cpf: '123.456.789-01', token: 'nvapi-abcdef1234567890abcd' });
    });

    await executarNoContextoHarness({ execucao: 'exec-teste-0001', turno: 2 }, async () => {
      await primeiraPeca('oi Bearer segredoSuperSecreto12345');
    });

    await descarregarEventosHarness();

    const conteudo = await readFile(join(dir, 'exec-teste-0001.ndjson'), 'utf8');
    const linhas = conteudo.trim().split('\n').map(l => JSON.parse(l) as Record<string, unknown>);
    assert.equal(linhas.length, 4);
    assert.equal(linhas[0]?.['pecaId'], 'peca-alfa');
    assert.equal(linhas[0]?.['tipo'], 'inicio');
    assert.equal(linhas[1]?.['pecaId'], 'peca-beta');
    assert.equal(linhas[1]?.['de'], 'peca-alfa');
    assert.equal(linhas[2]?.['pecaId'], 'peca-beta');
    assert.equal(linhas[2]?.['tipo'], 'fim');
    assert.equal(linhas[2]?.['truncado'], true);

    assert.equal(conteudo.includes('123.456.789-01'), false);
    assert.equal(conteudo.includes('5511998765432'), false);
    assert.equal(conteudo.includes('medico@clinica.com.br'), false);
    assert.equal(conteudo.includes('nvapi-abcdef1234567890abcd'), false);
    assert.equal(conteudo.includes('segredoSuperSecreto12345'), false);
    assert.equal(conteudo.includes('▮▮▮'), true);
    assert.ok(obterErrosInternosEmissorHarness() >= 1);
  } finally {
    resetarEmissorHarnessParaTeste();
    await rm(dir, { recursive: true, force: true });
  }
});

test('instrumentar desliga payloads com payloadsAtivos=false e propaga erro sem perder evento', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'harness-ev-off-'));
  try {
    resetarEmissorHarnessParaTeste();
    configurarEmissorHarness({
      diretorioEventos: dir,
      coletorUrl: null,
      payloadsAtivos: false
    });

    const falha = instrumentar('peca-erro', async () => {
      throw new Error('falha controlada em cpf 111.222.333-44');
    });

    await assert.rejects(
      executarNoContextoHarness({ execucao: 'exec-teste-erro', turno: 1 }, () => falha()),
      /falha controlada/
    );

    await descarregarEventosHarness();
    const linhas = (await readFile(join(dir, 'exec-teste-erro.ndjson'), 'utf8'))
      .trim()
      .split('\n')
      .map(l => JSON.parse(l) as Record<string, unknown>);
    assert.equal(linhas.length, 2);
    assert.equal(linhas[0]?.['entrada'], undefined);
    assert.equal(linhas[1]?.['tipo'], 'erro');
    assert.equal(String(linhas[1]?.['erro']).includes('111.222.333-44'), false);
    assert.equal(String(linhas[1]?.['erro']).includes('▮▮▮'), true);
  } finally {
    resetarEmissorHarnessParaTeste();
    await rm(dir, { recursive: true, force: true });
  }
});
