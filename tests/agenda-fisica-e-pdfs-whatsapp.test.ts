import { describe, expect, it, vi } from 'vitest';
import { generateDanfsePdf } from '../src/fiscal/danfse/gerar-danfse-pdf.js';
import { extrairTextoPdf } from '../src/midia/extrair-texto-pdf.js';
import { selecionarUltimoPdfPorConversa } from '../src/whatsapp/regras/selecionar-ultimo-pdf-por-conversa.js';
import { extrairDataConsultaConversa } from '../src/whatsapp/regras/extrair-data-consulta-conversa.js';
import { extrairDadosNfsePdf } from '../src/fiscal/regras/extrair-dados-nfse-pdf.js';
import {
  importarPacientesDosPdfsWhatsapp,
  type PacienteExtraidoDePdf
} from '../src/emissao/importar-pacientes-pdfs-whatsapp.js';
import { decidirProximoPassoOnboarding } from '../src/agente/estado-prontidao-conta.js';
import { criarOrquestradorEmissaoConta } from '../src/emissao/orquestrar-emissao-conta.js';
import type { CasoEmissaoRegistro, CasoEmissaoRepositorio } from '../src/emissao/caso-emissao-repositorio.js';

describe('Agenda Física e extração do último PDF de NFS-e por conversa no WhatsApp', () => {
  it('seleciona apenas PDFs enviados em conversas privadas, ignorando grupos, status e não-PDFs', () => {
    const conversas = selecionarUltimoPdfPorConversa([
      {
        id: 'msg-grupo',
        remoteJid: '120363000000@g.us',
        fromMe: true,
        timestamp: 500,
        mimetype: 'application/pdf',
        fileName: 'NFS-e-1.pdf'
      },
      {
        id: 'msg-img',
        remoteJid: '5551999990011@s.whatsapp.net',
        fromMe: true,
        timestamp: 400,
        mimetype: 'image/jpeg',
        fileName: 'foto.jpg'
      },
      {
        id: 'msg-receita',
        remoteJid: '5551999990011@s.whatsapp.net',
        fromMe: true,
        timestamp: 300,
        mimetype: 'application/pdf',
        fileName: 'receita.pdf'
      },
      {
        id: 'msg-nota-antiga',
        remoteJid: '555199990011@s.whatsapp.net',
        fromMe: true,
        timestamp: 200,
        mimetype: 'application/pdf',
        fileName: 'NFS-e-88.pdf'
      },
      {
        id: 'msg-lid',
        remoteJid: '100000000000009@lid',
        remoteJidAlt: '5551999990022@s.whatsapp.net',
        fromMe: true,
        timestamp: 250,
        mimetype: 'application/pdf',
        fileName: 'nota-fiscal-90.pdf'
      }
    ]);

    expect(conversas).toHaveLength(2);
    // Conversa com NFS-e mais recente (timestamp 250) vem antes da NFS-e de timestamp 200
    expect(conversas[0]!.telefoneContato).toBe('5551999990022');
    expect(conversas[1]!.telefoneContato).toBe('5551999990011');
    // Dentro da conversa, prioriza arquivo com cara de NFS-e antes de receita.pdf
    expect(conversas[1]!.candidatos.map(c => c.mensagemId)).toEqual(['msg-nota-antiga', 'msg-receita']);
  });

  it('extrai nome civil, CPF validado, valor e data de um DANFSe v2.0 PDF real e descarta receitas médicas', async () => {
    const pdfBytes = await generateDanfsePdf({
      numero: '88',
      serie: '00001',
      competencia: '2026-10',
      dataEmissao: '2026-10-15T14:30:00.000Z',
      ambiente: 'homologacao',
      prestador: {
        razaoSocial: 'CLINICA EXEMPLO MEDICA LTDA',
        cnpj: '11222333000181',
        municipio: '4314902',
        uf: 'RS'
      },
      tomador: {
        nome: 'Marina Costa Silva',
        cpf: '52998224725',
        email: 'marina.exemplo@exemplo.com.br',
        cep: '90010000'
      },
      servico: {
        cTribNac: '040101',
        discriminacao: 'CONSULTA MEDICA',
        valor: 650
      }
    });

    const texto = await extrairTextoPdf(Buffer.from(pdfBytes));
    const extraido = extrairDadosNfsePdf(texto);
    expect(extraido).toMatchObject({
      ehNfse: true,
      tomadorNome: 'MARINA COSTA SILVA',
      tomadorCpf: '52998224725',
      tomadorTipo: 'PF',
      tomadorEmail: 'marina.exemplo@exemplo.com.br',
      valorCentavos: 65000,
      dataEmissaoIso: '2026-10-15',
      numeroNota: '88'
    });

    const receita = extrairDadosNfsePdf(
      'RECEITUÁRIO MÉDICO - Dra. Exemplo - Paciente: João Teste - Uso oral: Dipirona 500mg a cada 6 horas.'
    );
    expect(receita.ehNfse).toBe(false);
    expect(receita.tomadorCpf).toBeNull();
  });

  it('varre conversas, ignora receita mais recente e importa o paciente a partir do último PDF de NFS-e', async () => {
    const pdfDanfse = Buffer.from(await generateDanfsePdf({
      numero: '91',
      serie: '00001',
      competencia: '2026-10',
      dataEmissao: '2026-10-20T11:00:00.000Z',
      ambiente: 'homologacao',
      prestador: { razaoSocial: 'CLINICA EXEMPLO LTDA', cnpj: '11222333000181', municipio: '4314902', uf: 'RS' },
      tomador: { nome: 'Carlos Eduardo Lima', cpf: '52998224725' },
      servico: { cTribNac: '040101', discriminacao: 'CONSULTA MEDICA', valor: 500 }
    }));

    const salvos: PacienteExtraidoDePdf[] = [];
    const res = await importarPacientesDosPdfsWhatsapp(
      { contaId: 'conta-1', medicoId: 'med-1', instancia: 'instancia_teste' },
      {
        listarMensagensDocumentos: vi.fn().mockResolvedValue([
          {
            id: 'pdf-receita-1',
            remoteJid: '5551999990011@s.whatsapp.net',
            fromMe: true,
            timestamp: 900,
            mimetype: 'application/pdf',
            fileName: 'documento-1.pdf'
          },
          {
            id: 'pdf-nota-1',
            remoteJid: '5551999990011@s.whatsapp.net',
            fromMe: true,
            timestamp: 800,
            mimetype: 'application/pdf',
            fileName: 'documento-0.pdf'
          },
          {
            id: 'pdf-exame-2',
            remoteJid: '5551999990022@s.whatsapp.net',
            fromMe: true,
            timestamp: 850,
            mimetype: 'application/pdf',
            fileName: 'exame.pdf'
          }
        ]),
        baixarMidia: vi.fn(async (_inst, id) => {
          if (id === 'pdf-nota-1') return { base64: pdfDanfse.toString('base64'), mimetype: 'application/pdf' };
          return { base64: Buffer.from('%PDF-fake-non-nfse-document').toString('base64'), mimetype: 'application/pdf' };
        }),
        extrairTextoPdf: async buf => {
          if (buf.equals(pdfDanfse)) return extrairTextoPdf(buf);
          return 'RECEITUÁRIO MÉDICO - Prescrição de uso contínuo.';
        },
        salvarPaciente: async p => {
          salvos.push(p);
          return 'criado';
        }
      }
    );

    expect(res).toMatchObject({
      ok: true,
      conversasAnalisadas: 2,
      nfsesEncontradas: 1,
      pacientesImportados: 1,
      ignoradosNaoNfse: 2
    });
    expect(salvos).toHaveLength(1);
    expect(salvos[0]).toMatchObject({
      telefone: '5551999990011',
      nome: 'CARLOS EDUARDO LIMA',
      cpf: '52998224725',
      valorPadraoCentavos: 50000
    });
  });

  it('destrava onboarding com agenda física e emite nota via comprovante Pix usando paciente importado do PDF', async () => {
    const prontidao = decidirProximoPassoOnboarding({
      agenda: { conectada: true, provedor: 'agenda_fisica', nomeAgenda: 'Agenda Física (WhatsApp)' },
      profissionais: []
    });
    expect(prontidao.proximaEtapa).toBe('cadastrar_profissionais');

    const casos = new Map<string, CasoEmissaoRegistro>();
    const repo: CasoEmissaoRepositorio = {
      async buscarPorChaveIdempotencia() { return null; },
      async buscarPorId(_contaId, id) { return casos.get(id) ?? null; },
      async buscarPorSolicitacaoId() { return null; },
      async buscarAbertoPorTelefonePaciente() { return null; },
      async listarAbertosOuRecentes() { return [...casos.values()]; },
      async listarChavesConsultasComNota() { return new Set<string>(); },
      async criar(entrada) {
        const reg: CasoEmissaoRegistro = {
          id: 'caso-pdf-1',
          contaId: entrada.contaId,
          medicoId: entrada.medicoId,
          origem: entrada.origem,
          chaveIdempotencia: entrada.chaveIdempotencia,
          estado: entrada.estado,
          pacienteNome: entrada.pacienteNome ?? null,
          pacienteTelefone: entrada.pacienteTelefone ?? null,
          pacienteCpf: entrada.pacienteCpf ?? null,
          pagadorNome: entrada.pagadorNome ?? null,
          pagadorCpfHash: null,
          atendimentoExternoId: null,
          dataConsulta: entrada.dataConsulta ?? null,
          valorCentavos: entrada.valorCentavos ?? null,
          aprovadoPeloMedico: false,
          ambiente: entrada.ambiente ?? 'homologacao',
          origemMensagemChave: null,
          solicitacaoId: null,
          notaFiscalId: null,
          erroMotivo: null,
          criadoEm: '2026-11-22T16:00:00Z',
          atualizadoEm: '2026-11-22T16:00:00Z'
        };
        casos.set(reg.id, reg);
        return reg;
      },
      async atualizar(_contaId, id, delta) {
        const atual = casos.get(id);
        if (!atual) return null;
        const novo = { ...atual, ...delta };
        casos.set(id, novo);
        return novo;
      },
      async listarPagadoresSecundarios() { return []; },
      async salvarPagadorSecundario() { throw new Error('nao usado'); }
    };

    const enfileirar = vi.fn().mockResolvedValue({ ok: true, solicitacaoId: 'sol-1', ambiente: 'homologacao' });
    const orq = criarOrquestradorEmissaoConta({
      repositorio: repo,
      pepper: 'pepper-teste',
      obterContextoConta: async () => ({
        medicoPadraoId: 'med-1',
        telefoneMedico: '5551999990001',
        instanciaConsultorio: 'instancia_teste',
        preferencias: {
          emitirApenasComComprovante: true,
          revisaoDiariaAgenda: false,
          enviarNotaParaPaciente: false,
          pedirAprovacaoAntesDeEmitir: false,
          solicitarCpfDiretoPaciente: false
        },
        prontidaoFiscal: {
          certificadoValido: true,
          dadosFiscaisProntos: true,
          ambiente: 'homologacao',
          producaoLiberadaNaConta: false
        }
      }),
      // Sem agenda digital -> retorna lista vazia
      obterAtendimentosAgenda: async () => [],
      // Cadastro já importado do último PDF de NFS-e do WhatsApp
      buscarPacienteConhecido: async () => ({
        nome: 'CARLOS EDUARDO LIMA',
        cpf: '52998224725',
        telefone: '5551999990011',
        ultimoValorCentavos: 50000
      }),
      enfileirarEmissao: enfileirar,
      enviarTextoMedico: vi.fn().mockResolvedValue(true)
    });

    const resultado = await orq.processarComprovanteRecebido({
      contaId: 'conta-1',
      origem: 'comprovante_paciente',
      telefoneRemetente: '5551999990011',
      mensagemId: 'msg-pix-1',
      comprovante: {
        ehComprovante: true,
        valorCentavos: 50000,
        dataPagamento: '2026-11-22',
        nomePagador: 'Carlos Eduardo Lima',
        cpfPagador: null,
        meioPagamento: 'pix',
        identificadorTransacao: 'E123456',
        confianca: 'alta',
        resumoCurto: 'Pix R$ 500,00'
      }
    });

    expect(resultado.acao).toBe('enfileirada');
    expect(enfileirar).toHaveBeenCalledOnce();
    expect(enfileirar.mock.calls[0]![0]).toMatchObject({
      pacienteNome: 'CARLOS EDUARDO LIMA',
      pacienteCpf: '52998224725',
      valorCentavos: 50000
    });
  });

  it('extrai data real da consulta da conversa (amanhã, remarcação, cancelamento, mês por extenso e ambiguidade)', () => {
    const ts = (iso: string) => Math.floor(Date.parse(iso) / 1000);

    // 1. "Te espero amanhã às 14h" enviada em 17/11 -> consulta em 18/11
    const rAmanha = extrairDataConsultaConversa({
      dataReferenciaIso: '2026-11-21',
      mensagens: [
        { id: '1', fromMe: false, timestamp: ts('2026-11-16T15:00:00-03:00'), texto: 'Estou com dor de cabeça hoje' },
        { id: '2', fromMe: true, timestamp: ts('2026-11-17T18:00:00-03:00'), texto: 'Combinado! Te espero amanhã às 14h para nossa consulta.' }
      ]
    });
    expect(rAmanha).toMatchObject({
      encontrada: true,
      dataConsultaIso: '2026-11-18',
      confianca: 'alta',
      datasCandidatas: ['2026-11-18']
    });

    // 2. Remarcação de 15/11 para 19/11 -> cancela 15/11 e mantém 19/11
    const rRemarcacao = extrairDataConsultaConversa({
      dataReferenciaIso: '2026-11-21',
      mensagens: [
        { id: '1', fromMe: true, timestamp: ts('2026-11-12T10:00:00-03:00'), texto: 'Consulta agendada para 15/11 às 10h.' },
        { id: '2', fromMe: false, timestamp: ts('2026-11-14T11:00:00-03:00'), texto: 'Precisei remarcar de 15/11 para 19/11 às 15h.' }
      ]
    });
    expect(rRemarcacao).toMatchObject({
      encontrada: true,
      dataConsultaIso: '2026-11-19',
      confianca: 'alta',
      datasCandidatas: ['2026-11-19']
    });

    // 3. Cancelamento explícito + nova confirmação por extenso
    const rCancelamento = extrairDataConsultaConversa({
      dataReferenciaIso: '2026-11-22',
      mensagens: [
        { id: '1', fromMe: true, timestamp: ts('2026-11-08T09:00:00-03:00'), texto: 'Consulta confirmada dia 10/11.' },
        { id: '2', fromMe: false, timestamp: ts('2026-11-09T14:00:00-03:00'), texto: 'Precisei desmarcar a consulta do dia 10/11.' },
        { id: '3', fromMe: true, timestamp: ts('2026-11-18T09:00:00-03:00'), texto: 'Confirmado seu atendimento para dia 20 de novembro às 10h.' }
      ]
    });
    expect(rCancelamento).toMatchObject({
      encontrada: true,
      dataConsultaIso: '2026-11-20',
      confianca: 'alta'
    });

    // 4. Duas datas próximas na mesma semana -> confiança média (pede confirmação)
    const rAmbiguo = extrairDataConsultaConversa({
      dataReferenciaIso: '2026-11-22',
      mensagens: [
        { id: '1', fromMe: true, timestamp: ts('2026-11-17T10:00:00-03:00'), texto: 'Consulta confirmada dia 18/11 às 10h.' },
        { id: '2', fromMe: true, timestamp: ts('2026-11-19T10:00:00-03:00'), texto: 'Retorno agendado para 20/11 às 16h.' }
      ]
    });
    expect(rAmbiguo).toMatchObject({
      encontrada: true,
      dataConsultaIso: '2026-11-20',
      confianca: 'media',
      datasCandidatas: ['2026-11-20', '2026-11-18']
    });
  });

  it('usa a data real da consulta encontrada na conversa do paciente ao emitir nota por Pix sem agenda digital', async () => {
    const casos = new Map<string, CasoEmissaoRegistro>();
    const repo: CasoEmissaoRepositorio = {
      async buscarPorChaveIdempotencia() { return null; },
      async buscarPorId(_c, id) { return casos.get(id) ?? null; },
      async buscarPorSolicitacaoId() { return null; },
      async buscarAbertoPorTelefonePaciente() { return null; },
      async listarAbertosOuRecentes() { return [...casos.values()]; },
      async listarChavesConsultasComNota() { return new Set<string>(); },
      async criar(entrada) {
        const reg: CasoEmissaoRegistro = {
          id: 'caso-data-conv-1',
          contaId: entrada.contaId,
          medicoId: entrada.medicoId,
          origem: entrada.origem,
          chaveIdempotencia: entrada.chaveIdempotencia,
          estado: entrada.estado,
          pacienteNome: entrada.pacienteNome ?? null,
          pacienteTelefone: entrada.pacienteTelefone ?? null,
          pacienteCpf: entrada.pacienteCpf ?? null,
          pagadorNome: entrada.pagadorNome ?? null,
          pagadorCpfHash: null,
          atendimentoExternoId: null,
          dataConsulta: entrada.dataConsulta ?? null,
          valorCentavos: entrada.valorCentavos ?? null,
          aprovadoPeloMedico: false,
          ambiente: entrada.ambiente ?? 'homologacao',
          origemMensagemChave: null,
          solicitacaoId: null,
          notaFiscalId: null,
          erroMotivo: null,
          criadoEm: '2026-11-22T16:00:00Z',
          atualizadoEm: '2026-11-22T16:00:00Z'
        };
        casos.set(reg.id, reg);
        return reg;
      },
      async atualizar(_c, id, delta) {
        const atual = casos.get(id);
        if (!atual) return null;
        const novo = { ...atual, ...delta };
        casos.set(id, novo);
        return novo;
      },
      async listarPagadoresSecundarios() { return []; },
      async salvarPagadorSecundario() { throw new Error('nao usado'); }
    };

    const enfileirar = vi.fn().mockResolvedValue({ ok: true, solicitacaoId: 'sol-2', ambiente: 'homologacao' });
    const orq = criarOrquestradorEmissaoConta({
      repositorio: repo,
      pepper: 'pepper-teste',
      obterContextoConta: async () => ({
        medicoPadraoId: 'med-1',
        telefoneMedico: '5551999990001',
        instanciaConsultorio: 'instancia_teste',
        preferencias: {
          emitirApenasComComprovante: true,
          revisaoDiariaAgenda: false,
          enviarNotaParaPaciente: false,
          pedirAprovacaoAntesDeEmitir: false,
          solicitarCpfDiretoPaciente: false
        },
        prontidaoFiscal: {
          certificadoValido: true,
          dadosFiscaisProntos: true,
          ambiente: 'homologacao',
          producaoLiberadaNaConta: false
        }
      }),
      obterAtendimentosAgenda: async () => [],
      buscarPacienteConhecido: async () => ({
        nome: 'MARINA COSTA SILVA',
        cpf: '52998224725',
        telefone: '5551999990011',
        ultimoValorCentavos: 65000
      }),
      buscarDataConsultaConversa: async () => ({
        encontrada: true,
        dataConsultaIso: '2026-11-18',
        confianca: 'alta',
        datasCandidatas: ['2026-11-18'],
        motivo: 'DATA_UNICA_CONVERSA'
      }),
      enfileirarEmissao: enfileirar,
      enviarTextoMedico: vi.fn().mockResolvedValue(true)
    });

    const res = await orq.processarComprovanteRecebido({
      contaId: 'conta-1',
      origem: 'comprovante_paciente',
      telefoneRemetente: '5551999990011',
      mensagemId: 'msg-pix-2',
      comprovante: {
        ehComprovante: true,
        valorCentavos: 65000,
        dataPagamento: '2026-11-22',
        nomePagador: 'Marina Costa Silva',
        cpfPagador: null,
        meioPagamento: 'pix',
        identificadorTransacao: 'E999',
        confianca: 'alta',
        resumoCurto: 'Pix R$ 650,00'
      }
    });

    expect(res.acao).toBe('enfileirada');
    expect(enfileirar.mock.calls[0]![0]).toMatchObject({
      pacienteNome: 'MARINA COSTA SILVA',
      dataConsulta: '2026-11-18',
      valorCentavos: 65000
    });
  });
});
