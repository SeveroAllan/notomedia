/**
 * Coletor determinístico de evidências para Subagente e Validador. Executa
 * apenas as tools de leitura permitidas pela montagem do Harness, salvando o
 * histórico do WhatsApp Web em cache para recortes com margem.
 */

import { recortarJanelaHistorico, type MensagemHistoricoExtraida } from '../regras/avaliar-rubrica-loop.js';
import type { EvidenciaAncora } from '../regras/harness-schemas.js';
import type {
  PortaFontesDominioHarness,
  RegistroNotaFiscalSimples,
  RepositorioHistoricoWppCache
} from './repositorio-historico-wpp.js';

export interface ContextoColetadoSubagente {
  readonly chatId: string | null;
  readonly contatoNome: string | null;
  readonly historicoCacheKey: string | null;
  readonly mensagensExtraidas: MensagemHistoricoExtraida[];
  readonly notasEncontradas: RegistroNotaFiscalSimples[];
}

export async function coletarContextoPermitidoSubagente(params: {
  alvoContato: string;
  toolsInjetadas: readonly string[];
  fontes: PortaFontesDominioHarness;
  cacheWpp: RepositorioHistoricoWppCache;
}): Promise<ContextoColetadoSubagente> {
  const permitidas = new Set(params.toolsInjetadas);
  let chatId: string | null = null;
  let contatoNome: string | null = null;
  let mensagensExtraidas: MensagemHistoricoExtraida[] = [];
  let historicoCacheKey: string | null = null;
  let notasEncontradas: RegistroNotaFiscalSimples[] = [];

  if (permitidas.has('abrir_conversa_wpp') && params.alvoContato.trim()) {
    try {
      const conversa = await params.fontes.abrirConversaWpp(params.alvoContato);
      chatId = conversa.chatId;
      contatoNome = conversa.contatoNome;
    } catch {
      chatId = null;
    }
  }

  if (chatId && permitidas.has('extrair_historico_wpp')) {
    mensagensExtraidas = await params.fontes.extrairHistoricoWpp(chatId);
    historicoCacheKey = params.cacheWpp.salvar(chatId, mensagensExtraidas);
  }

  if (permitidas.has('consultar_notas_paciente') && params.alvoContato.trim()) {
    notasEncontradas = await params.fontes.consultarNotasPaciente(params.alvoContato);
  }

  return { chatId, contatoNome, historicoCacheKey, mensagensExtraidas, notasEncontradas };
}

export async function auditarEvidenciasNaFonte(params: {
  evidencias: readonly EvidenciaAncora[];
  alvoContato: string;
  fontes: PortaFontesDominioHarness;
  cacheWpp: RepositorioHistoricoWppCache;
}): Promise<{
  janelasConferencia: Array<{
    evidencia_id: string;
    mensagens_janela: MensagemHistoricoExtraida[];
    houve_corte_antes: boolean;
    houve_corte_depois: boolean;
  }>;
  notasReais: RegistroNotaFiscalSimples[];
}> {
  const janelasConferencia = params.evidencias.map(ev => {
    const todas = params.cacheWpp.obter(ev.historico_cache_key);
    const janela = recortarJanelaHistorico({
      mensagens: todas,
      anchorMessageIds: ev.message_ids
    });
    return {
      evidencia_id: ev.id,
      mensagens_janela: janela.recorte,
      houve_corte_antes: janela.houveCorteAntes,
      houve_corte_depois: janela.houveCorteDepois
    };
  });

  const notasReais = params.alvoContato.trim()
    ? await params.fontes.consultarNotasPaciente(params.alvoContato)
    : [];

  return { janelasConferencia, notasReais };
}
