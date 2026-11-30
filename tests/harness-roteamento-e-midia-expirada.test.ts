import { describe, expect, it, vi } from 'vitest';
import { criarFerramentasOnboardingAutonomo } from '../src/agente/ferramentas-onboarding-autonomo.js';
import {
  extrairChaveAcessoDeNomeArquivo,
  extrairNomePacienteDeNomeArquivo,
  inspecionarAnexosConversaWhatsapp
} from '../src/emissao/inspecionar-anexos-conversa-whatsapp.js';
import {
  correspondeNomeContato,
  selecionarTrechosAdministrativosSanitizados
} from '../src/whatsapp/regras/extrair-dados-pessoais-conversa.js';

describe('roteamento exclusivo para subagentes de pesquisa quando ativos', () => {
  it('oculta ferramentas legadas de WhatsApp quando pesquisaSubagentes esta configurado', () => {
    const tools = criarFerramentasOnboardingAutonomo(
      {
        verificarComprovantesWhatsapp: vi.fn(),
        buscarDadosPacienteWhatsapp: vi.fn(),
        pesquisaSubagentes: {
          habilitarSubagentesPesquisa: true,
          apiKeyPesquisa: 'sk-test',
          modeloPesquisador: 'gpt-4.1-mini',
          pesquisadorWhatsappDeps: { varrerComprovantes: vi.fn() },
          pesquisadorAgendaDeps: { consultarAgendaAtendimentos: vi.fn() }
        }
      },
      vi.fn()
    );
    const nomes = tools.map(t => t.name);
    expect(nomes).toContain('pesquisar_contexto_whatsapp');
    expect(nomes).toContain('pesquisar_contexto_agenda');
    expect(nomes).not.toContain('verificar_comprovantes_whatsapp');
    expect(nomes).not.toContain('buscar_dados_paciente_whatsapp');
  });

  it('mantem ferramentas legadas ocultas no despertar apos dossie para evitar loop', () => {
    const tools = criarFerramentasOnboardingAutonomo(
      {
        verificarComprovantesWhatsapp: vi.fn(),
        buscarDadosPacienteWhatsapp: vi.fn(),
        pesquisaSubagentes: {
          habilitarSubagentesPesquisa: false,
          apiKeyPesquisa: 'sk-test',
          modeloPesquisador: 'gpt-4.1-mini',
          pesquisadorWhatsappDeps: { varrerComprovantes: vi.fn() },
          pesquisadorAgendaDeps: { consultarAgendaAtendimentos: vi.fn() }
        }
      },
      vi.fn()
    );
    const nomes = tools.map(t => t.name);
    expect(nomes).not.toContain('pesquisar_contexto_whatsapp');
    expect(nomes).not.toContain('pesquisar_contexto_agenda');
    expect(nomes).not.toContain('verificar_comprovantes_whatsapp');
    expect(nomes).not.toContain('buscar_dados_paciente_whatsapp');
  });
});

describe('inspecao de anexos antigos com midia expirada no WhatsApp', () => {
  it('extrai chave de acesso e nome civil do nome de arquivo de NFS-e', () => {
    expect(extrairChaveAcessoDeNomeArquivo('43149022228297130000157000000000073126070399655500.pdf'))
      .toBe('43149022228297130000157000000000073126070399655500');
    expect(extrairNomePacienteDeNomeArquivo('ELISA ARRIENTI FERREIRA (2).pdf'))
      .toBe('ELISA ARRIENTI FERREIRA');
    expect(extrairNomePacienteDeNomeArquivo('comprovante pix.pdf')).toBeUndefined();
  });

  it('registra metadados de PDFs antigos mesmo quando WhatsApp expirou a midia e limita tentativas consecutivas', async () => {
    const baixarMidia = vi.fn().mockResolvedValue(null);
    const res = await inspecionarAnexosConversaWhatsapp(
      {
        baixarMidia,
        extrairTextoPdf: vi.fn()
      },
      {
        instancia: 'medico_test',
        documentosPdf: [
          { id: 'm1', remoteJid: '555192927022@s.whatsapp.net', fromMe: true, timestamp: 1792378849, fileName: 'ELISA ARRIENTI FERREIRA.pdf', mimetype: 'application/pdf' },
          { id: 'm2', remoteJid: '555192927022@s.whatsapp.net', fromMe: true, timestamp: 1787941918, fileName: '43149022228297130000157000000000079926086292686906.pdf', mimetype: 'application/pdf' },
          { id: 'm3', remoteJid: '555192927022@s.whatsapp.net', fromMe: true, timestamp: 1785942706, fileName: '43149022228297130000157000000000075426080813846037.pdf', mimetype: 'application/pdf' },
          { id: 'm4', remoteJid: '555192927022@s.whatsapp.net', fromMe: true, timestamp: 1782494503, fileName: '43149022228297130000157000000000071426065434269169.pdf', mimetype: 'application/pdf' }
        ]
      }
    );

    expect(res.encontrado).toBe(false);
    expect(baixarMidia).toHaveBeenCalledTimes(3);
    expect(res.nomeSugeridoPorArquivo).toBe('ELISA ARRIENTI FERREIRA');
    expect(res.notasAnterioresDetectadas).toHaveLength(4);
    expect(res.notasAnterioresDetectadas[0]).toMatchObject({
      nomeArquivo: 'ELISA ARRIENTI FERREIRA.pdf',
      tipo: 'pdf',
      midiaExpirada: true
    });
    expect(res.notasAnterioresDetectadas[1]?.chaveAcesso).toBe('43149022228297130000157000000000079926086292686906');
    expect(res.fontesVerificadas.some(f => f.includes('pdf_nfse_anterior:encontrados=4,baixados=0,midia_expirada=4'))).toBe(true);
  });
});

describe('higiene de correspondencia de nomes e selecao de trechos financeiros', () => {
  it('nao confunde contatos distintos apenas por preposicao e sobrenome comum', () => {
    expect(correspondeNomeContato('Renata Medina da Silva', 'Francine da Silva')).toBe(false);
    expect(correspondeNomeContato('Elisa Arrienti Ferreira', 'Elisa Ferreira PCT')).toBe(true);
  });

  it('preserva templates de confirmacao com mais de 300 caracteres e regras antigas de valor da consulta', () => {
    const msgs = Array.from({ length: 16 }, (_, i) => ({
      id: `m-${i}`,
      timestamp: 1790000000 + i * 86400,
      fromMe: true,
      texto: `Confirmando sua consulta dia ${i + 1}/10 horario 14h00`
    }));
    msgs.unshift({
      id: 'm-reajuste',
      timestamp: 1769519535,
      fromMe: true,
      texto: 'Bom dia Elisa, o reajuste da consulta foi para 400,00.'
    });
    msgs.push({
      id: 'm-conf',
      timestamp: 1795024134,
      fromMe: true,
      texto: 'Olá! Estamos confirmando sua consulta com a Dra. Roberta:\nData: 19/11/2026\nHorário: 12h30\nFormato: Presencial\nPagamento via PIX até o dia da consulta para confirmação do horário.\n' +
        'Após o pagamento envie o comprovante para emissão da nota fiscal correspondente. Obrigada pela confiança de sempre, equipe da clínica.'
    });

    const trechos = selecionarTrechosAdministrativosSanitizados(msgs, 14);
    expect(trechos.some(t => t.includes('19/11/2026'))).toBe(true);
    expect(trechos.some(t => t.includes('400,00'))).toBe(true);
  });
});
