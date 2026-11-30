/**
 * Constantes operacionais e catálogo declarativo de ferramentas do Harness.
 * Isolado sem leitura de `process.env` para manter regras puras e testes
 * determinísticos independentes de ambiente.
 */

export const URL_BASE_NVIDIA_NIM = 'https://integrate.api.nvidia.com/v1';
export const MODELO_NVIDIA_ULTRA = 'nvidia/nemotron-3-ultra-550b-a55b';
export const MODELO_VALIDADOR_PADRAO = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
export const MODELO_SINTETIZADOR_PADRAO = 'nvidia/nemotron-3.5-bolt-e4b';
export const MAX_TOKENS_THINKING_PROFUNDO = 8192;
export const RECURSION_LIMIT_PADRAO = 3;
export const DEBOUNCE_BALOES_PADRAO_MS = 6500;
export const DEBOUNCE_PREAMBULO_MS = 30000;
export const DEBOUNCE_RAJADA_MS = 8000;
export const TTL_DIGITANDO_MS = 12000;
export const GRACA_APOS_PAUSAR_MS = 1500;
export const MAX_ESPERA_COALESCENCIA_MS = 45000;
export const MARGEM_JANELA_HISTORICO_PADRAO = 4;
export const TELEFONES_AUTORIZADOS_PADRAO = ['5551993904763'] as const;
export const URL_DOCKER_EVOLUTION_PADRAO = 'http://127.0.0.1:8080';
export const CHAVE_DOCKER_EVOLUTION_PADRAO = 'notowhats_secret_key';
export const INSTANCIA_DOCKER_EVOLUTION_PADRAO = 'olheiro_noto';

export type NivelPermissao = 'ler' | 'escrever' | 'executar' | 'excluir';

export interface DefinicaoToolHarness {
  readonly nome: string;
  readonly descricao: string;
  readonly permissaoExigida: NivelPermissao;
  readonly risco: 'low' | 'medium' | 'high';
  readonly exigeIdempotencia: boolean;
}

export const CATALOGO_TOOLS_HARNESS: readonly DefinicaoToolHarness[] = [
  {
    nome: 'abrir_conversa_wpp',
    descricao: 'Localiza e abre a conversa de um contato específico no WhatsApp Web virtual.',
    permissaoExigida: 'ler',
    risco: 'low',
    exigeIdempotencia: false
  },
  {
    nome: 'extrair_historico_wpp',
    descricao: 'Extrai via código o histórico estruturado da conversa aberta e salva em cache.',
    permissaoExigida: 'ler',
    risco: 'low',
    exigeIdempotencia: false
  },
  {
    nome: 'ler_janela_conversa',
    descricao: 'Lê um recorte + margem de mensagens do histórico já salvo em cache.',
    permissaoExigida: 'ler',
    risco: 'low',
    exigeIdempotencia: false
  },
  {
    nome: 'consultar_notas_paciente',
    descricao: 'Consulta notas emitidas, pendentes ou canceladas de um paciente no repositório.',
    permissaoExigida: 'ler',
    risco: 'low',
    exigeIdempotencia: false
  },
  {
    nome: 'consultar_status_nf',
    descricao: 'Verifica status de autorização de uma NFS-e específica.',
    permissaoExigida: 'ler',
    risco: 'low',
    exigeIdempotencia: false
  },
  {
    nome: 'enviar_qr_ou_codigo_wpp',
    descricao: 'Envia QR Code ou código de pareamento do WhatsApp Web ao contratante via Evolution.',
    permissaoExigida: 'escrever',
    risco: 'medium',
    exigeIdempotencia: true
  },
  {
    nome: 'emitir_nfse',
    descricao: 'Executa a emissão fiscal de uma NFS-e (ação irreversível, exige idempotência).',
    permissaoExigida: 'executar',
    risco: 'high',
    exigeIdempotencia: true
  },
  {
    nome: 'enviar_nf_whatsapp',
    descricao: 'Envia a NFS-e emitida ao paciente ou contratante pelo WhatsApp.',
    permissaoExigida: 'escrever',
    risco: 'high',
    exigeIdempotencia: true
  },
  {
    nome: 'cancelar_rascunho_nf',
    descricao: 'Exclui um rascunho pendente antes da transmissão fiscal.',
    permissaoExigida: 'excluir',
    risco: 'high',
    exigeIdempotencia: true
  }
];
