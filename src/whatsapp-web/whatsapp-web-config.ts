/**
 * Constantes e timeouts do agente de navegador virtual do WhatsApp Web.
 * Isolado sem leitura de `process.env` para manter regras previsíveis e testáveis.
 */

export const PREFIXO_INSTANCIA_WWEB = 'wweb_';

export const URL_WHATSAPP_WEB = 'https://web.whatsapp.com/';

export const USER_AGENT_WHATSAPP_WEB =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const ARGUMENTOS_CHROMIUM_WWEB = [
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-blink-features=AutomationControlled',
  '--disable-sync',
  '--password-store=basic'
] as const;

export const TIMEOUT_CARREGAMENTO_WWEB_MS = 35_000;
export const TIMEOUT_ACAO_WWEB_MS = 12_000;
export const INTERVALO_POLL_CONEXAO_WWEB_MS = 2_500;
export const INTERVALO_MONITOR_MENSAGENS_WWEB_MS = 30_000;
export const MAX_SCROLLS_HISTORICO_PADRAO = 14;
export const MAX_CONVERSAS_VARREDURA_WWEB = 18;
export const LIMITE_CACHE_MIDIA_WWEB = 180;
