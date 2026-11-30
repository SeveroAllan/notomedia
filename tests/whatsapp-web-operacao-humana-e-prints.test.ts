import { describe, expect, it, vi } from 'vitest';
import { ScriptedModel, assistantMessage, functionCall } from '@openai/agents/testing';
import { responderAgente, respostaCompativelComFerramentas } from '../src/agente/agente.js';
import { criarFerramentasPesquisaSubagentes } from '../src/agente/ferramentas-pesquisa-subagentes.js';
import { humanizarSaidaWhatsApp } from '../src/agente/humanizar-saida-whatsapp.js';
import { criarRepositorioPrintsTemporarios } from '../src/agente/repositorio-prints-temporarios.js';
import { PROXIMA_ACAO_NENHUMA } from '../src/agente/subagentes/contratos-pesquisa.js';
import { criarFerramentasPesquisadorWhatsapp } from '../src/agente/subagentes/pesquisador-whatsapp.js';
import { INSTRUCOES_PESQUISADOR_WHATSAPP_WEB } from '../src/agente/subagentes/pesquisador-whatsapp-web.js';
import type { PortaAgenteNavegadorWweb } from '../src/whatsapp-web/porta-agente-navegador-wweb.js';
import { textoBotaoProibidoSomenteLeitura } from '../src/whatsapp-web/whatsapp-web-operacao-humana.js';

const statusVazio = {
  tribemd: { salvo: false, conectada: false },
  amplimed: { salvo: false, conectada: false }
};

describe('WhatsApp Web humano: perfil do contato, tela livre somente-leitura, pistas de pagamento e prints', () => {
  it('bloqueia ações de escrita/envio e libera navegação visual somente-leitura', () => {
    expect(textoBotaoProibidoSomenteLeitura('Enviar')).toBe(true);
    expect(textoBotaoProibidoSomenteLeitura('Apagar conversa')).toBe(true);
    expect(textoBotaoProibidoSomenteLeitura('Bloquear')).toBe(true);
    expect(textoBotaoProibidoSomenteLeitura('Chamada de voz')).toBe(true);

    expect(textoBotaoProibidoSomenteLeitura('Mídia, links e docs')).toBe(false);
    expect(textoBotaoProibidoSomenteLeitura('Documentos')).toBe(false);
    expect(textoBotaoProibidoSomenteLeitura('Dados do contato')).toBe(false);
    expect(textoBotaoProibidoSomenteLeitura('Fechar')).toBe(false);
  });

  it('isola prints temporários estritamente por conta e expira após TTL', () => {
    let agora = 1_700_000_000_000;
    const repo = criarRepositorioPrintsTemporarios(() => agora);

    const printId = repo.salvar({
      contaId: 'conta-A',
      base64Jpeg: 'ZmFrZS1qcGVn',
      legendaSugerida: 'Comprovante Camila Ferreira 10/10'
    });

    expect(repo.obter({ contaId: 'conta-A', printId })?.base64Jpeg).toBe('ZmFrZS1qcGVn');
    expect(repo.obter({ contaId: 'conta-B', printId })).toBeNull();

    agora += 31 * 60_000;
    expect(repo.obter({ contaId: 'conta-A', printId })).toBeNull();
  });

  it('permite ao subagente abrir perfil do contato, voltar ao início, interagir com a tela e salvar print para o Agente Principal enviar', async () => {
    const repoPrints = criarRepositorioPrintsTemporarios();
    const abrirPerfilContato = vi.fn().mockResolvedValue({
      ok: true,
      nomePerfil: 'Camila Ferreira',
      nomePublico: 'Camila',
      telefone: '556186030960',
      recado: null,
      temFotoPerfil: true,
      resumoMidiasLinksDocs: 'Mídia, links e docs: 4'
    });
    const voltarPaginaInicial = vi.fn().mockResolvedValue({ ok: true, detalhe: 'No topo.' });
    const executarAcaoTela = vi.fn().mockResolvedValue({
      ok: true,
      acaoExecutada: 'clicar_texto:Mídia, links e docs',
      detalhe: 'Clicou em "Mídia, links e docs".'
    });

    const navegador: PortaAgenteNavegadorWweb = {
      instancia: 'wweb_alice',
      listarConversasVisiveis: vi.fn().mockResolvedValue({ ok: true, conversas: [] }),
      pesquisarConversas: vi.fn().mockResolvedValue({ ok: true, conversas: [] }),
      abrirConversa: vi.fn().mockResolvedValue({
        ok: true,
        titulo: '+55 61 8603-0960',
        remoteJid: '556186030960@c.us',
        telefone: '556186030960',
        mensagens: [],
        haMaisAntigas: false
      }),
      rolarConversaParaCima: vi.fn(),
      inspecionarAnexo: vi.fn(),
      capturarTelaVisual: vi.fn().mockResolvedValue({
        ok: true,
        imagemBase64Jpeg: 'aW1hZ2VtLXByaW50',
        largura: 1280,
        altura: 800
      }),
      abrirPerfilContato,
      voltarPaginaInicial,
      executarAcaoTela
    };

    const tools = criarFerramentasPesquisadorWhatsapp({
      navegadorWhatsappWeb: navegador,
      salvarPrintTemporario: dados => repoPrints.salvar({ contaId: 'conta-alice', ...dados })
    });

    type Invocavel = { name: string; invoke: (ctx: unknown, args: string) => Promise<unknown> };
    const achar = (nome: string) => tools.find(t => t.name === nome) as unknown as Invocavel;

    const perfil = await achar('abrir_perfil_contato_whatsapp').invoke({}, JSON.stringify({ fecharAposLeitura: false }));
    expect(perfil).toMatchObject({ ok: true, nomePerfil: 'Camila Ferreira', telefone: '556186030960', temFotoPerfil: true });

    const clique = await achar('interagir_tela_whatsapp').invoke({}, JSON.stringify({
      tipo: 'clicar_texto',
      x: null,
      y: null,
      texto: 'Mídia, links e docs',
      area: null,
      direcao: null,
      pixels: null,
      tecla: null
    }));
    expect(clique).toMatchObject({ ok: true });

    const saidaPrint = await achar('salvar_print_para_usuario').invoke({}, JSON.stringify({
      legenda: 'Perfil e conversa de Camila Ferreira (10/10/2026)'
    })) as Array<{ type: string; text?: string }>;
    const metaPrint = JSON.parse(saidaPrint[0]!.text!) as { ok: boolean; printId: string };
    expect(metaPrint.ok).toBe(true);
    expect(metaPrint.printId).toMatch(/^prt_/);

    await achar('voltar_pagina_inicial_whatsapp').invoke({}, JSON.stringify({}));
    expect(voltarPaginaInicial).toHaveBeenCalledTimes(1);

    // Agora o Agente Principal envia o print ao contratante e propõe emissão com nome, sobrenome e data
    const enviarPrintParaUsuario = vi.fn().mockImplementation(async ({ printId }: { printId: string; legenda: string }) => {
      const reg = repoPrints.obter({ contaId: 'conta-alice', printId });
      return reg ? { ok: true } : { ok: false, motivo: 'NAO_ENCONTRADO' };
    });

    const modeloPrincipal = new ScriptedModel([
      [functionCall('enviar_print_para_usuario', {
        printId: metaPrint.printId,
        legenda: 'Conversa e perfil de Camila Ferreira (10/10/2026)'
      }, { callId: 'prt-send-1' })],
      [assistantMessage('Achei pistas fortes de pagamento da Camila Ferreira em 10/10/2026 (R$ 400): consulta combinada, imagem enviada depois do valor e agradecimento da clínica, sem nota emitida.\n\nTe mandei o print acima. Posso emitir a nota dela?')]
    ]);

    const diag: Array<{ ferramentas: Array<{ nome: string; codigo: string }> }> = [];
    const resposta = await responderAgente(
      {
        texto: 'Vê se faltou nota dessa paciente e me manda o print',
        profissionais: [{ id: 'm1', nome: 'Dra. Alice Xavier' }],
        dossiePesquisaRecebido: {
          gatilho: 'pedido_usuario',
          dossie: {
            ok: true,
            emAndamentoSegundoPlano: false,
            resumoExecutivo: 'Camila Ferreira (10/10/2026, R$ 400): pista forte de pagamento concluído mesmo com imagem expirada.',
            casos: [],
            printsCapturados: [{ printId: metaPrint.printId, legenda: 'Perfil e conversa de Camila Ferreira (10/10/2026)' }],
            oportunidadesRelacionadas: [],
            proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
          }
        }
      },
      {
        arquiteturaMultiagente: true,
        modeloTeste: modeloPrincipal,
        consultarStatus: vi.fn().mockResolvedValue(statusVazio),
        aoDiagnostico: r => diag.push(r),
        onboardingAutonomo: { enviarPrintParaUsuario }
      }
    );

    expect(enviarPrintParaUsuario).toHaveBeenCalledWith({
      printId: metaPrint.printId,
      legenda: 'Conversa e perfil de Camila Ferreira (10/10/2026)'
    });
    expect(diag[0]?.ferramentas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nome: 'enviar_print_para_usuario', codigo: 'PRINT_ENVIADO_USUARIO' })
      ])
    );
    expect(resposta).toContain('Camila Ferreira');
    expect(resposta).toContain('10/10/2026');
  });

  it('inclui diretrizes humanas explícitas de perfil, nome e sobrenome, data e pistas de pagamento', () => {
    expect(INSTRUCOES_PESQUISADOR_WHATSAPP_WEB).toContain('abrir_perfil_contato_whatsapp');
    expect(INSTRUCOES_PESQUISADOR_WHATSAPP_WEB).toContain('nome e sobrenome');
    expect(INSTRUCOES_PESQUISADOR_WHATSAPP_WEB).toContain('data do ocorrido');
    expect(INSTRUCOES_PESQUISADOR_WHATSAPP_WEB).toContain('agradecimento');
    expect(INSTRUCOES_PESQUISADOR_WHATSAPP_WEB).toContain('salvar_print_para_usuario');
    expect(INSTRUCOES_PESQUISADOR_WHATSAPP_WEB).toContain('Inferência semântica obrigatória');
  });

  it('cancela busca antiga presa automaticamente em pedido de print ou forcarNovaBusca e remove aberturas artificiais de LLM', async () => {
    const cancelarPesquisaEmAndamento = vi.fn().mockReturnValue(true);
    const modeloRapido = new ScriptedModel([
      [assistantMessage(JSON.stringify({
        ok: true,
        emAndamentoSegundoPlano: false,
        resumoExecutivo: 'Print da Bruna Colussi capturado.',
        casos: [],
        printsCapturados: [{ printId: 'prt_bruna', legenda: 'Conversa da Bruna Colussi em 30/09' }],
        oportunidadesRelacionadas: [],
        proximaAcaoAutomatica: PROXIMA_ACAO_NENHUMA
      }))]
    ]);

    const tools = criarFerramentasPesquisaSubagentes({
      habilitarSubagentesPesquisa: true,
      modeloPesquisador: modeloRapido,
      pesquisadorWhatsappDeps: { varrerComprovantes: vi.fn() },
      consultarPesquisaEmAndamento: () => ({ emAndamento: true, iniciadoHaSeg: 120, conversasAbertas: 5 }),
      cancelarPesquisaEmAndamento
    }, vi.fn());

    const pesqTool = tools.find(t => t.name === 'pesquisar_contexto_whatsapp') as unknown as {
      invoke: (ctx: unknown, args: string) => Promise<unknown>;
    };
    const outRaw = await pesqTool.invoke({}, JSON.stringify({
      objetivo: 'Tirar print da conversa da Bruna Colussi',
      forcarNovaBusca: true
    }));
    const out = (typeof outRaw === 'string' ? JSON.parse(outRaw) : outRaw) as { ok: boolean; printsCapturados: Array<{ printId: string }> };

    expect(cancelarPesquisaEmAndamento).toHaveBeenCalledTimes(1);
    expect(out.ok).toBe(true);
    expect(out.printsCapturados[0]?.printId).toBe('prt_bruna');

    // Guardrail não bloqueia relato factual de PDF/documento enviado por paciente após pesquisa WhatsApp
    expect(
      respostaCompativelComFerramentas(
        'O documento foi enviado pela Bruna em 30 de setembro às 17h23.',
        [{ nome: 'pesquisar_contexto_whatsapp', codigo: 'PESQUISA_WHATSAPP_CONCLUIDA', duracaoMs: 10 }]
      )
    ).toBe(true);

    // Higienização limpa bajulação de call center e códigos técnicos sem apagar explicações reais
    expect(humanizarSaidaWhatsApp('Claro! As datas estavam invertidas.')).toBe('As datas estavam invertidas.');
    expect(humanizarSaidaWhatsApp('Não consegui abrir tudo agora (TIMEOUT_PESQUISA).')).toBe('Não consegui abrir tudo agora.');
  });
});
