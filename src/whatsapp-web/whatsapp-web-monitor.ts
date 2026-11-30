/**
 * Monitor leve em segundo plano da sessão aberta no WhatsApp Web: verifica chats
 * não lidos ou atualizados no topo da barra lateral e dispara o mesmo gatilho de
 * mensagens recebidas (`aoReceberMensagemPaciente`) sem depender da Evolution.
 */

import {
  abrirConversaPorTituloOuTelefone,
  extrairChatsVisiveisDom,
  rolarEColetarConversaWweb
} from './whatsapp-web-leitor-dom.js';
import { extrairTelefoneDeTituloOuJid, gerarJidSinteticoContato } from './whatsapp-web-parser.js';
import type { SessaoWhatsappWebAtiva } from './whatsapp-web-tipos.js';
import type { MensagemPacienteConsultorio } from '../whatsapp/webhook-pareamento.js';

export async function verificarNovasMensagensSessaoWweb(
  sessao: SessaoWhatsappWebAtiva,
  aoReceber?: (msg: MensagemPacienteConsultorio) => Promise<void>
): Promise<void> {
  if (!sessao.conectado || !aoReceber) return;
  const chats = await extrairChatsVisiveisDom(sessao.page, 12);

  if (!sessao.monitorSemeado) {
    // Semeia apenas pelo resumo visível da barra lateral para não travar a fila
    // do navegador abrindo 5 conversas logo no boot ou durante pedidos do agente.
    for (const c of chats.slice(0, 10)) {
      const jid = gerarJidSinteticoContato(c.titulo);
      sessao.mapaJidTitulo.set(jid, c.titulo);
      sessao.idsVistosMonitor.add(`seed:${jid}:${c.horario}:${c.preview.slice(0, 40)}`);
    }
    sessao.monitorSemeado = true;
    return;
  }

  for (const chat of chats.filter(c => c.naoLidas > 0).slice(0, 4)) {
    const jid = gerarJidSinteticoContato(chat.titulo);
    sessao.mapaJidTitulo.set(jid, chat.titulo);
    const abriu = await abrirConversaPorTituloOuTelefone(sessao.page, sessao, jid);
    if (!abriu) continue;

    const col = await rolarEColetarConversaWweb(sessao.page, sessao, { jidConversa: jid, maxScrolls: 2 });
    const tel = extrairTelefoneDeTituloOuJid(chat.titulo) ?? '';

    for (const midia of col.midias) {
      if (midia.fromMe || sessao.idsVistosMonitor.has(midia.id)) continue;
      sessao.idsVistosMonitor.add(midia.id);
      await aoReceber({
        instancia: sessao.nomeInstancia,
        mensagemId: midia.id,
        telefoneRemetente: extrairTelefoneDeTituloOuJid(midia.remoteJid) ?? tel,
        remoteJid: midia.remoteJid,
        tipoMidia: midia.tipoMidia,
        texto: midia.caption ?? '',
        mimetype: midia.mimetype,
        nomeArquivo: midia.fileName
      }).catch(() => undefined);
    }

    for (const msg of col.mensagensTexto) {
      if (msg.fromMe || sessao.idsVistosMonitor.has(msg.id)) continue;
      sessao.idsVistosMonitor.add(msg.id);
      await aoReceber({
        instancia: sessao.nomeInstancia,
        mensagemId: msg.id,
        telefoneRemetente: tel,
        remoteJid: jid,
        tipoMidia: 'texto',
        texto: msg.texto
      }).catch(() => undefined);
    }
  }
}
