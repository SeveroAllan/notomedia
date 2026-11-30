import { describe, expect, it, vi } from 'vitest';
import { chaveAtendimentoSemNota } from '../src/emissao/cruzar-comprovante-agenda.js';
import { classificarPendenciaEmissao } from '../src/emissao/regras/classificar-pendencia-emissao.js';
import { levantarDossieComprovante } from '../src/emissao/levantar-dossie-comprovante.js';
import { verificarComprovantesSemNotaWhatsapp } from '../src/emissao/verificar-comprovantes-whatsapp.js';
import { formatarResumoComprovantesWhatsapp } from '../src/whatsapp/regras/formatar-resumo-comprovantes.js';
import type { MensagemMidiaWhatsapp } from '../src/whatsapp/regras/selecionar-comprovantes-sem-nota.js';

const CPF_VALIDO_A = '52998224725';
const CPF_VALIDO_B = '11144477735';

describe('dossiê antecipatório de comprovantes sem nota', () => {
  it('classifica caso completo como pronto para preparar e gera hipótese quando falta data', () => {
    const pronto = classificarPendenciaEmissao({
      cpfEncontrado: true,
      dataConsulta: '2026-11-18',
      valorCentavos: 45_000,
      dataComprovante: '2026-11-20'
    });
    expect(pronto.situacao).toBe('pronta_para_preparar');
    expect(pronto.faltando).toEqual([]);
    expect(pronto.hipoteseDataConsulta).toBeNull();
    expect(pronto.proximaAcao).toContain('preparar_emissao_nota');

    const ambiguo = classificarPendenciaEmissao({
      cpfEncontrado: false,
      dataConsulta: null,
      valorCentavos: 45_000,
      dataComprovante: '2026-11-20',
      datasCandidatas: ['2026-11-19', '2026-11-12']
    });
    expect(ambiguo.situacao).toBe('incompleta');
    expect(ambiguo.faltando).toEqual(['cpf', 'data_consulta']);
    expect(ambiguo.hipoteseDataConsulta).toBe('2026-11-19');
  });

  it('cruza recibo com agenda digital pela data anterior ao pagamento e mascara CPF', async () => {
    const dossie = await levantarDossieComprovante({
      contatoInicial: 'Ana Maria',
      pagadorNome: 'Carlos Pagador',
      remoteJid: '5551999991111@s.whatsapp.net',
      telefoneContato: '5551999991111',
      cpfRecibo: null,
      valorCentavos: 35_000,
      dataComprovante: '2026-11-20',
      atendimentosAgenda: [
        {
          data: '2026-11-18T14:00:00',
          paciente: 'Ana Maria Souza',
          telefone: '5551999991111',
          cpf: CPF_VALIDO_A,
          valorCentavos: 35_000
        }
      ]
    });

    expect(dossie.contato).toBe('Ana Maria Souza');
    expect(dossie.cpfEncontrado).toBe(true);
    expect(dossie.cpfFonte).toBe('agenda');
    expect(dossie.cpfMascarado).not.toContain('529982');
    expect(dossie.dataConsultaProvavel).toBe('2026-11-18');
    expect(dossie.dataConsultaFonte).toBe('agenda');
    expect(dossie.situacao).toBe('pronta_para_preparar');
  });

  it('não chuta data quando paciente tem duas consultas recentes na agenda sem valor único', async () => {
    const dossie = await levantarDossieComprovante({
      contatoInicial: 'Joao Pedro',
      pagadorNome: 'Joao Pedro',
      remoteJid: '5551999992222@s.whatsapp.net',
      telefoneContato: '5551999992222',
      cpfRecibo: CPF_VALIDO_B,
      valorCentavos: 30_000,
      dataComprovante: '2026-11-20',
      atendimentosAgenda: [
        { data: '2026-11-19T10:00:00', paciente: 'Joao Pedro', valorCentavos: 30_000 },
        { data: '2026-11-12T10:00:00', paciente: 'Joao Pedro', valorCentavos: 30_000 }
      ]
    });

    expect(dossie.situacao).toBe('incompleta');
    expect(dossie.faltando).toEqual(['data_consulta']);
    expect(dossie.hipoteseDataConsulta).toBe('2026-11-19');
    expect(dossie.dataConsultaProvavel).toBeNull();
  });

  it('sem agenda digital resolve CPF no cadastro e data da consulta no histórico do WhatsApp', async () => {
    const dossie = await levantarDossieComprovante({
      contatoInicial: 'Beatriz Ramos',
      pagadorNome: null,
      remoteJid: '1234567890@lid',
      telefoneContato: null,
      cpfRecibo: null,
      valorCentavos: 40_000,
      dataComprovante: '2026-11-21',
      buscarCadastroPaciente: async () => ({
        nome: 'Beatriz Ramos Silva',
        cpf: CPF_VALIDO_A,
        telefone: '5551988887777'
      }),
      buscarDadosHistoricoContato: async () => ({
        cpfEncontrado: false,
        cpfMascarado: null,
        nomeCompleto: 'Beatriz Ramos Silva',
        email: 'bia@exemplo.com',
        dataConsultaProvavel: '2026-11-17'
      })
    });

    expect(dossie.cpfEncontrado).toBe(true);
    expect(dossie.cpfFonte).toBe('cadastro');
    expect(dossie.dataConsultaProvavel).toBe('2026-11-17');
    expect(dossie.dataConsultaFonte).toBe('conversa');
    expect(dossie.emailEncontrado).toBe('bia@exemplo.com');
    expect(dossie.situacao).toBe('pronta_para_preparar');
  });

  it('evita falso positivo quando pagador terceiro já tem nota emitida no nome do paciente real', async () => {
    const agoraSec = Math.floor(Date.parse('2026-11-21T12:00:00Z') / 1000);
    const msgs: MensagemMidiaWhatsapp[] = [
      {
        id: 'MSG-RECIBO-TERC',
        remoteJid: '5551977776666@s.whatsapp.net',
        fromMe: false,
        pushName: 'Lucas Neto',
        tipoMidia: 'imagem',
        timestamp: agoraSec - 3600
      }
    ];

    const lerComprovante = vi.fn().mockResolvedValue({
      ok: true as const,
      dados: {
        ehComprovante: true,
        valorCentavos: 50_000,
        dataPagamento: '2026-11-20',
        nomePagador: 'Mariana Terceira',
        cpfPagador: null,
        identificadorTransacao: 'PIX-123'
      }
    });

    const res = await verificarComprovantesSemNotaWhatsapp(
      { instancia: 'inst-1', dias: 30 },
      {
        agoraSec: () => agoraSec,
        listarMensagensMidia: async () => msgs,
        baixarMidia: async () => ({ base64: Buffer.from('fakeimg').toString('base64'), mimetype: 'image/jpeg' }),
        extrairTextoPdf: async () => '',
        lerComprovante,
        buscarAtendimentosAgenda: async () => [
          {
            data: '2026-11-19T15:00:00',
            paciente: 'Lucas Neto',
            telefone: '5551977776666',
            cpf: CPF_VALIDO_B,
            valorCentavos: 50_000
          }
        ],
        listarChavesEmitidas: async () => new Set([chaveAtendimentoSemNota('Lucas Neto', '2026-11-19')])
      }
    );

    expect(lerComprovante).toHaveBeenCalledOnce();
    expect(res.ok).toBe(true);
    expect(res.jaComNota).toBe(1);
    expect(res.pendentesSemNota).toHaveLength(0);
  });

  it('formata resumo assíncrono destacando caso pronto vs campos faltantes', () => {
    const texto = formatarResumoComprovantesWhatsapp({
      ok: true,
      periodoDias: 30,
      conversasAnalisadas: 2,
      comprovantesEncontrados: 2,
      jaComNota: 0,
      pendentesSemNota: [
        {
          contato: 'Clara Dias',
          pagadorNome: 'Clara Dias',
          valorCentavos: 35_000,
          valorFormatado: 'R$ 350,00',
          dataComprovante: '2026-11-20',
          dataConsultaProvavel: '2026-11-18',
          telefoneParcial: '1111',
          situacao: 'pronta_para_preparar',
          faltando: []
        },
        {
          contato: 'Pedro Vaz',
          pagadorNome: null,
          valorCentavos: 25_000,
          valorFormatado: 'R$ 250,00',
          dataComprovante: '2026-11-21',
          telefoneParcial: '2222',
          situacao: 'incompleta',
          faltando: ['cpf', 'data_consulta']
        }
      ]
    });

    expect(texto).toMatch(/Clara Dias \(R\$\s*350,00, pago 20\/11, consulta 18\/11\): tudo certo para preparar a nota/);
    expect(texto).toMatch(/Pedro Vaz \(R\$\s*250,00, pago 21\/11\): falta CPF e data da consulta/);
  });
});
