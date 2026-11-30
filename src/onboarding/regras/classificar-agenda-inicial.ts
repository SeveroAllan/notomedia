/**
 * Regras puras para descobrir qual agenda o médico usa antes de conectar o
 * WhatsApp. Sem agenda digital (direto pelo WhatsApp/papel) roteia para o
 * WhatsApp Web no navegador virtual; com agenda digital mantém Evolution API.
 * Isolado de banco e HTTP para ser testável em memória.
 */

export type DecisaoAgendaInicial =
  | {
      readonly definida: true;
      readonly usaAgendaFisica: boolean;
      readonly nomeAgenda: string;
      readonly canalWhatsapp: 'evolution' | 'whatsapp_web';
    }
  | { readonly definida: false };

const AGENDAS_DIGITAIS_CONHECIDAS: ReadonlyArray<{ regex: RegExp; nome: string }> = [
  { regex: /\btribe\s*md\b|\btribemd\b|\btribe\b/i, nome: 'TribeMD' },
  { regex: /\bamplimed\b/i, nome: 'Amplimed' },
  { regex: /\biclinic\b/i, nome: 'iClinic' },
  { regex: /\bgest[aã]o\s*ds\b|\bgestaods\b/i, nome: 'GestãoDS' },
  { regex: /\bfeegow\b/i, nome: 'Feegow' },
  { regex: /\bdoctoralia\b/i, nome: 'Doctoralia' },
  { regex: /\bninsa[uú]de\b|\bninsaude\b/i, nome: 'Ninsaúde' },
  { regex: /\bcl[ií]nica\s+nas\s+nuvens\b/i, nome: 'Clínica nas Nuvens' },
  { regex: /\bshosp\b/i, nome: 'Shosp' },
  { regex: /\bprontu[aá]rio\s+verde\b/i, nome: 'Prontuário Verde' },
  { regex: /\bmedplus\b/i, nome: 'MedPlus' },
  { regex: /\bsimples\s*dental\b/i, nome: 'SimplesDental' },
  { regex: /\bgoogle\s+(?:agenda|calendar)\b/i, nome: 'Google Agenda' },
  { regex: /\b(?:consult[oó]rio\s+live|hi\s*doctor|hidoctor|prodoctor|medicinia|sigo|conexa|amigo\s*tech)\b/i, nome: 'Agenda digital' }
];

const PADRAO_SEM_AGENDA_DIGITAL =
  /\b(?:sem\s+agenda|n[aã]o\s+(?:uso|tenho)\s+(?:agenda(?:\s+digital)?|sistema)|agenda\s+f[ií]sica|papel|caderno|manual|planilha|excel|direto\s+(?:no|pelo)\s+whatsapp|s[oó]\s+(?:pelo|no)\s+whatsapp|somente\s+whatsapp|apenas\s+whatsapp|uso\s+o\s+pr[oó]prio\s+whatsapp|tudo\s+(?:no|pelo)\s+whatsapp)\b/i;

const PADRAO_SISTEMA_DIGITAL_GENERICO =
  /\b(?:agenda\s+digital|sistema\s+de\s+agenda|outro\s+sistema|software\s+(?:m[eé]dico|de\s+agenda)|uso\s+um\s+sistema)\b/i;

export function classificarRespostaAgendaInicial(texto: string): DecisaoAgendaInicial {
  const limpo = texto.trim();
  if (!limpo) return { definida: false };

  const negandoDigital = PADRAO_SEM_AGENDA_DIGITAL.test(limpo);
  for (const item of AGENDAS_DIGITAIS_CONHECIDAS) {
    if (item.regex.test(limpo) && !/\bn[aã]o\s+uso\b/i.test(limpo)) {
      return {
        definida: true,
        usaAgendaFisica: false,
        nomeAgenda: item.nome,
        canalWhatsapp: 'evolution'
      };
    }
  }

  if (negandoDigital) {
    return {
      definida: true,
      usaAgendaFisica: true,
      nomeAgenda: 'WhatsApp / Agenda física',
      canalWhatsapp: 'whatsapp_web'
    };
  }

  if (PADRAO_SISTEMA_DIGITAL_GENERICO.test(limpo)) {
    return {
      definida: true,
      usaAgendaFisica: false,
      nomeAgenda: 'Agenda digital',
      canalWhatsapp: 'evolution'
    };
  }

  if (/^whatsapp$/i.test(limpo.replace(/[.!?]/g, ''))) {
    return {
      definida: true,
      usaAgendaFisica: true,
      nomeAgenda: 'WhatsApp / Agenda física',
      canalWhatsapp: 'whatsapp_web'
    };
  }

  return { definida: false };
}

export function formatarBaloesPerguntaAgendaInicial(contaNova: boolean): string[] {
  const abertura = contaNova
    ? 'Criei sua conta no Noto. Antes de conectar seu WhatsApp, qual agenda você usa no consultório?'
    : 'Antes de conectar seu WhatsApp, me confirma qual agenda você usa no consultório?';
  return [
    abertura,
    'Pode me dizer o nome da agenda digital (como TribeMD, Amplimed, iClinic) ou se faz tudo direto pelo WhatsApp ou agenda de papel.'
  ];
}

export function formatarBaloesCodigoWhatsappWeb(entrada: {
  pairingCode: string;
  painelUrl?: string | null;
}): string[] {
  const codigo = entrada.pairingCode.trim().toUpperCase();
  const formatado = /^[A-Z0-9]{8}$/.test(codigo) ? `${codigo.slice(0, 4)}-${codigo.slice(4)}` : codigo;
  const baloes = [
    'Como seu consultório não usa agenda digital, vou conectar pelo WhatsApp Web no navegador seguro para ler também o histórico mais antigo das conversas.',
    `Abra no celular Aparelhos conectados > Conectar um aparelho > Conectar com número de telefone e digite este código:\n${formatado}`
  ];
  const url = entrada.painelUrl?.trim();
  if (url && /^https?:\/\//i.test(url)) {
    baloes.push(`Se preferir escanear o QR Code ao vivo, acesse a página segura:\n${url}`);
  }
  return baloes;
}

export function formatarBaloesFalhaWhatsappWeb(painelUrl?: string | null): string[] {
  const url = painelUrl?.trim();
  if (url && /^https?:\/\//i.test(url)) {
    return [
      'Não consegui gerar o código de 8 dígitos pelo WhatsApp Web agora.',
      'Você pode conectar escaneando o QR Code ao vivo pela página segura:',
      url
    ];
  }
  return ['Não consegui iniciar a conexão do WhatsApp Web agora. Tente novamente em instantes.'];
}
