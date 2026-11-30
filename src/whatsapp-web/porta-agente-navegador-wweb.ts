/**
 * Porta (interface pequena) de operação humana no WhatsApp Web pelo agente
 * pesquisador: listar/rolar chats, pesquisar, abrir conversa, abrir perfil do
 * contato, voltar à página inicial, interagir visualmente em modo somente
 * leitura, inspecionar anexos e capturar prints sob demanda.
 */

export interface ItemConversaListaWweb {
  readonly titulo: string;
  readonly remoteJid: string;
  readonly telefone: string | null;
  readonly preview: string;
  readonly horario: string;
  readonly naoLidas: number;
}

export interface MensagemLidaWweb {
  readonly mensagemId: string;
  readonly remetente: 'clinica' | 'paciente';
  readonly horarioBr: string;
  readonly dataIso: string;
  readonly texto: string;
  readonly anexo: null | {
    readonly tipo: 'imagem' | 'pdf' | 'xml' | 'audio';
    readonly nomeArquivo: string | null;
  };
}

export interface ConversaAbertaWweb {
  readonly ok: boolean;
  readonly titulo: string | null;
  readonly remoteJid: string | null;
  readonly telefone: string | null;
  readonly mensagens: readonly MensagemLidaWweb[];
  readonly haMaisAntigas: boolean;
  readonly periodoMaisAntigoIso?: string | null;
  readonly totalMensagensLidas?: number;
  readonly motivo?: string;
}

export interface PerfilContatoWweb {
  readonly ok: boolean;
  readonly nomePerfil: string | null;
  readonly nomePublico: string | null;
  readonly telefone: string | null;
  readonly recado: string | null;
  readonly temFotoPerfil: boolean;
  readonly resumoMidiasLinksDocs: string | null;
  readonly motivo?: string;
}

export type AcaoTelaHumanaWweb =
  | { readonly tipo: 'clicar_coordenada'; readonly x: number; readonly y: number }
  | { readonly tipo: 'clicar_texto'; readonly texto: string }
  | {
      readonly tipo: 'rolar_area';
      readonly area: 'lista_conversas' | 'conversa' | 'painel_direito' | 'tela';
      readonly direcao: 'cima' | 'baixo';
      readonly pixels?: number;
    }
  | {
      readonly tipo: 'pressionar_tecla';
      readonly tecla: 'Escape' | 'ArrowDown' | 'ArrowUp' | 'PageDown' | 'PageUp' | 'Home';
    };

export interface ResultadoAcaoTelaHumanaWweb {
  readonly ok: boolean;
  readonly acaoExecutada: string;
  readonly detalhe: string;
  readonly viewport?: { readonly largura: number; readonly altura: number };
}

export interface ResultadoAnexoWweb {
  readonly ok: boolean;
  readonly tipo: 'imagem' | 'pdf' | 'xml' | 'desconhecido';
  readonly ehComprovante?: boolean;
  readonly ehNfseAnterior?: boolean;
  readonly midiaExpirada?: boolean;
  readonly dadosComprovante?: {
    readonly nomePagador: string | null;
    readonly cpfPagadorMascarado: string | null;
    readonly valorCentavos: number | null;
    readonly dataPagamento: string | null;
    readonly identificadorTransacao: string | null;
  };
  readonly dadosNfse?: {
    readonly tomadorNome: string | null;
    readonly tomadorCpfMascarado: string | null;
    readonly dataEmissao: string | null;
    readonly valorCentavos: number | null;
    readonly chaveAcesso: string | null;
  };
  readonly textoExtraidoCurto?: string | null;
  readonly motivo?: string;
  /** Uso exclusivo interno para gravação criptografada; removido antes do retorno à LLM. */
  readonly cpfValidadoInterno?: string | null;
  readonly nomeCompletoInterno?: string | null;
  readonly emailInterno?: string | null;
  readonly cepInterno?: string | null;
}

export interface PortaAgenteNavegadorWweb {
  readonly instancia: string;
  listarConversasVisiveis(opcoes?: {
    readonly rolarListaParaBaixo?: boolean;
    readonly carregarMaisAntigas?: boolean;
    readonly diasJanela?: number;
    readonly maxItens?: number;
  }): Promise<{ ok: boolean; conversas: readonly ItemConversaListaWweb[]; motivo?: string }>;
  pesquisarConversas(termo: string): Promise<{
    ok: boolean;
    conversas: readonly ItemConversaListaWweb[];
    motivo?: string;
  }>;
  abrirConversa(
    alvo: string,
    opcoes?: { readonly diasHistorico?: number; readonly maxScrolls?: number }
  ): Promise<ConversaAbertaWweb>;
  rolarConversaParaCima(passos?: number): Promise<ConversaAbertaWweb>;
  inspecionarAnexo(mensagemId: string): Promise<ResultadoAnexoWweb>;
  capturarTelaVisual(): Promise<{
    ok: boolean;
    imagemBase64Jpeg?: string;
    largura?: number;
    altura?: number;
    motivo?: string;
  }>;
  interagirOuFecharAviso?(opcoes?: {
    readonly textoBotao?: string;
  }): Promise<{ ok: boolean; fechado: boolean; detalhe: string }>;
  abrirPerfilContato?(opcoes?: { readonly fecharAposLeitura?: boolean }): Promise<PerfilContatoWweb>;
  listarDocumentosMidiasContato?(aba?: 'documentos' | 'midia'): Promise<{
    readonly ok: boolean;
    readonly aba: 'documentos' | 'midia';
    readonly itens: readonly string[];
    readonly motivo?: string;
  }>;
  voltarPaginaInicial?(): Promise<{ ok: boolean; detalhe: string }>;
  executarAcaoTela?(acao: AcaoTelaHumanaWweb): Promise<ResultadoAcaoTelaHumanaWweb>;
}
