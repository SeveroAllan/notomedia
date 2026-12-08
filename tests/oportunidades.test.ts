import { describe, expect, it } from 'vitest';
import {
  cruzarOportunidades,
  extrairDatasDaDescricao,
  extrairResumoUltimaNota
} from '../src/oportunidades/analisar-oportunidades.js';

describe('Análise de Oportunidades (última nota + datas na descrição + agenda)', () => {
  it('extrai datas de consulta mencionadas na descrição da nota para reembolso', () => {
    const datas = extrairDatasDaDescricao(
      'Consulta médica realizada em 28/11/2026 e retorno 01/12 para reembolso.',
      2026
    );
    expect(datas).toEqual(['2026-11-28', '2026-12-01']);
  });

  it('extrai resumo completo do XML da última nota sem expor CPF/segredos', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <NFSe><infNFSe><DPS><infDPS>
        <dhEmi>2026-12-02T14:10:00-03:00</dhEmi>
        <toma><CPF>12345678901</CPF><xNome>João Silva</xNome></toma>
        <serv><cServ><xDescServ>Consulta médica - atendimento em 28/11/2026</xDescServ></cServ></serv>
        <valores><vServPrest><vServ>400.00</vServ></vServPrest></valores>
      </infDPS></DPS></infNFSe></NFSe>`;

    const resumo = extrairResumoUltimaNota(xml);
    expect(resumo).toEqual({
      dataEmissao: '2026-12-02',
      tomadorNome: 'João Silva',
      valorCentavos: 40000,
      descricao: 'Consulta médica - atendimento em 28/11/2026',
      datasConsultaMencionadas: ['2026-11-28']
    });
  });

  it('localiza a consulta da última nota pela descrição e lista quem ficou sem nota', () => {
    const analise = cruzarOportunidades({
      ultimaNota: {
        dataEmissao: '2026-12-02',
        tomadorNome: 'João Silva',
        valorCentavos: 40000,
        descricao: 'Consulta em 28/11/2026',
        datasConsultaMencionadas: ['2026-11-28']
      },
      atendimentosAgenda: [
        { data: '2026-11-25', hora: '09:00', pacienteNome: 'Antigo', status: 'realizada' },
        { data: '2026-11-28', hora: '10:00', pacienteNome: 'Joao Silva', status: 'realizada' },
        { data: '2026-11-29', hora: '11:00', pacienteNome: 'Maria Souza', status: 'realizada' },
        { data: '2026-11-30', hora: '14:00', pacienteNome: 'Carlos Lima', status: 'cancelada' },
        { data: '2026-12-01', hora: '15:00', pacienteNome: 'Ana Costa', status: 'realizada' },
        { data: '2026-12-03', hora: '16:00', pacienteNome: 'Pedro Alves', status: 'realizada' }
      ],
      notasJaEmitidasNoNoto: [
        { pacienteNome: 'Ana Costa', dataConsulta: '2026-12-01', status: 'autorizado' }
      ]
    });

    expect(analise.ultimaNota?.dataAtendimentoLocalizada).toBe('2026-11-28');
    expect(analise.pontoDeCorte).toBe('2026-11-28');
    expect(analise.totalSemNota).toBe(2);
    expect(analise.atendimentosSemNota.map(a => a.pacienteNome)).toEqual([
      'Maria Souza',
      'Pedro Alves'
    ]);
  });
});
