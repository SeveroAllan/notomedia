/**
 * Cache local do histórico extraído do WhatsApp Web e porta do navegador virtual.
 * Permite que o Executor extraia a conversa inteira via código uma única vez
 * e o Validador consulte âncoras + margem em memória sem re-navegar na tela.
 */

import crypto from 'node:crypto';
import type { MensagemHistoricoExtraida } from '../regras/avaliar-rubrica-loop.js';

export interface RegistroNotaFiscalSimples {
  readonly nf_id: string;
  readonly paciente_nome: string;
  readonly valor: number;
  readonly status: 'emitida' | 'pendente' | 'cancelada';
  readonly enviada_whatsapp: boolean;
  readonly emitida_em: string;
}

export interface PortaFontesDominioHarness {
  abrirConversaWpp(contatoQuery: string): Promise<{ chatId: string; contatoNome: string }>;
  extrairHistoricoWpp(chatId: string): Promise<MensagemHistoricoExtraida[]>;
  consultarNotasPaciente(pacienteNome: string): Promise<RegistroNotaFiscalSimples[]>;
  emitirNfse?(params: { pacienteNome: string; valor: number; idempotencyKey: string }): Promise<{ nfId: string }>;
}

export class RepositorioHistoricoWppCache {
  private readonly mapas = new Map<string, MensagemHistoricoExtraida[]>();

  salvar(chatId: string, mensagens: readonly MensagemHistoricoExtraida[]): string {
    const chave = `wpp_${chatId}_${crypto.randomUUID().slice(0, 8)}`;
    this.mapas.set(chave, [...mensagens]);
    return chave;
  }

  obter(chave: string): MensagemHistoricoExtraida[] {
    return this.mapas.get(chave) ?? [];
  }
}

export function criarFontesDominioEmMemoria(params?: {
  conversas?: Record<string, { chatId: string; contatoNome: string; mensagens: MensagemHistoricoExtraida[] }>;
  notas?: RegistroNotaFiscalSimples[];
}): PortaFontesDominioHarness {
  const conversas = params?.conversas ?? {
    ana: {
      chatId: 'chat-ana-01',
      contatoNome: 'Ana Paula',
      mensagens: [
        { message_id: 'm1', remetente: 'paciente', data: '2026-11-27', hora: '09:50', texto: 'Bom dia!' },
        { message_id: 'm2', remetente: 'paciente', data: '2026-11-27', hora: '09:52', texto: 'Pode emitir a nota da consulta de 350 reais?' },
        { message_id: 'm3', remetente: 'paciente', data: '2026-11-27', hora: '09:53', texto: 'Meu CPF é 111.222.333-44' },
        { message_id: 'm4', remetente: 'clinica', data: '2026-11-27', hora: '10:05', texto: 'Combinado Ana, vamos verificar!' }
      ]
    }
  };
  const notas = params?.notas ?? [];
  const emitidasPorChave = new Map<string, string>();

  return {
    async abrirConversaWpp(contatoQuery: string) {
      const q = contatoQuery.toLowerCase();
      for (const item of Object.values(conversas)) {
        if (item.contatoNome.toLowerCase().includes(q) || item.chatId.toLowerCase().includes(q)) {
          return { chatId: item.chatId, contatoNome: item.contatoNome };
        }
      }
      throw new Error(`Conversa não encontrada no WhatsApp Web para "${contatoQuery}".`);
    },

    async extrairHistoricoWpp(chatId: string) {
      for (const item of Object.values(conversas)) {
        if (item.chatId === chatId) return [...item.mensagens];
      }
      throw new Error(`Histórico indisponível para chatId "${chatId}".`);
    },

    async consultarNotasPaciente(pacienteNome: string) {
      const q = pacienteNome.toLowerCase();
      return notas.filter(n => n.paciente_nome.toLowerCase().includes(q));
    },

    async emitirNfse({ pacienteNome, valor, idempotencyKey }) {
      const existente = emitidasPorChave.get(idempotencyKey);
      if (existente) return { nfId: existente };
      const nfId = `nf-${Date.now()}`;
      emitidasPorChave.set(idempotencyKey, nfId);
      notas.push({
        nf_id: nfId,
        paciente_nome: pacienteNome,
        valor,
        status: 'emitida',
        enviada_whatsapp: false,
        emitida_em: new Date().toISOString()
      });
      return { nfId };
    }
  };
}
