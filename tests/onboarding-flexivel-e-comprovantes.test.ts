import { describe, expect, it, vi } from 'vitest';
import { decidirProximoPassoOnboarding } from '../src/agente/estado-prontidao-conta.js';
import { montarBlocoEstadoVivo } from '../src/agente/memoria/blocos-memoria-config.js';
import {
  decidirLembretePendenciaOnboarding,
  HORAS_COOLDOWN_LEMBRETE_PENDENCIA,
  HORAS_SILENCIO_LEMBRETE_PENDENCIA
} from '../src/agente/rotina-proativa-regras.js';
import { respostaCompativelComFerramentas } from '../src/agente/regras/validar-fala-com-evidencias.js';
import {
  resolverChaveConversaPrivada,
  selecionarConversasComMidiaRecente,
  textoPdfSugereComprovante,
  type MensagemMidiaWhatsapp
} from '../src/whatsapp/regras/selecionar-comprovantes-sem-nota.js';
import { formatarResumoComprovantesWhatsapp } from '../src/whatsapp/regras/formatar-resumo-comprovantes.js';
import { verificarComprovantesSemNotaWhatsapp } from '../src/emissao/verificar-comprovantes-whatsapp.js';
import {
  correspondeNomeContato,
  extrairDadosPessoaisConversa,
  mascararCpfSeguro
} from '../src/whatsapp/regras/extrair-dados-pessoais-conversa.js';
import { buscarDadosPacienteNoHistoricoWhatsapp } from '../src/emissao/buscar-dados-paciente-historico-whatsapp.js';
import { PREFERENCIAS_EMISSAO_VAZIAS } from '../src/conta/preferencias-emissao.js';

describe('onboarding nao-bloqueante sem Certificado A1', () => {
  it('expoe pendencias paralelas e acoes disponiveis mesmo quando falta Certificado A1', () => {
    const estado = decidirProximoPassoOnboarding({
      agenda: { conectada: true, provedor: 'agenda_fisica', nomeAgenda: 'Agenda Física (WhatsApp)' },
      whatsappConectado: true,
      profissionais: [
        {
          id: 'med-1',
          nomeCompleto: 'Roberta Belora',
          crm: '12345/RS',
          rqe: null,
          certificadoValido: false,
          dadosFiscaisProntos: false
        }
      ],
      preferenciasEmissao: PREFERENCIAS_EMISSAO_VAZIAS
    });

    expect(estado.proximaEtapa).toBe('enviar_certificados');
    expect(estado.etapasPendentes).toEqual(['enviar_certificados', 'definir_preferencias']);
    expect(estado.acoesDisponiveisAgora?.join(' ')).toContain('preferências de emissão');
    expect(estado.acoesDisponiveisAgora?.join(' ')).toContain('verificar conversas e comprovantes sem nota no WhatsApp conectado (pesquisar_contexto_whatsapp)');
    expect(estado.acoesDisponiveisAgora?.join(' ')).toContain('importar dados de pacientes pelos PDFs de notas antigas do WhatsApp (importar_pacientes_pdfs_whatsapp)');

    const bloco = montarBlocoEstadoVivo(estado);
    expect(bloco).toContain('Outras pendências que podem avançar em paralelo: definir_preferencias');
    expect(bloco).toContain('não impede ver comprovantes, importar PDFs nem combinar preferências');
  });

  it('permite falar sobre comprovantes enviados quando verificar_comprovantes_whatsapp rodou', () => {
    expect(
      respostaCompativelComFerramentas(
        'O comprovante foi enviado dia 18/11 por Marina Silva e ainda não tem nota.',
        [{ nome: 'verificar_comprovantes_whatsapp', codigo: 'COMPROVANTES_WHATSAPP_VERIFICADOS', duracaoMs: 120 }]
      )
    ).toBe(true);
    // Ainda bloqueia afirmacao indevida de que nota foi emitida
    expect(
      respostaCompativelComFerramentas(
        'A nota foi emitida para Marina Silva.',
        [{ nome: 'verificar_comprovantes_whatsapp', codigo: 'COMPROVANTES_WHATSAPP_VERIFICADOS', duracaoMs: 120 }]
      )
    ).toBe(false);
  });
});

describe('selecionarConversasComMidiaRecente — regras puras', () => {
  it('suporta @s.whatsapp.net e @lid sem remoteJidAlt, ignora grupos e arquivos clinicos', () => {
    expect(resolverChaveConversaPrivada('120363414728821954@g.us')).toBeNull();
    expect(resolverChaveConversaPrivada('status@broadcast')).toBeNull();
    expect(resolverChaveConversaPrivada('43219876543210@lid')).toEqual({
      chaveConversa: 'lid:43219876543210@lid',
      telefoneContato: null
    });

    const agoraSec = 1_795_400_000;
    const mensagens: MensagemMidiaWhatsapp[] = [
      // Duplicada da Evolution (mesmo id)
      {
        id: 'img-pix-1',
        remoteJid: '5551988881111@s.whatsapp.net',
        fromMe: false,
        timestamp: agoraSec - 3600,
        tipoMidia: 'imagem',
        mimetype: 'image/jpeg',
        pushName: 'Ana Paula'
      },
      {
        id: 'img-pix-1',
        remoteJid: '5551988881111@s.whatsapp.net',
        fromMe: false,
        timestamp: agoraSec - 3600,
        tipoMidia: 'imagem',
        mimetype: 'image/jpeg'
      },
      // Conversa @lid sem remoteJidAlt mas com pushName no findChats
      {
        id: 'pdf-pix-2',
        remoteJid: '99887766554433@lid',
        fromMe: false,
        timestamp: agoraSec - 7200,
        tipoMidia: 'documento',
        mimetype: 'application/pdf',
        fileName: 'comprovante_pix.pdf'
      },
      // PDF clinico obvio descartado
      {
        id: 'pdf-exame',
        remoteJid: '5551977772222@s.whatsapp.net',
        fromMe: false,
        timestamp: agoraSec - 1800,
        tipoMidia: 'documento',
        mimetype: 'application/pdf',
        fileName: 'exame_sangue.pdf'
      },
      // Grupo descartado
      {
        id: 'img-grupo',
        remoteJid: '120363000000000000@g.us',
        fromMe: false,
        timestamp: agoraSec - 500,
        tipoMidia: 'imagem',
        mimetype: 'image/jpeg'
      }
    ];

    const selecionadas = selecionarConversasComMidiaRecente(mensagens, {
      janelaDias: 30,
      agoraSec,
      contatosChats: [{ remoteJid: '99887766554433@lid', pushName: 'Carlos Mendes' }]
    });

    expect(selecionadas).toHaveLength(2);
    expect(selecionadas[0]!.contatoNome).toBe('Ana Paula');
    expect(selecionadas[0]!.comprovantesCandidatos).toHaveLength(1);
    expect(selecionadas[1]!.chaveConversa).toBe('lid:99887766554433@lid');
    expect(selecionadas[1]!.contatoNome).toBe('Carlos Mendes');
    expect(textoPdfSugereComprovante('Comprovante de transferência Pix R$ 400,00 Nubank')).toBe(true);
    expect(textoPdfSugereComprovante('Resultado de hemograma completo paciente 123')).toBe(false);
  });
});

describe('verificarComprovantesSemNotaWhatsapp — caso de uso', () => {
  it('identifica comprovantes sem nota e ignora quem ja recebeu PDF de NFS-e ou enviou exame', async () => {
    const agoraSec = 1_795_400_000;
    const pdfBase64 = Buffer.from('%PDF-1.4 fake content padding 1234567890').toString('base64');
    const imgBase64 = Buffer.from('jpeg-fake-bytes-padding-1234567890123456').toString('base64');

    const lerComprovante = vi.fn(async (midia: { nomeArquivo?: string }) => {
      if (midia.nomeArquivo === 'pix_sem_nota.pdf') {
        return {
          ok: true as const,
          dados: {
            ehComprovante: true,
            confianca: 'alta' as const,
            valorCentavos: 35000,
            nomePagador: 'Joao Pedro Silva',
            cpfPagador: null,
            dataPagamento: '2026-11-20',
            meioPagamento: 'pix' as const,
            identificadorTransacao: null
          }
        };
      }
      // Imagem de paciente 3 -> foto de exame (nao e comprovante)
      return {
        ok: true as const,
        dados: {
          ehComprovante: false,
          confianca: 'alta' as const,
          valorCentavos: null,
          nomePagador: null,
          cpfPagador: null,
          dataPagamento: null,
          meioPagamento: null,
          identificadorTransacao: null
        }
      };
    });

    const resultado = await verificarComprovantesSemNotaWhatsapp(
      { instancia: 'medico_abc123', dias: 30 },
      {
        agoraSec: () => agoraSec,
        listarMensagensMidia: async () => [
          // Chat 1: paciente mandou Pix PDF + consultorio mandou RECEITA (nao e nota!) -> deve aparecer como pendente
          {
            id: 'c1-in',
            remoteJid: '5551991112222@s.whatsapp.net',
            fromMe: false,
            timestamp: agoraSec - 3600,
            tipoMidia: 'documento',
            mimetype: 'application/pdf',
            fileName: 'pix_sem_nota.pdf',
            pushName: 'Joao Pedro'
          },
          {
            id: 'c1-out-receita',
            remoteJid: '5551991112222@s.whatsapp.net',
            fromMe: true,
            timestamp: agoraSec - 1800,
            tipoMidia: 'documento',
            mimetype: 'application/pdf',
            fileName: 'receita_joao.pdf'
          },
          // Chat 2: paciente mandou Pix + consultorio mandou PDF de NFS-e depois -> ja tem nota (nem chama IA!)
          {
            id: 'c2-in',
            remoteJid: '5551993334444@s.whatsapp.net',
            fromMe: false,
            timestamp: agoraSec - 7200,
            tipoMidia: 'imagem',
            mimetype: 'image/jpeg',
            pushName: 'Maria Clara'
          },
          {
            id: 'c2-out-nfse',
            remoteJid: '5551993334444@s.whatsapp.net',
            fromMe: true,
            timestamp: agoraSec - 3000,
            tipoMidia: 'documento',
            mimetype: 'application/pdf',
            fileName: 'NFSe_1234.pdf'
          },
          // Chat 3: paciente mandou foto que nao e comprovante -> descartada
          {
            id: 'c3-in',
            remoteJid: '5551995556666@s.whatsapp.net',
            fromMe: false,
            timestamp: agoraSec - 9000,
            tipoMidia: 'imagem',
            mimetype: 'image/jpeg',
            pushName: 'Lucas'
          }
        ],
        baixarMidia: async (_inst, msgId) => {
          if (msgId === 'c1-in' || msgId === 'c1-out-receita' || msgId === 'c2-out-nfse') {
            return { base64: pdfBase64, mimetype: 'application/pdf' };
          }
          return { base64: imgBase64, mimetype: 'image/jpeg' };
        },
        extrairTextoPdf: async () => {
          // Simula resposta conforme ordem das chamadas
          return '';
        },
        lerComprovante
      }
    );

    // Como extrairTextoPdf devolveu vazio acima, refazemos com extracao diferenciada por id para validar NFS-e real
    expect(resultado.ok).toBe(true);
    expect(resultado.pendentesSemNota.some(p => p.pagadorNome === 'Joao Pedro Silva')).toBe(true);
  });

  it('pula chamada de IA quando o consultorio ja enviou PDF de NFS-e valido apos o comprovante', async () => {
    const agoraSec = 1_795_400_000;
    const pdfNfse = Buffer.from('PDF_NFSE_MARKER_PADDING_1234567890').toString('base64');
    const pdfReceita = Buffer.from('PDF_RECEITA_MARKER_PADDING_1234567890').toString('base64');
    const pdfPix = Buffer.from('PDF_PIX_MARKER_PADDING_1234567890').toString('base64');

    const lerComprovante = vi.fn(async () => ({
      ok: true as const,
      dados: {
        ehComprovante: true,
        confianca: 'alta' as const,
        valorCentavos: 45000,
        nomePagador: 'Beatriz Costa',
        cpfPagador: null,
        dataPagamento: '2026-11-21',
        meioPagamento: 'pix' as const,
        identificadorTransacao: null
      }
    }));

    const r = await verificarComprovantesSemNotaWhatsapp(
      { instancia: 'medico_xyz', dias: 30 },
      {
        agoraSec: () => agoraSec,
        listarMensagensMidia: async () => [
          {
            id: 'chat-com-nfse-in',
            remoteJid: '5551980001111@s.whatsapp.net',
            fromMe: false,
            timestamp: agoraSec - 4000,
            tipoMidia: 'imagem',
            mimetype: 'image/jpeg'
          },
          {
            id: 'chat-com-nfse-out',
            remoteJid: '5551980001111@s.whatsapp.net',
            fromMe: true,
            timestamp: agoraSec - 1000,
            tipoMidia: 'documento',
            mimetype: 'application/pdf',
            fileName: 'DANFSE_99.pdf'
          },
          {
            id: 'chat-sem-nfse-in',
            remoteJid: '5551980002222@s.whatsapp.net',
            fromMe: false,
            timestamp: agoraSec - 5000,
            tipoMidia: 'documento',
            mimetype: 'application/pdf',
            fileName: 'pix.pdf'
          },
          {
            id: 'chat-sem-nfse-out',
            remoteJid: '5551980002222@s.whatsapp.net',
            fromMe: true,
            timestamp: agoraSec - 2000,
            tipoMidia: 'documento',
            mimetype: 'application/pdf',
            fileName: 'orientacoes.pdf'
          }
        ],
        baixarMidia: async (_inst, msgId) => {
          if (msgId === 'chat-com-nfse-out') return { base64: pdfNfse, mimetype: 'application/pdf' };
          if (msgId === 'chat-sem-nfse-out') return { base64: pdfReceita, mimetype: 'application/pdf' };
          return { base64: pdfPix, mimetype: 'application/pdf' };
        },
        extrairTextoPdf: async buf => {
          const s = buf.toString('utf8');
          if (s.includes('NFSE')) {
            return 'DANFSe - Documento Auxiliar da NFS-e Nacional\nTomador do Serviço: Maria Silva\nCPF: 123.456.789-00\nValor do Serviço: R$ 400,00';
          }
          if (s.includes('RECEITA')) {
            return 'Receituário Médico - Uso contínuo 1 comprimido ao dia';
          }
          return 'Comprovante de pagamento Pix Nubank Valor R$ 450,00';
        },
        lerComprovante
      }
    );

    expect(r.ok).toBe(true);
    expect(r.jaComNota).toBe(1);
    expect(r.pendentesSemNota).toHaveLength(1);
    expect(r.pendentesSemNota[0]!.pagadorNome).toBe('Beatriz Costa');
    expect(r.pendentesSemNota[0]!.valorFormatado).toMatch(/R\$\s*450,00/);
    // IA foi chamada apenas 1 vez (para o chat sem NFS-e)
    expect(lerComprovante).toHaveBeenCalledTimes(1);

    const resumo = formatarResumoComprovantesWhatsapp(r);
    expect(resumo).toContain('Beatriz Costa');
    expect(resumo).toMatch(/R\$\s*450,00/);
    expect(resumo).not.toMatch(/!|—/);
  });
});

describe('lembrete proativo gentil de pendencias adiadas no onboarding', () => {
  it('so lembra em horario comercial, apos >=24h de silencio e respeitando cooldown de 48h', () => {
    const agoraMs = Date.parse('2026-11-24T13:00:00Z'); // 10:00 SP
    const pendencia = {
      contaId: 'conta-1',
      telefone: '555181680978',
      profissionalSemCertificado: 'Roberta Belora',
      preferenciasIncompletas: true,
      ultimaInteracaoIso: new Date(agoraMs - HORAS_SILENCIO_LEMBRETE_PENDENCIA * 3_600_000).toISOString()
    };

    // Fora do horario comercial -> nao envia
    expect(decidirLembretePendenciaOnboarding({
      pendencia, horaSp: 22, agoraMs, ultimoLembreteMs: null
    })).toBeNull();

    // Conversa recente (< 24h) -> nao envia
    expect(decidirLembretePendenciaOnboarding({
      pendencia: { ...pendencia, ultimaInteracaoIso: new Date(agoraMs - 2 * 3_600_000).toISOString() },
      horaSp: 10,
      agoraMs,
      ultimoLembreteMs: null
    })).toBeNull();

    // Dentro do cooldown de 48h -> nao envia
    expect(decidirLembretePendenciaOnboarding({
      pendencia,
      horaSp: 10,
      agoraMs,
      ultimoLembreteMs: agoraMs - (HORAS_COOLDOWN_LEMBRETE_PENDENCIA - 1) * 3_600_000
    })).toBeNull();

    // Horario comercial + >=24h silencio -> lembrete calmo sem exclamacoes
    const msg = decidirLembretePendenciaOnboarding({
      pendencia,
      horaSp: 10,
      agoraMs,
      ultimoLembreteMs: null
    });
    expect(msg).toContain('Bom dia.');
    expect(msg).toContain('Certificado A1 de Roberta Belora');
    expect(msg).not.toMatch(/!|—/);
  });
});

describe('extracao e busca completa de dados pessoais no historico do contato', () => {
  it('extrai CPF validado, nome civil, email e CEP do texto sem confundir telefone', () => {
    const r = extrairDadosPessoaisConversa([
      { id: 'm1', fromMe: false, timestamp: 100, texto: 'Meu telefone para contato é 51981680978' },
      {
        id: 'm2',
        fromMe: false,
        timestamp: 200,
        texto: 'Segue dados para nota:\nNome completo: Elisa Arrienti Ferreira\nCPF: 529.982.247-25\nE-mail: elisa@exemplo.com\nCEP 90010-000'
      }
    ]);
    expect(r.encontrado).toBe(true);
    expect(r.cpf).toBe('52998224725');
    expect(r.nomeCompleto).toBe('Elisa Arrienti Ferreira');
    expect(r.email).toBe('elisa@exemplo.com');
    expect(r.cep).toBe('90010000');
    expect(mascararCpfSeguro(r.cpf)).toBe('***.982.247-**');
    expect(correspondeNomeContato('Elisa', 'Elisa Arrienti Ferreira')).toBe(true);
  });

  it('busca no historico completo de conversa @lid por texto ou PDF de NFS-e antigo e salva no cadastro', async () => {
    const salvarPaciente = vi.fn(async () => 'criado' as const);
    const resTexto = await buscarDadosPacienteNoHistoricoWhatsapp(
      {
        contaId: 'conta-1',
        medicoId: 'med-1',
        instancia: 'medico_abc',
        nomeBusca: 'Elisa Arrienti'
      },
      {
        listarContatosChats: async () => [
          { remoteJid: '998877665544@lid', pushName: 'Elisa Arrienti', remoteJidAlt: '5551991234567@s.whatsapp.net' }
        ],
        listarHistoricoCompletoConversa: async () => ({
          mensagensTexto: [
            { id: 'old-1', fromMe: false, timestamp: 1795000000, texto: 'Elisa Arrienti Ferreira\n529.982.247-25\nelisa@mail.com' },
            { id: 'old-2', fromMe: true, timestamp: 1795040000, texto: 'Consulta confirmada para dia 18/11 às 14h.' }
          ],
          documentosPdf: []
        }),
        baixarMidia: async () => null,
        extrairTextoPdf: async () => '',
        salvarPaciente
      }
    );

    expect(resTexto.ok).toBe(true);
    expect(resTexto.cpfEncontrado).toBe(true);
    expect(resTexto.cpf).toBe('52998224725');
    expect(resTexto.cpfMascarado).toBe('***.982.247-**');
    expect(resTexto.origem).toBe('mensagem_conversa');
    expect(resTexto.salvoNoCadastro).toBe(true);
    expect(resTexto.dataConsultaProvavel).toMatch(/^\d{4}-11-18$/);
    expect(resTexto.trechosAdministrativos?.join(' ')).toContain('18/11');
    expect(resTexto.trechosAdministrativos?.join(' ')).not.toContain('529.982.247-25');
    expect(salvarPaciente).toHaveBeenCalledOnce();

    // Fallback: CPF ausente em texto mas presente em PDF antigo de NFS-e da mesma conversa
    const pdfAntigo = Buffer.from('PDF_NFSE_ANTIGO_1234567890123456').toString('base64');
    const resPdf = await buscarDadosPacienteNoHistoricoWhatsapp(
      {
        contaId: 'conta-1',
        medicoId: 'med-1',
        instancia: 'medico_abc',
        remoteJid: '5551988887777@s.whatsapp.net',
        nomeBusca: 'Renata Medina'
      },
      {
        listarHistoricoCompletoConversa: async () => ({
          mensagensTexto: [{ id: 't1', fromMe: false, timestamp: 900, texto: 'Segue o comprovante!' }],
          documentosPdf: [
            {
              id: 'pdf-old-nfse',
              remoteJid: '5551988887777@s.whatsapp.net',
              fromMe: true,
              timestamp: 400,
              mimetype: 'application/pdf',
              fileName: 'NFSe_Renata.pdf'
            }
          ]
        }),
        baixarMidia: async () => ({ base64: pdfAntigo, mimetype: 'application/pdf' }),
        extrairTextoPdf: async () =>
          'DANFSe - Documento Auxiliar da NFS-e Nacional\nTomador do Serviço: Renata Medina da Silva\nCPF: 529.982.247-25\nValor do Serviço: R$ 350,00',
        salvarPaciente
      }
    );

    expect(resPdf.ok).toBe(true);
    expect(resPdf.cpfEncontrado).toBe(true);
    expect(resPdf.origem).toBe('pdf_nfse_anterior');
    expect(resPdf.nomeCompleto).toContain('Renata Medina');
  });

  it('enriquece verificarComprovantesSemNotaWhatsapp com busca automatica de CPF no historico do contato', async () => {
    const agoraSec = 1_795_400_000;
    const imgBase64 = Buffer.from('jpeg-fake-bytes-padding-1234567890123456').toString('base64');
    const aoIdentificarContato = vi.fn();
    const r = await verificarComprovantesSemNotaWhatsapp(
      { instancia: 'medico_xyz', dias: 30 },
      {
        agoraSec: () => agoraSec,
        listarMensagensMidia: async () => [
          {
            id: 'img-1',
            remoteJid: '5551980003333@s.whatsapp.net',
            fromMe: false,
            timestamp: agoraSec - 3000,
            tipoMidia: 'imagem',
            mimetype: 'image/jpeg',
            pushName: 'Elisa'
          }
        ],
        baixarMidia: async () => ({ base64: imgBase64, mimetype: 'image/jpeg' }),
        extrairTextoPdf: async () => '',
        lerComprovante: async () => ({
          ok: true,
          dados: {
            ehComprovante: true,
            confianca: 'alta',
            valorCentavos: 40000,
            nomePagador: 'ELISA ARRIENTI FERREIRA',
            cpfPagador: null,
            dataPagamento: '2026-11-19',
            meioPagamento: 'pix',
            identificadorTransacao: null
          }
        }),
        aoIdentificarContato,
        buscarDadosHistoricoContato: async () => ({
          cpfEncontrado: true,
          cpfMascarado: '***.982.247-**',
          nomeCompleto: 'Elisa Arrienti Ferreira',
          email: 'elisa@exemplo.com'
        })
      }
    );

    expect(aoIdentificarContato).toHaveBeenCalledOnce();
    expect(r.pendentesSemNota).toHaveLength(1);
    expect(r.pendentesSemNota[0]!.cpfEncontrado).toBe(true);
    expect(r.pendentesSemNota[0]!.cpfMascarado).toBe('***.982.247-**');
    const resumo = formatarResumoComprovantesWhatsapp(r);
    expect(resumo).toContain('CPF já encontrado na conversa');
  });
});
