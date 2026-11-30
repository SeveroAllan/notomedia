/**
 * Regras puras do cadastro direto pelo WhatsApp (entrada alternativa ao
 * front-end web): normalização do telefone, decisão de envio/reenvio do código
 * de pareamento com cooldown e formatação dos balões no padrão de voz do Noto.
 * Sem I/O para permanecer diretamente testável.
 */

export const COOLDOWN_CODIGO_CONEXAO_MS = 25_000;

export type DecisaoCadastroDiretoWhatsapp =
  | 'enviar_inicial'
  | 'reenviar_codigo'
  | 'em_cooldown'
  | 'seguir_agente';

export function normalizarTelefoneCadastroWhatsapp(telefone: string): string | null {
  const digitos = telefone.replace(/\D/g, '');
  if (digitos.length < 10 || digitos.length > 13) return null;
  if (digitos.startsWith('55') && (digitos.length === 12 || digitos.length === 13)) {
    return digitos;
  }
  // Somente telefones locais brasileiros (DDD 11-99 + 8 dígitos fixo ou 9 + 8 dígitos celular).
  if (digitos.length === 11 && /^[1-9]{2}9\d{8}$/.test(digitos)) {
    return `55${digitos}`;
  }
  if (digitos.length === 10 && /^[1-9]{2}[2-9]\d{7}$/.test(digitos)) {
    return `55${digitos}`;
  }
  // Números internacionais não-brasileiros (ex.: +1 EUA) não entram no cadastro fiscal BR.
  return null;
}

export function decidirAcaoCadastroDiretoWhatsapp(entrada: {
  contaRecemCriada: boolean;
  whatsappConectado: boolean;
  textoMensagem: string;
  ultimoEnvioEmMs: number | null;
  agoraMs: number;
  cooldownMs?: number;
}): DecisaoCadastroDiretoWhatsapp {
  if (entrada.whatsappConectado) return 'seguir_agente';
  if (entrada.contaRecemCriada) return 'enviar_inicial';
  if (entrada.ultimoEnvioEmMs === null) return 'enviar_inicial';

  const limite = entrada.cooldownMs ?? COOLDOWN_CODIGO_CONEXAO_MS;
  const decorrido = Math.max(0, entrada.agoraMs - entrada.ultimoEnvioEmMs);
  if (decorrido < limite) return 'em_cooldown';

  return 'reenviar_codigo';
}

export function formatarCodigoConexaoVisual(pairingCode: string): string {
  const limpo = pairingCode.trim().toUpperCase();
  if (/^[A-Z0-9]{8}$/.test(limpo)) {
    return `${limpo.slice(0, 4)}-${limpo.slice(4)}`;
  }
  return limpo;
}

export function formatarBaloesCodigoConexaoWhatsapp(entrada: {
  pairingCode: string;
  contaNova: boolean;
}): string[] {
  const codigo = formatarCodigoConexaoVisual(entrada.pairingCode);
  if (entrada.contaNova) {
    return [
      'Criei sua conta no Noto. Para conectar seu WhatsApp, abra Aparelhos conectados > Conectar um aparelho > Conectar com número de telefone e digite este código:',
      codigo,
      'Assim que conectar, eu sigo com você por aqui. Se o código expirar, é só me avisar que gero outro.'
    ];
  }
  return [
    'Gerei um código novo para conectar seu WhatsApp (Aparelhos conectados > Conectar um aparelho > Conectar com número de telefone):',
    codigo,
    'Me avisa se precisar de outro.'
  ];
}

export function formatarBaloesCooldownCodigoConexao(): string[] {
  return [
    'Use o código que acabei de mandar. Se expirou, aguarde alguns segundos e me peça outro.'
  ];
}

export function formatarBaloesFalhaCodigoConexao(entrada: {
  contaNova: boolean;
  painelUrl?: string | null;
}): string[] {
  const inicio = entrada.contaNova
    ? 'Criei sua conta no Noto, mas não consegui gerar o código de conexão agora.'
    : 'Não consegui gerar um novo código de conexão agora.';
  const url = entrada.painelUrl?.trim();
  if (url && /^https?:\/\//i.test(url)) {
    return [
      inicio,
      'Se preferir, dá para conectar pelo QR Code na página de acesso:',
      url
    ];
  }
  return [
    inicio,
    'Me manda uma mensagem daqui a pouco que eu tento gerar de novo.'
  ];
}
