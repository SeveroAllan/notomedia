import { describe, expect, it, vi } from 'vitest';
import {
  decodificarXmlBase64,
  extrairTomadorXmlNfse
} from '../src/whatsapp/regras/extrair-tomador-xml-nfse.js';
import { conciliarValorConversaRecibo } from '../src/emissao/regras/conciliar-valor-conversa-recibo.js';
import { AdnNfseClient } from '../src/io/fiscal/adn-nfse-client.js';
import { buscarDadosPacienteNoHistoricoWhatsapp } from '../src/emissao/buscar-dados-paciente-historico-whatsapp.js';

const CPF_VALIDO_A = '52998224725';
const CPF_VALIDO_B = '11144477735';

const XML_NFSE_NACIONAL = `<?xml version="1.0" encoding="UTF-8"?>
<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.00">
  <infNFSe Id="NFS43149022212345678000199">
    <nNFSe>1042</nNFSe>
    <dhProc>2026-10-15T14:20:00-03:00</dhProc>
    <emit><CNPJ>12345678000199</CNPJ></emit>
    <DPS versao="1.00">
      <infDPS>
        <dhEmi>2026-10-15T14:15:00-03:00</dhEmi>
        <dCompet>2026-09-29</dCompet>
        <toma>
          <CPF>${CPF_VALIDO_A}</CPF>
          <xNome>Elisa Arrienti Ferreira</xNome>
          <fone>5551981680978</fone>
          <email>elisa@exemplo.com</email>
          <end><endNac><CEP>90010150</CEP></endNac></end>
        </toma>
        <serv>
          <cServ><xDescServ>Consulta medica realizada em 29/09/2026</xDescServ></cServ>
          <infoCompl><xInfComp>Pagamento via Pix recebido em 30/09/2026</xInfComp></infoCompl>
        </serv>
        <valores><vServPrest><vServ>400.00</vServ></vServPrest></valores>
      </infDPS>
    </DPS>
  </infNFSe>
</NFSe>`;

describe('Fase 1 — leitura XML (chat + ADN) e conciliação de valor médico vs comprovante', () => {
  it('extrai tomador completo de XML NFS-e Nacional e bloqueia XXE', () => {
    const tom = extrairTomadorXmlNfse(XML_NFSE_NACIONAL);
    expect(tom.ehNfse).toBe(true);
    expect(tom.numeroNota).toBe('1042');
    expect(tom.tomadorCpf).toBe(CPF_VALIDO_A);
    expect(tom.tomadorNome).toBe('Elisa Arrienti Ferreira');
    expect(tom.tomadorEmail).toBe('elisa@exemplo.com');
    expect(tom.tomadorCep).toBe('90010150');
    expect(tom.valorCentavos).toBe(40_000);
    expect(tom.dataEmissaoIso).toBe('2026-10-15');
    expect(tom.dataCompetenciaIso).toBe('2026-09-29');
    expect(tom.descricaoServico).toBe('Consulta medica realizada em 29/09/2026');
    expect(tom.informacoesAdicionais).toBe('Pagamento via Pix recebido em 30/09/2026');

    const xxe = extrairTomadorXmlNfse(`<!DOCTYPE foo [<!ENTITY xxe "1">]><NFSe><x>${XML_NFSE_NACIONAL}</x></NFSe>`);
    expect(xxe.ehNfse).toBe(false);
    expect(decodificarXmlBase64(Buffer.from(XML_NFSE_NACIONAL, 'utf8').toString('base64'))).toContain('<NFSe');
  });

  it('usa sempre o valor combinado pelo médico na conversa e só consulta contratante quando pago a menos', () => {
    const pagoIgual = conciliarValorConversaRecibo({
      valorConversaMedicoCentavos: 40_000,
      valorComprovanteCentavos: 40_000
    });
    expect(pagoIgual.exigeConsultaContratante).toBe(false);
    expect(pagoIgual.valorReferenciaCentavos).toBe(40_000);
    expect(pagoIgual.origemValorReferencia).toBe('conversa_medico_secretaria');

    const pagoMenor = conciliarValorConversaRecibo({
      valorConversaMedicoCentavos: 40_000,
      valorComprovanteCentavos: 25_000
    });
    expect(pagoMenor.exigeConsultaContratante).toBe(true);
    expect(pagoMenor.motivoDivergencia).toBe('VALOR_PAGO_MENOR_QUE_COMBINADO');
    expect(pagoMenor.valorReferenciaCentavos).toBe(40_000);

    const pagoMenorComParcelamentoCombinado = conciliarValorConversaRecibo({
      valorConversaMedicoCentavos: 40_000,
      valorComprovanteCentavos: 20_000,
      pagamentoParcialExplicadoNaConversa: true
    });
    expect(pagoMenorComParcelamentoCombinado.exigeConsultaContratante).toBe(false);

    const pagoMaior = conciliarValorConversaRecibo({
      valorConversaMedicoCentavos: 40_000,
      valorComprovanteCentavos: 45_000
    });
    expect(pagoMaior.exigeConsultaContratante).toBe(false);
    expect(pagoMaior.valorReferenciaCentavos).toBe(40_000);
  });

  it('AdnNfseClient.listarNfsesDesdeNsu consulta incrementalmente a partir do cursor NSU', async () => {
    const http = vi.fn().mockResolvedValue({
      status: 200,
      corpo: JSON.stringify({
        MaiorNSU: 15,
        LoteDFe: [
          { NSU: 14, ChaveAcesso: 'CH-14', ArquivoXml: Buffer.from(XML_NFSE_NACIONAL).toString('base64') },
          { NSU: 15, ChaveAcesso: 'CH-15', ArquivoXml: Buffer.from(XML_NFSE_NACIONAL.replace(CPF_VALIDO_A, CPF_VALIDO_B)).toString('base64') }
        ]
      })
    });
    const client = new AdnNfseClient(http);
    const res = await client.listarNfsesDesdeNsu(Buffer.from('pfx'), '1234', '12345678000199', { nsuInicial: 13 });

    expect(http).toHaveBeenCalledOnce();
    expect(http.mock.calls[0]?.[0]).toContain('/DFe/13?');
    expect(res.notas).toHaveLength(2);
    expect(res.ultimoNsuLido).toBe(15);
    expect(res.completo).toBe(true);
  });

  it('recupera CPF de anexo .xml no chat WhatsApp ou via fallback de XMLs emitidos no ADN', async () => {
    const salvarPaciente = vi.fn().mockResolvedValue('atualizado' as const);
    const porXmlChat = await buscarDadosPacienteNoHistoricoWhatsapp(
      { contaId: 'c1', medicoId: 'm1', instancia: 'inst-1', remoteJid: '999@lid', nomeBusca: 'Elisa' },
      {
        listarHistoricoCompletoConversa: async () => ({
          mensagensTexto: [{ id: 't1', fromMe: false, timestamp: 1763500000, texto: 'Bom dia, consulta dia 19/11 às 15h' }],
          documentosPdf: [],
          documentosXml: [{ id: 'xml-1', remoteJid: '999@lid', fromMe: true, timestamp: 1761000000, mimetype: 'application/xml', fileName: 'nfse.xml' }]
        }),
        baixarMidia: async () => ({ base64: Buffer.from(XML_NFSE_NACIONAL).toString('base64'), mimetype: 'application/xml' }),
        extrairTextoPdf: async () => '',
        salvarPaciente
      }
    );

    expect(porXmlChat.cpfEncontrado).toBe(true);
    expect(porXmlChat.origem).toBe('xml_nfse_anterior');
    expect(porXmlChat.remoteJid).toBe('999@lid');
    expect(salvarPaciente).toHaveBeenCalledOnce();

    const porAdn = await buscarDadosPacienteNoHistoricoWhatsapp(
      { contaId: 'c1', medicoId: 'm1', instancia: 'inst-1', nomeBusca: 'Elisa Arrienti Ferreira' },
      {
        listarContatosChats: async () => [],
        listarHistoricoCompletoConversa: async () => ({ mensagensTexto: [], documentosPdf: [], documentosXml: [] }),
        baixarMidia: async () => null,
        extrairTextoPdf: async () => '',
        buscarTomadorXmlsEmitidos: async () => ({
          disponivel: true,
          tomador: {
            cpf: CPF_VALIDO_B,
            cpfMascarado: '***.444.777-**',
            nomeCompleto: 'Elisa Arrienti Ferreira',
            email: 'elisa@exemplo.com',
            cep: '90010150',
            telefone: '5551981680978',
            chaveAcesso: 'CH-15'
          }
        }),
        salvarPaciente
      }
    );

    expect(porAdn.cpfEncontrado).toBe(true);
    expect(porAdn.origem).toBe('xml_adn');
    expect(porAdn.fontesVerificadas).toContain('xml_adn:encontrado');
  });
});
