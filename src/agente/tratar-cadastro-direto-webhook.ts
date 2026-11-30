/**
 * Orquestra o fluxo de cadastro direto pelo WhatsApp dentro do webhook do
 * agente: marca mensagem lida, mantém presença de digitação, aplica
 * idempotência por mensagem e envia os balões do código de conexão. Separado
 * de `webhook.ts` para manter o roteador enxuto e cada fluxo com escopo único.
 */

import type pg from 'pg';
import { contemCredencialAgenda } from '../cofre/links.js';
import type {
  EntradaCadastroDiretoWhatsapp,
  ResultadoCadastroDiretoWhatsapp
} from '../onboarding/fluxos/cadastro-direto-whatsapp.js';
import {
  finalizarMensagemConversa,
  registrarBalaoConversa,
  reservarMensagemConversa
} from './estado-conversa.js';
import type { ServicoMemoriaConversa } from './memoria/gerenciar-memoria-conversa.js';

export interface ChaveMensagemCadastroDireto {
  readonly id: string;
  readonly remoteJid: string;
  readonly fromMe: boolean;
}

export interface ExecutarCadastroDiretoWebhookDeps {
  readonly pool: pg.Pool;
  readonly persistirConversa?: boolean;
  readonly cadastroDiretoWhatsapp: (
    entrada: EntradaCadastroDiretoWhatsapp
  ) => Promise<ResultadoCadastroDiretoWhatsapp>;
  readonly enviar: (telefone: string, texto: string, opcoes?: { linkPreview: false }) => Promise<boolean>;
  readonly serializarEnvio?: <T>(telefone: string, fn: () => Promise<T>) => Promise<T>;
  readonly pausaEntreBaloesMs?: number;
  readonly mostrarOnline?: boolean;
  readonly marcarLida?: (chave: ChaveMensagemCadastroDireto) => Promise<boolean>;
  readonly presenca?: (
    telefone: string,
    estado: 'available' | 'composing' | 'paused' | 'unavailable'
  ) => Promise<boolean>;
  readonly memoriaConversa?: ServicoMemoriaConversa;
}

export interface EntradaExecutarCadastroDiretoWebhook {
  readonly instancia: string;
  readonly chaveMensagem: ChaveMensagemCadastroDireto;
  readonly telefone: string;
  readonly texto: string;
  readonly contaIdInicial: string | null;
  readonly jaReservada: boolean;
  readonly mensagensVistas: Set<string>;
}

export type ResultadoExecutarCadastroDiretoWebhook =
  | { tratado: false; contaId: string | null }
  | { tratado: true; statusHttp: 200 | 503; contaId: string | null };

function registrarChaveVista(mensagensVistas: Set<string>, chave: string): void {
  mensagensVistas.add(chave);
  if (mensagensVistas.size <= 2500) return;
  const primeiro = mensagensVistas.values().next().value;
  if (primeiro) mensagensVistas.delete(primeiro);
}

async function enviarBaloesCadastroDireto(params: {
  deps: ExecutarCadastroDiretoWebhookDeps;
  entrada: EntradaExecutarCadastroDiretoWebhook;
  baloes: readonly string[];
  contaId: string | null;
  reservada: boolean;
  renovarPresenca: () => Promise<void>;
}): Promise<boolean> {
  const { deps, entrada, baloes, contaId, reservada, renovarPresenca } = params;
  if (!baloes.length) return false;
  let enviado = true;

  const enviarLote = async () => {
    const pausaBase = deps.pausaEntreBaloesMs ?? 0;
    for (let i = 0; i < baloes.length; i++) {
      const balao = baloes[i]!;
      if (i > 0 && pausaBase > 0) {
        void renovarPresenca();
        const espera = Math.min(700, Math.max(250, Math.round(pausaBase * 0.5 + balao.length * 4)));
        await new Promise(r => setTimeout(r, espera));
      }
      const ehUrl = /^https?:\/\/\S+$/i.test(balao.trim());
      const ok = ehUrl
        ? await deps.enviar(entrada.telefone, balao, { linkPreview: false })
        : await deps.enviar(entrada.telefone, balao);
      if (!ok) {
        enviado = false;
        break;
      }
      if (reservada && contaId) {
        await registrarBalaoConversa(deps.pool, contaId, entrada.instancia, entrada.chaveMensagem.id);
      }
    }
  };

  if (deps.serializarEnvio) {
    await deps.serializarEnvio(entrada.telefone, enviarLote);
  } else {
    await enviarLote();
  }
  return enviado;
}

export async function executarCadastroDiretoNoWebhook(
  deps: ExecutarCadastroDiretoWebhookDeps,
  entrada: EntradaExecutarCadastroDiretoWebhook
): Promise<ResultadoExecutarCadastroDiretoWebhook> {
  const chaveLocal = `${entrada.instancia}:${entrada.chaveMensagem.id}`;
  if (!entrada.contaIdInicial && entrada.mensagensVistas.has(chaveLocal)) {
    return { tratado: true, statusHttp: 200, contaId: null };
  }

  let digitando = false;
  let intervalo: ReturnType<typeof setInterval> | undefined;
  let presencaPendente: Promise<void> = Promise.resolve();
  const renovarPresenca = (): Promise<void> => {
    presencaPendente = presencaPendente.then(async () => {
      if (!digitando || !deps.presenca) return;
      try { await deps.presenca(entrada.telefone, 'composing'); } catch { /* Efeito opcional. */ }
    });
    return presencaPendente;
  };
  const iniciarPresenca = async () => {
    if (deps.mostrarOnline && deps.presenca) {
      void deps.presenca(entrada.telefone, 'available').catch(() => false);
    }
    try { await deps.marcarLida?.(entrada.chaveMensagem); } catch { /* Sem impacto. */ }
    if (!deps.presenca) return;
    digitando = true;
    await renovarPresenca();
    intervalo = setInterval(() => { void renovarPresenca(); }, 1500);
  };

  try {
    const direto = await deps.cadastroDiretoWhatsapp({
      telefone: entrada.telefone,
      textoMensagem: entrada.texto,
      aoAssumirAtendimento: iniciarPresenca
    });
    if (!direto.tratado) {
      return { tratado: false, contaId: direto.contaId ?? entrada.contaIdInicial };
    }

    registrarChaveVista(entrada.mensagensVistas, chaveLocal);
    const contaId = direto.contaId ?? entrada.contaIdInicial;
    let reservada = entrada.jaReservada;
    if (deps.persistirConversa && contaId && !reservada) {
      const okReserva = await reservarMensagemConversa(
        deps.pool, contaId, entrada.instancia, entrada.chaveMensagem.id
      );
      if (!okReserva) return { tratado: true, statusHttp: 200, contaId };
      reservada = true;
    }

    if (intervalo) {
      clearInterval(intervalo);
      intervalo = undefined;
    }
    const enviado = await enviarBaloesCadastroDireto({
      deps, entrada, baloes: direto.baloes, contaId, reservada, renovarPresenca
    });

    if (enviado && contaId && deps.memoriaConversa) {
      if (entrada.texto.trim() && !contemCredencialAgenda(entrada.texto)) {
        await deps.memoriaConversa.registrarMensagem(contaId, 'medico', entrada.texto).catch(() => false);
      }
      if (direto.resumoMemoria) {
        await deps.memoriaConversa.registrarMensagem(contaId, 'noto', direto.resumoMemoria).catch(() => false);
      }
    }
    if (reservada && contaId) {
      await finalizarMensagemConversa(deps.pool, contaId, entrada.instancia, entrada.chaveMensagem.id, enviado);
    }
    return { tratado: true, statusHttp: enviado ? 200 : 503, contaId };
  } finally {
    if (intervalo) {
      clearInterval(intervalo);
      intervalo = undefined;
    }
    if (digitando) {
      digitando = false;
      await presencaPendente.catch(() => {});
      await deps.presenca?.(entrada.telefone, 'paused').catch(() => false);
    }
  }
}
