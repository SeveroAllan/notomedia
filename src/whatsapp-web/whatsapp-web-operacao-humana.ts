/**
 * Operações visuais e de navegação humana somente-leitura no WhatsApp Web:
 * abrir e extrair dados da página de perfil do contato, voltar à página inicial
 * e interagir livremente com elementos visíveis da tela (coordenadas, texto,
 * rolagem e teclas seguras), bloqueando qualquer escrita/envio/ação destrutiva.
 */

import type { Page } from 'playwright-core';
import type {
  AcaoTelaHumanaWweb,
  PerfilContatoWweb,
  ResultadoAcaoTelaHumanaWweb
} from './porta-agente-navegador-wweb.js';
import { dispensarModaisWweb } from './whatsapp-web-leitor-dom.js';

const REGEX_ACAO_PROIBIDA =
  /\b(?:enviar|send|apagar|excluir|deletar|delete|bloquear|block|denunciar|report|sair\s+do\s+grupo|desconectar|log\s*out|ligar|chamada|voice\s*call|video\s*call|gravar\s+mensagem|mensagem\s+de\s+voz)\b/i;

export function textoBotaoProibidoSomenteLeitura(texto: string): boolean {
  return REGEX_ACAO_PROIBIDA.test(texto.trim());
}

function normalizarTelefonePerfil(bruto: string | null): string | null {
  if (!bruto) return null;
  const digitos = bruto.replace(/\D/g, '');
  if (digitos.length < 10 || digitos.length > 15) return null;
  return digitos;
}

async function fecharPainelDireitoSeAberto(page: Page): Promise<void> {
  const btnFechar = page
    .locator('header [aria-label*="Fechar" i], header [aria-label*="Close" i], [data-icon="x"]')
    .last();
  if (await btnFechar.isVisible().catch(() => false)) {
    await btnFechar.click({ timeout: 2_000 }).catch(() => undefined);
    await page.waitForTimeout(250);
  }
}

export async function abrirELerPerfilContatoWweb(
  page: Page,
  opcoes?: { readonly fecharAposLeitura?: boolean }
): Promise<PerfilContatoWweb> {
  const temMain = await page.locator('#main header').first().isVisible().catch(() => false);
  if (!temMain) {
    return {
      ok: false,
      nomePerfil: null,
      nomePublico: null,
      telefone: null,
      recado: null,
      temFotoPerfil: false,
      resumoMidiasLinksDocs: null,
      motivo: 'NENHUMA_CONVERSA_ABERTA'
    };
  }

  const painelVisivel = () =>
    page.evaluate(() => {
      return [...document.querySelectorAll('span, div, h1, h2')].some(el => {
        if (el.closest('#side') || el.closest('#main')) return false;
        const t = (el.textContent || '').trim();
        return /^(?:Dados do contato|Contact info|Dados do grupo|Group info)$/i.test(t);
      });
    }).catch(() => false);

  let painelJaAberto = await painelVisivel();

  if (!painelJaAberto) {
    const tentativasClique = [
      page.locator('#main header span[dir="auto"]').first(),
      page.locator('#main header [role="button"]:has(span[dir="auto"])').first(),
      page.locator('#main header [title]').first()
    ];
    for (const alvo of tentativasClique) {
      if (!(await alvo.isVisible().catch(() => false))) continue;
      await alvo.click({ timeout: 3_500 }).catch(() => alvo.evaluate(el => (el as HTMLElement).click()).catch(() => undefined));
      await page.waitForTimeout(700);
      painelJaAberto = await painelVisivel();
      if (painelJaAberto) break;
    }
  }

  if (!painelJaAberto) {
    // Fallback pelo menu de 3 pontinhos do cabeçalho -> "Dados do contato".
    const btnMenu = page.locator('#main header [data-icon="menu"], #main header [aria-label*="Mais op" i], #main header [aria-label*="Menu" i]').last();
    if (await btnMenu.isVisible().catch(() => false)) {
      await btnMenu.click({ timeout: 2_500 }).catch(() => undefined);
      await page.waitForTimeout(350);
      const itemDados = page.locator('[role="application"] li, [role="button"], li').filter({ hasText: /^(?:Dados do contato|Contact info)$/i }).first();
      if (await itemDados.isVisible().catch(() => false)) {
        await itemDados.click({ timeout: 2_500 }).catch(() => undefined);
        await page.waitForTimeout(700);
      }
    }
  }

  const extraido = await page.evaluate(() => {
    const secoes = [...document.querySelectorAll('section, aside, div')].filter(el => {
      if (el.closest('#side') || el.closest('#main')) return false;
      const r = el.getBoundingClientRect();
      return r.width >= 260 && r.height >= 300 && r.left >= window.innerWidth * 0.45;
    });
    const painel = secoes.sort((a, b) => a.getBoundingClientRect().width - b.getBoundingClientRect().width)[0] ?? null;
    if (!painel) return null;

    const linhasBrutas = (((painel as HTMLElement).innerText || painel.textContent || '') as string)
      .split('\n')
      .map((l: string) => l.trim())
      .filter(Boolean);

    const regexTel = /^\+?\d[\d\s().-]{8,20}\d$/;
    const ignorar = /^(?:Dados do contato|Contact info|Pesquisar|Search|Áudio|Vídeo|Silenciar|Bloquear|Denunciar|Apagar conversa|Limpar conversa|Mensagens favoritas|Criptografia|Mensagens temporárias|Privacidade avançada|Conta comercial|Business account)$/i;

    let telefoneBruto: string | null = null;
    let nomePublico: string | null = null;
    let nomePerfil: string | null = null;
    let recado: string | null = null;
    let resumoMidiasLinksDocs: string | null = null;

    for (let i = 0; i < linhasBrutas.length; i++) {
      const linha = linhasBrutas[i]!;
      if (ignorar.test(linha)) continue;
      if (!telefoneBruto && regexTel.test(linha)) {
        telefoneBruto = linha;
        continue;
      }
      if (!nomePublico && linha.startsWith('~') && linha.length >= 2) {
        nomePublico = linha.slice(1).trim();
        continue;
      }
      if (/^Recado$|^About$/i.test(linha) && linhasBrutas[i + 1]) {
        recado = linhasBrutas[i + 1]!.slice(0, 160);
        continue;
      }
      if (/^M[ií]dia,?\s+links\s+e\s+docs|^Media,?\s+links\s+and\s+docs/i.test(linha)) {
        const prox = linhasBrutas[i + 1];
        resumoMidiasLinksDocs = prox && /^\d+$/.test(prox) ? `${linha}: ${prox}` : linha;
        continue;
      }
      if (!nomePerfil && i <= 6 && !regexTel.test(linha) && linha.length >= 2 && linha.length <= 120) {
        nomePerfil = linha;
      }
    }

    const temFotoPerfil = Boolean(
      painel.querySelector('img[src*="pps.whatsapp.net"], img[src^="blob:"], img[src^="data:image"]')
    );

    return { nomePerfil, nomePublico, telefoneBruto, recado, temFotoPerfil, resumoMidiasLinksDocs };
  }).catch(() => null);

  if (opcoes?.fecharAposLeitura) {
    await fecharPainelDireitoSeAberto(page);
  }

  if (!extraido) {
    return {
      ok: false,
      nomePerfil: null,
      nomePublico: null,
      telefone: null,
      recado: null,
      temFotoPerfil: false,
      resumoMidiasLinksDocs: null,
      motivo: 'PAINEL_PERFIL_NAO_LOCALIZADO'
    };
  }

  return {
    ok: true,
    nomePerfil: extraido.nomePerfil,
    nomePublico: extraido.nomePublico,
    telefone: normalizarTelefonePerfil(extraido.telefoneBruto),
    recado: extraido.recado,
    temFotoPerfil: extraido.temFotoPerfil,
    resumoMidiasLinksDocs: extraido.resumoMidiasLinksDocs
  };
}

export async function voltarPaginaInicialWweb(page: Page): Promise<{ ok: boolean; detalhe: string }> {
  await dispensarModaisWweb(page);
  await fecharPainelDireitoSeAberto(page);
  await page.keyboard.press('Escape').catch(() => undefined);
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const side = document.querySelector('#pane-side');
    if (side) side.scrollTop = 0;
  }).catch(() => undefined);
  const btnTodas = page.locator('#side button, #side [role="tab"]').filter({ hasText: /^(?:Tudo|Todas|All)$/i }).first();
  if (await btnTodas.isVisible().catch(() => false)) {
    await btnTodas.click({ timeout: 2_000 }).catch(() => undefined);
  }
  return { ok: true, detalhe: 'Retornou à lista principal do WhatsApp Web no topo.' };
}

export async function executarAcaoHumanaTelaWweb(
  page: Page,
  acao: AcaoTelaHumanaWweb
): Promise<ResultadoAcaoTelaHumanaWweb> {
  const viewportRaw = page.viewportSize() ?? { width: 1280, height: 800 };
  const viewport = { largura: viewportRaw.width, altura: viewportRaw.height };

  if (acao.tipo === 'pressionar_tecla') {
    await page.keyboard.press(acao.tecla).catch(() => undefined);
    await page.waitForTimeout(250);
    return { ok: true, acaoExecutada: `tecla:${acao.tecla}`, detalhe: `Tecla ${acao.tecla} pressionada.`, viewport };
  }

  if (acao.tipo === 'rolar_area') {
    const delta = (acao.pixels ?? 500) * (acao.direcao === 'cima' ? -1 : 1);
    const seletorBox =
      acao.area === 'lista_conversas'
        ? '#pane-side'
        : acao.area === 'conversa'
          ? '#main [data-testid="conversation-panel-messages"], #main'
          : null;
    if (seletorBox) {
      const box = await page.locator(seletorBox).first().boundingBox().catch(() => null);
      if (box && box.width > 30 && box.height > 30) {
        await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5).catch(() => undefined);
        await page.mouse.wheel(0, delta).catch(() => undefined);
        await page.waitForTimeout(380);
        return { ok: true, acaoExecutada: `rolar:${acao.area}:${acao.direcao}`, detalhe: `Rolou ${acao.area} para ${acao.direcao} com roda do mouse.`, viewport };
      }
    }
    const rolou = await page.evaluate(
      ({ area, deltaY }) => {
        const buscarScrollavel = (raiz: Element | null) => {
          if (!raiz) return null;
          if (raiz.scrollHeight > raiz.clientHeight + 20) return raiz;
          return (
            [...raiz.querySelectorAll('div, section')].find(
              d => d.scrollHeight > d.clientHeight + 20 && /auto|scroll/i.test(getComputedStyle(d).overflowY)
            ) ?? null
          );
        };
        let alvo: Element | null = null;
        if (area === 'lista_conversas') alvo = document.querySelector('#pane-side');
        else if (area === 'conversa') alvo = buscarScrollavel(document.querySelector('#main'));
        else if (area === 'painel_direito') {
          const dir = [...document.querySelectorAll('section, aside, div')].find(el => {
            if (el.closest('#side') || el.closest('#main')) return false;
            const r = el.getBoundingClientRect();
            return r.width >= 260 && r.left >= window.innerWidth * 0.45 && el.scrollHeight > el.clientHeight + 20;
          });
          alvo = dir ?? null;
        }
        if (alvo) {
          alvo.scrollBy(0, deltaY);
          return true;
        }
        window.scrollBy(0, deltaY);
        return true;
      },
      { area: acao.area, deltaY: delta }
    ).catch(() => false);
    await page.waitForTimeout(350);
    return { ok: rolou, acaoExecutada: `rolar:${acao.area}:${acao.direcao}`, detalhe: `Rolou ${acao.area} para ${acao.direcao}.`, viewport };
  }

  if (acao.tipo === 'clicar_texto') {
    if (textoBotaoProibidoSomenteLeitura(acao.texto)) {
      return { ok: false, acaoExecutada: 'bloqueado', detalhe: 'BLOQUEADO_SOMENTE_LEITURA: ação de envio/modificação proibida.', viewport };
    }
    const regex = new RegExp(acao.texto.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const candidato = page
      .locator('button, [role="button"], [role="tab"], [role="listitem"], span[dir="auto"]')
      .filter({ hasText: regex })
      .first();
    if (!(await candidato.isVisible().catch(() => false))) {
      return { ok: false, acaoExecutada: `clicar_texto:${acao.texto}`, detalhe: 'Elemento não visível na tela atual.', viewport };
    }
    const estaNoRodapeEnvio = await candidato.evaluate(el => Boolean(el.closest('#main footer'))).catch(() => true);
    if (estaNoRodapeEnvio) {
      return { ok: false, acaoExecutada: 'bloqueado', detalhe: 'BLOQUEADO_SOMENTE_LEITURA: área de envio de mensagem.', viewport };
    }
    await candidato.click({ timeout: 3_500 }).catch(() => undefined);
    await page.waitForTimeout(400);
    return { ok: true, acaoExecutada: `clicar_texto:${acao.texto}`, detalhe: `Clicou em "${acao.texto}".`, viewport };
  }

  // clicar_coordenada com guarda determinística contra campo de mensagem/envio
  const x = Math.max(0, Math.min(viewport.largura - 1, Math.round(acao.x)));
  const y = Math.max(0, Math.min(viewport.altura - 1, Math.round(acao.y)));
  const inspecao = await page.evaluate(({ px, py }) => {
    const el = document.elementFromPoint(px, py);
    if (!el) return { permitido: false, motivo: 'SEM_ELEMENTO' };
    if (el.closest('#main footer')) return { permitido: false, motivo: 'AREA_ENVIO_MENSAGEM' };
    if (el.closest('#main [contenteditable="true"]')) return { permitido: false, motivo: 'CAMPO_TEXTO_PACIENTE' };
    const rotulo = [
      el.getAttribute('aria-label') || '',
      el.getAttribute('title') || '',
      (el.textContent || '').slice(0, 60)
    ].join(' ');
    return { permitido: true, rotulo };
  }, { px: x, py: y }).catch(() => ({ permitido: false, motivo: 'ERRO_INSPECAO' }));

  if (!inspecao.permitido || ('rotulo' in inspecao && textoBotaoProibidoSomenteLeitura(inspecao.rotulo || ''))) {
    return {
      ok: false,
      acaoExecutada: 'bloqueado',
      detalhe: `BLOQUEADO_SOMENTE_LEITURA em (${x}, ${y}).`,
      viewport
    };
  }

  await page.mouse.click(x, y);
  await page.waitForTimeout(400);
  return { ok: true, acaoExecutada: `clicar_coordenada:(${x},${y})`, detalhe: `Clique visual em (${x}, ${y}).`, viewport };
}

/**
 * Abre como um humano a aba "Mídia, links e docs" -> "Documentos" (ou "Mídia")
 * do contato atualmente aberto e lê a lista cronológica exibida na tela.
 */
export async function abrirDocumentosEMidiasContatoWweb(
  page: Page,
  aba: 'documentos' | 'midia' = 'documentos'
): Promise<{ ok: boolean; aba: 'documentos' | 'midia'; itens: string[]; motivo?: string }> {
  const perfil = await abrirELerPerfilContatoWweb(page, { fecharAposLeitura: false });
  if (!perfil.ok) {
    return { ok: false, aba, itens: [], motivo: perfil.motivo ?? 'PERFIL_INDISPONIVEL' };
  }

  const btnMidia = page
    .locator('button, [role="button"], span[dir="auto"]')
    .filter({ hasText: /^M[ií]dia,?\s+links\s+e\s+docs|^Media,?\s+links\s+and\s+docs/i })
    .first();
  if (!(await btnMidia.isVisible().catch(() => false))) {
    await fecharPainelDireitoSeAberto(page);
    return { ok: false, aba, itens: [], motivo: 'SECAO_MIDIA_NAO_ENCONTRADA' };
  }
  await btnMidia.click({ timeout: 3_500 }).catch(() => undefined);
  await page.waitForTimeout(550);

  const regexAba = aba === 'documentos' ? /^(?:Documentos|Docs|Documents)$/i : /^(?:M[ií]dia|Media)$/i;
  const tabAba = page.locator('[role="tab"], button, [role="button"]').filter({ hasText: regexAba }).first();
  if (await tabAba.isVisible().catch(() => false)) {
    await tabAba.click({ timeout: 3_000 }).catch(() => undefined);
    await page.waitForTimeout(500);
  }

  const itens = await page.evaluate(() => {
    const dir = [...document.querySelectorAll('section, aside, div')].find(el => {
      if (el.closest('#side') || el.closest('#main')) return false;
      const r = el.getBoundingClientRect();
      return r.width >= 260 && r.height >= 300 && r.left >= window.innerWidth * 0.45;
    });
    if (!dir) return [];
    const linhas = (((dir as HTMLElement).innerText || dir.textContent || '') as string)
      .split('\n')
      .map(l => l.trim())
      .filter(l => l && !/^(?:M[ií]dia|Media|Links|Documentos|Docs|Documents)$/i.test(l));
    return linhas.slice(0, 80);
  }).catch(() => [] as string[]);

  await fecharPainelDireitoSeAberto(page);
  return { ok: true, aba, itens };
}
