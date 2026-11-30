import { describe, expect, it } from 'vitest';
import { criarControladorParciaisTurno } from '../src/agente/controlador-parciais-turno.js';
import { humanizarSaidaWhatsApp } from '../src/agente/humanizar-saida-whatsapp.js';
import { analisarEmocaoMensagem } from '../src/agente/regras/analisar-emocao-mensagem.js';
import {
  ehNarracaoDeAndamento,
  removerNarracaoDeAndamento
} from '../src/agente/regras/remover-narracao-andamento.js';
import { CONSTITUICAO_NOTO } from '../src/agente/prompts/constituicao-noto.js';
import { INSTRUCOES_AUTONOMIA_OPORTUNIDADES_E_PROXIMA_ACAO } from '../src/agente/subagentes/instrucoes-autonomia-subagentes.js';

describe('Silêncio operacional global: confirmar, executar e trazer o resultado', () => {
  it('reconhece as frases reais de falação do caso do teste cego e variações', () => {
    const narracoes = [
      'Tô descendo a lista de conversas no WhatsApp pra mapear os atendimentos do período.',
      'Tô conferindo as notas já emitidas para não duplicar nada.',
      'Sigo abrindo as conversas aqui (já conferi 5; passando agora por +55 61 8603-0960).',
      'Tô procurando "comprovante" nas conversas do WhatsApp.',
      'Já estou olhando isso aqui.',
      'Tô terminando de conferir os comprovantes e as notas já emitidas aqui; assim que fechar a leitura já te trago tudo completo.',
      'Vou verificar as conversas.',
      'Já conferi 3 conversas.'
    ];
    for (const frase of narracoes) expect(ehNarracaoDeAndamento(frase), frase).toBe(true);

    const resultados = [
      'Achei 2 comprovantes sem nota até 1º de outubro.',
      'Conferi tudo e a Marina é a única sem nota.',
      'Vou emitir a nota da Ana agora?',
      'Emiti a nota do Lucas.'
    ];
    for (const frase of resultados) expect(ehNarracaoDeAndamento(frase), frase).toBe(false);
  });

  it('remove narração quando há resultado e preserva a confirmação única quando é só ela', () => {
    expect(
      removerNarracaoDeAndamento('Tô conferindo as notas já emitidas. Achei 2 comprovantes sem nota: Marina e Paulo.')
    ).toBe('Achei 2 comprovantes sem nota: Marina e Paulo.');

    expect(removerNarracaoDeAndamento('Vou conferir e te trago o resultado.')).toBe('Vou conferir e te trago o resultado.');

    expect(
      humanizarSaidaWhatsApp('Sigo abrindo as conversas aqui.\nA Marina pagou R$ 400 em 06/11 e ficou sem nota.')
    ).toBe('A Marina pagou R$ 400 em 06/11 e ficou sem nota.');
  });

  it('por padrão o watchdog só reage e nunca envia texto de espera nem de andamento', async () => {
    const enviados: string[] = [];
    let reacoes = 0;
    const ctrl = criarControladorParciaisTurno({
      leituraEmocional: analisarEmocaoMensagem('Confere nas conversas quem está sem nota'),
      atrasoConfirmacaoMs: 10,
      enviarBalao: async msg => {
        enviados.push(msg);
        return true;
      },
      garantirReacaoDemora: async () => { reacoes++; }
    });

    ctrl.iniciarWatchdog();
    await new Promise(r => setTimeout(r, 40));
    const entregue = await ctrl.emitirParcial('Tô descendo a lista de conversas no WhatsApp.');
    await ctrl.encerrar();

    expect(reacoes).toBe(1);
    expect(entregue).toBe(false);
    expect(enviados).toEqual([]);
  });

  it('as instruções permanentes e dos subagentes proíbem narração de andamento', () => {
    expect(CONSTITUICAO_NOTO).toContain('Vá direto ao que importa para a decisão ou ação do turno');
    expect(CONSTITUICAO_NOTO).toContain('Só mencione detalhes técnicos ou de busca quando houver bloqueio real');
    expect(INSTRUCOES_AUTONOMIA_OPORTUNIDADES_E_PROXIMA_ACAO).toContain('SILÊNCIO OPERACIONAL');
  });
});
