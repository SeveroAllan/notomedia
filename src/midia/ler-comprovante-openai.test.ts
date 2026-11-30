/**
 * Testes unitários da resolução multi-provedor OpenAI-compatível (OpenAI,
 * NVIDIA NIM, OpenRouter, Groq, Ollama), extração de JSON com blocos
 * `<think>`, proteção contra falso negativo em falha de leitura e regra de
 * completude no dossiê. Sem chamadas de rede.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extrairJsonComprovanteTexto,
  resolverConfigLeitorComprovanteEnv
} from './ler-comprovante-openai.js';
import { resolverConfigTranscritorAudioEnv } from './transcrever-audio-openai.js';
import { selecionarConversasComMidiaRecente } from '../whatsapp/regras/selecionar-comprovantes-sem-nota.js';
import { formatarResumoComprovantesWhatsapp } from '../whatsapp/regras/formatar-resumo-comprovantes.js';
import { verificarComprovantesSemNotaWhatsapp } from '../emissao/verificar-comprovantes-whatsapp.js';
import { PROXIMA_ACAO_NENHUMA } from '../agente/subagentes/contratos-pesquisa.js';
import { avaliarCompletudeDossie } from '../agente/regras/validar-completude-pesquisa.js';

describe('resolverConfigLeitorComprovanteEnv (provedor agnóstico)', () => {
  it('resolve provedor OpenAI padrão quando apenas OPENAI_API_KEY está configurada', () => {
    const cfg = resolverConfigLeitorComprovanteEnv({
      OPENAI_API_KEY: 'sk-openai-teste'
    });
    assert.deepEqual(cfg, {
      apiKey: 'sk-openai-teste',
      modeloTexto: 'gpt-4.1-mini',
      modeloVisao: 'gpt-4.1-mini'
    });
  });

  it('resolve NVIDIA NIM usando NOTO_LLM_BASE_URL + NOTO_LLM_API_KEY mesmo com OPENAI_API_KEY ausente', () => {
    const cfg = resolverConfigLeitorComprovanteEnv({
      NOTO_LLM_BASE_URL: 'https://integrate.api.nvidia.com/v1',
      NOTO_LLM_API_KEY: 'nvapi-teste',
      OPENAI_TEXTO_MODEL: 'nvidia/nemotron-3-ultra-550b-a55b'
    });
    assert.equal(cfg?.apiKey, 'nvapi-teste');
    assert.equal(cfg?.baseURL, 'https://integrate.api.nvidia.com/v1');
    assert.equal(cfg?.modeloTexto, 'nvidia/nemotron-3-ultra-550b-a55b');
    assert.equal(cfg?.modeloVisao, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  });

  it('respeita NOTO_LLM_VISAO_MODEL explícito em qualquer endpoint OpenAI-compatível (Ollama/OpenRouter/Groq)', () => {
    const cfg = resolverConfigLeitorComprovanteEnv({
      NOTO_LLM_BASE_URL: 'http://127.0.0.1:11434/v1',
      NOTO_LLM_API_KEY: 'ollama',
      NOTO_LLM_TEXTO_MODEL: 'qwen2.5:14b',
      NOTO_LLM_VISAO_MODEL: 'qwen2.5vl:7b'
    });
    assert.deepEqual(cfg, {
      apiKey: 'ollama',
      baseURL: 'http://127.0.0.1:11434/v1',
      modeloTexto: 'qwen2.5:14b',
      modeloVisao: 'qwen2.5vl:7b'
    });
  });

  it('prioriza NOTO_LLM_API_KEY sobre OPENAI_API_KEY sem créditos quando NOTO_LLM_BASE_URL está ativo', () => {
    const cfg = resolverConfigLeitorComprovanteEnv({
      OPENAI_API_KEY: 'sk-sem-credito',
      NOTO_LLM_BASE_URL: 'https://openrouter.ai/api/v1',
      NOTO_LLM_API_KEY: 'or-chave-ativa',
      NOTO_LLM_TEXTO_MODEL: 'google/gemini-2.5-flash'
    });
    assert.equal(cfg?.apiKey, 'or-chave-ativa');
    assert.equal(cfg?.baseURL, 'https://openrouter.ai/api/v1');
    assert.equal(cfg?.modeloTexto, 'google/gemini-2.5-flash');
    assert.equal(cfg?.modeloVisao, 'google/gemini-2.5-flash');
  });

  it('retorna null quando nenhuma chave configurada', () => {
    assert.equal(resolverConfigLeitorComprovanteEnv({}), null);
  });
});

describe('resolverConfigTranscritorAudioEnv', () => {
  it('evita apontar áudio para NVIDIA NIM se não houver OPENAI_API_KEY nem NOTO_AUDIO_BASE_URL', () => {
    assert.equal(
      resolverConfigTranscritorAudioEnv({
        NOTO_LLM_BASE_URL: 'https://integrate.api.nvidia.com/v1',
        NOTO_LLM_API_KEY: 'nvapi-teste'
      }),
      null
    );
  });

  it('habilita Whisper automaticamente em Groq ou endpoint explícito NOTO_AUDIO_BASE_URL', () => {
    const groq = resolverConfigTranscritorAudioEnv({
      NOTO_LLM_BASE_URL: 'https://api.groq.com/openai/v1',
      NOTO_LLM_API_KEY: 'gsk-teste'
    });
    assert.deepEqual(groq, {
      apiKey: 'gsk-teste',
      baseURL: 'https://api.groq.com/openai/v1',
      modelo: 'whisper-large-v3-turbo'
    });

    const explicito = resolverConfigTranscritorAudioEnv({
      NOTO_AUDIO_BASE_URL: 'http://127.0.0.1:8000/v1',
      NOTO_AUDIO_API_KEY: 'local-audio',
      NOTO_AUDIO_MODEL: 'Systran/faster-whisper-large-v3'
    });
    assert.deepEqual(explicito, {
      apiKey: 'local-audio',
      baseURL: 'http://127.0.0.1:8000/v1',
      modelo: 'Systran/faster-whisper-large-v3'
    });
  });
});

describe('extrairJsonComprovanteTexto', () => {
  it('remove <think> e cerca markdown antes de isolar o JSON', () => {
    const bruto = `<think>Vou extrair os campos do PIX</think>\n\`\`\`json\n{"ehComprovante":true,"valorCentavos":45000}\n\`\`\`\nPronto.`;
    assert.equal(extrairJsonComprovanteTexto(bruto), '{"ehComprovante":true,"valorCentavos":45000}');
  });
});

describe('anti-falso-negativo na varredura de comprovantes', () => {
  it('selecionarConversasComMidiaRecente compara notas de saída após o comprovante mais recente', () => {
    const agoraSec = 5_000;
    const candidatos = selecionarConversasComMidiaRecente(
      [
        {
          id: 'antigo-com-nota',
          remoteJid: '123456789012345@lid',
          fromMe: false,
          timestamp: 1000,
          mimetype: 'image/jpeg',
          tipoMidia: 'imagem'
        },
        {
          id: 'novo-sem-nota',
          remoteJid: '123456789012345@lid',
          fromMe: false,
          timestamp: 3000,
          mimetype: 'image/jpeg',
          tipoMidia: 'imagem'
        },
        {
          id: 'nota-antiga',
          remoteJid: '123456789012345@lid',
          fromMe: true,
          timestamp: 2000,
          mimetype: 'application/pdf',
          tipoMidia: 'documento',
          fileName: 'nfse.pdf'
        }
      ],
      { agoraSec, janelaDias: 30 }
    );

    assert.equal(candidatos.length, 1);
    assert.equal(candidatos[0]?.notasSaidaApos.length, 0);
    assert.equal(candidatos[0]?.comprovantesCandidatos[0]?.mensagemId, 'novo-sem-nota');
  });

  it('verificarComprovantesSemNotaWhatsapp registra leiturasComFalha e incompleta quando leitor falha', async () => {
    const agoraSec = 1_795_400_000;
    const res = await verificarComprovantesSemNotaWhatsapp(
      { instancia: 'medico_teste', dias: 30 },
      {
        agoraSec: () => agoraSec,
        listarMensagensMidia: async () => [
          {
            id: 'm1',
            remoteJid: '555199990001@s.whatsapp.net',
            fromMe: false,
            timestamp: agoraSec - 3600,
            mimetype: 'image/jpeg',
            tipoMidia: 'imagem',
            pushName: 'Paciente Teste'
          }
        ],
        baixarMidia: async () => ({
          base64: Buffer.from('jpeg-fake-bytes-padding-1234567890').toString('base64'),
          mimetype: 'image/jpeg'
        }),
        extrairTextoPdf: async () => '',
        lerComprovante: async () => ({ ok: false, motivo: 'LEITURA_COMPROVANTE_INDISPONIVEL' })
      }
    );

    assert.equal(res.ok, true);
    assert.equal(res.leiturasComFalha, 1);
    assert.equal(res.incompleta, true);
    assert.equal(res.pendentesSemNota.length, 0);

    const resumo = formatarResumoComprovantesWhatsapp(res);
    assert.match(resumo, /não consegui ler/i);
    assert.doesNotMatch(resumo, /já têm NFS-e emitida depois/i);
  });

  it('avaliarCompletudeDossie bloqueia conclusão de ausência quando resumo cita falha de leitura', () => {
    const avaliacao = avaliarCompletudeDossie({
      ok: true,
      emAndamentoSegundoPlano: false,
      casos: [],
      oportunidadesRelacionadas: [],
      proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA,
      resumoExecutivo: 'Varredura incompleta devido a falha na leitura de 4 anexos.'
    });
    assert.equal(avaliacao.completude, 'parcial');
    assert.equal(avaliacao.podeConcluirAusencia, false);
  });
});
