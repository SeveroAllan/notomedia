/**
 * Constrói e verifica o mapa visual do harness (`harness-map.cheio.json` e
 * `mapa-do-harness.html`) a partir de `harness-map.json`: resolve âncoras
 * quando linhas se deslocam, redige segredos antes de gravar, checa cobertura
 * de arquivos e paridade bidirecional de `pecaId`s no código.
 */

import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { renderizarHtmlMapaHarness } from './template-mapa-harness.mjs';

const RAIZ = resolve(process.cwd());
const CAMINHO_MAPA = join(RAIZ, 'harness-map.json');
const CAMINHO_CHEIO = join(RAIZ, 'harness-map.cheio.json');
const CAMINHO_HTML = join(RAIZ, 'mapa-do-harness.html');
const DIR_VENDOR = join(RAIZ, 'harness-map', 'vendor');

const PADROES_REDACAO = [
  { nome: 'bearer', regex: /Bearer\s+[A-Za-z0-9._\-+/=]{12,}/gi },
  { nome: 'chave_openai_nvidia_github', regex: /\b(?:sk-[A-Za-z0-9_-]{16,}|nvapi-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,})\b/g },
  { nome: 'jwt', regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/g },
  { nome: 'url_com_credenciais', regex: /(?:postgres(?:ql)?|redis|https?):\/\/[^\s:"'@]+:[^\s@]+@[^\s"'`]+/gi },
  { nome: 'chave_privada', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { nome: 'base64_longo', regex: /(?<![A-Za-z0-9_/-])[A-Za-z0-9+/]{48,}={0,2}(?![A-Za-z0-9_/-])/g },
  { nome: 'dotenv_inline', regex: /\b(?:SUPABASE_SERVICE_ROLE_KEY|DATABASE_URL|OPENAI_API_KEY|NVIDIA_API_KEY|EVOLUTION_API_KEY|WEBHOOK_SECRET)\s*[:=]\s*['"`](?!▮▮▮)([^'"`]{8,})['"`]/gi }
];

function sha256(txt) {
  return createHash('sha256').update(txt, 'utf8').digest('hex');
}

export function obterCommitGit() {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: RAIZ, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf8')
      .trim();
  } catch {
    return null;
  }
}

function contarFrases(texto) {
  const limpo = (texto || '')
    .replace(/\bex\./gi, 'ex')
    .replace(/\bp\.ex\./gi, 'pex')
    .replace(/\betc\./gi, 'etc')
    .trim();
  if (!limpo) return 0;
  return limpo
    .split(/[.!?]+(?:\s+|$)/)
    .map(s => s.trim())
    .filter(Boolean).length;
}

function globParaRegex(glob) {
  const esc = glob
    .replace(/\\/g, '/')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '__DOUBLESTAR_SLASH__')
    .replace(/\*\*/g, '__DOUBLESTAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/__DOUBLESTAR_SLASH__/g, '(?:.*/)?')
    .replace(/__DOUBLESTAR__/g, '.*');
  return new RegExp(`^${esc}$`);
}

function listarArquivosCobertos(cobertura) {
  const incluir = (cobertura?.incluir || ['src/agente/**/*.ts']).map(globParaRegex);
  const ignorar = (cobertura?.ignorar || ['**/*.test.ts']).map(globParaRegex);
  const encontrados = [];

  function caminhar(dir) {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === '.harness-eventos') continue;
      const abs = join(dir, ent.name);
      if (ent.isDirectory()) {
        caminhar(abs);
      } else {
        const rel = relative(RAIZ, abs).replace(/\\/g, '/');
        if (incluir.some(r => r.test(rel)) && !ignorar.some(r => r.test(rel))) {
          encontrados.push(rel);
        }
      }
    }
  }
  caminhar(join(RAIZ, 'src'));
  return encontrados.sort();
}

function redigirSegredosTrecho(linhasTrecho, arquivo, linhaInicial) {
  const redacoes = [];
  const limpas = linhasTrecho.map((linha, idx) => {
    let atual = linha;
    for (const p of PADROES_REDACAO) {
      p.regex.lastIndex = 0;
      if (p.regex.test(atual)) {
        p.regex.lastIndex = 0;
        atual = atual.replace(p.regex, '▮▮▮');
        redacoes.push({ arquivo, linha: linhaInicial + idx, padrao: p.nome });
      }
    }
    return atual;
  });
  return { conteudo: limpas.join('\n'), redacoes };
}

function resolverAncoraELinhas(item, linhasArquivo, antigoItem) {
  const [iniOri, fimOri] = item.linhas;
  const qtd = fimOri - iniOri + 1;
  const dentroLimites = iniOri >= 1 && fimOri >= iniOri && fimOri <= linhasArquivo.length;

  if (!item.ancora) {
    return { ok: dentroLimites, ini: iniOri, fim: fimOri, realocado: false };
  }

  let offsetAncora = 0;
  if (antigoItem?.conteudo) {
    const idxAntigo = antigoItem.conteudo.split(/\r?\n/).findIndex(l => l.includes(item.ancora));
    if (idxAntigo >= 0) offsetAncora = idxAntigo;
  }

  if (dentroLimites) {
    const fatia = linhasArquivo.slice(iniOri - 1, fimOri);
    if (fatia.some(l => l.includes(item.ancora))) {
      // Se não houve alteração de hash (ou não há histórico), o intervalo atual ainda é exato
      if (!antigoItem?.hash) {
        return { ok: true, ini: iniOri, fim: fimOri, realocado: false };
      }
      const { conteudo } = redigirSegredosTrecho(fatia, item.arquivo, iniOri);
      if (sha256(conteudo) === antigoItem.hash) {
        return { ok: true, ini: iniOri, fim: fimOri, realocado: false };
      }
    }
  }

  const novaLinhaIdx = linhasArquivo.findIndex(l => l.includes(item.ancora));
  if (novaLinhaIdx === -1) {
    return { ok: false, motivo: `Âncora não encontrada no arquivo: "${item.ancora}"` };
  }

  const novoIni = Math.max(1, novaLinhaIdx + 1 - offsetAncora);
  const novoFim = Math.min(linhasArquivo.length, novoIni + Math.max(0, qtd - 1));
  return { ok: true, ini: novoIni, fim: novoFim, realocado: novoIni !== iniOri || novoFim !== fimOri };
}

function extrairVariaveisPrompt(conteudo) {
  const vars = new Set();
  for (const m of conteudo.matchAll(/\{\{([A-Za-z0-9_.]+)\}\}/g)) vars.add(m[1]);
  for (const m of conteudo.matchAll(/\$\{([A-Za-z0-9_.]+)\}/g)) vars.add(m[1]);
  return Array.from(vars);
}

function extrairPecaIdsDoCodigo(arquivos) {
  const encontrados = new Set();
  const reInstr = /\binstrumentar\s*(?:<[^>]+>)?\s*\(\s*['"]([a-z0-9-]+)['"]/g;
  const reEmit = /\bemitirEventoMapaHarness\s*\(\s*\{[^}]*pecaId\s*:\s*['"]([a-z0-9-]+)['"]/g;

  for (const rel of arquivos) {
    const txt = readFileSync(join(RAIZ, rel), 'utf8');
    for (const m of txt.matchAll(reInstr)) encontrados.add(m[1]);
    for (const m of txt.matchAll(reEmit)) encontrados.add(m[1]);
  }
  return encontrados;
}

function validarEstruturaMapa(mapa) {
  const erros = [];
  const blocoIds = new Set((mapa.blocos || []).map(b => b.id));
  const pecaIds = new Set();
  const ligacoesSet = new Set();

  for (const peca of mapa.pecas || []) {
    if (!/^[a-z0-9-]+$/.test(peca.id)) erros.push(`Id de peça inválido: ${peca.id}`);
    if (!blocoIds.has(peca.bloco)) erros.push(`Peça ${peca.id} aponta para bloco inexistente: ${peca.bloco}`);
    if (pecaIds.has(peca.id)) erros.push(`Id de peça duplicado: ${peca.id}`);
    pecaIds.add(peca.id);

    const frases = contarFrases(peca.paraQueServe);
    if (frases < 1 || frases > 3) {
      erros.push(`Peça ${peca.id} precisa ter entre 1 e 3 frases em paraQueServe (achado: ${frases})`);
    }
    const qtdItens = (peca.itens || []).length;
    if (qtdItens < 1 || qtdItens > 6) {
      erros.push(`Peça ${peca.id} precisa ter entre 1 e 6 itens (achado: ${qtdItens})`);
    }
  }

  const pendenciasTexto = (mapa.pendencias || []).join(' ').toLowerCase();
  for (const lig of mapa.ligacoes || []) {
    if (!pecaIds.has(lig.de)) erros.push(`Ligação 'de' inexistente: ${lig.de}`);
    if (!pecaIds.has(lig.para)) erros.push(`Ligação 'para' inexistente: ${lig.para}`);
    ligacoesSet.add(lig.de);
    ligacoesSet.add(lig.para);
  }

  for (const id of pecaIds) {
    if (!ligacoesSet.has(id) && !pendenciasTexto.includes(id)) {
      erros.push(`Peça solta sem ligação nem entrada em pendencias: ${id}`);
    }
  }
  return { erros, pecaIds };
}

export function processarMapaHarness({ verificar = false } = {}) {
  const bruto = readFileSync(CAMINHO_MAPA, 'utf8');
  const mapa = JSON.parse(bruto);
  const erros = [];
  const avisos = [];
  const todasRedacoes = [];
  let houveRealocacao = false;

  const { erros: errosEstrutura, pecaIds } = validarEstruturaMapa(mapa);
  erros.push(...errosEstrutura);

  // Cobertura de arquivos em src/agente/**
  const cobertos = listarArquivosCobertos(mapa.cobertura);
  const arquivosReferenciados = new Set();
  for (const p of mapa.pecas || []) {
    for (const it of p.itens || []) {
      arquivosReferenciados.add(it.arquivo.replace(/\\/g, '/'));
    }
  }
  const arquivosSemPeca = cobertos.filter(a => !arquivosReferenciados.has(a));
  if (arquivosSemPeca.length > 0) {
    erros.push(`Arquivos sem peça no mapa (${arquivosSemPeca.length}): ${arquivosSemPeca.join(', ')}`);
  }

  // Paridade bidirecional pecaId codigo <-> mapa
  const idsCodigo = extrairPecaIdsDoCodigo(cobertos);
  for (const idCod of idsCodigo) {
    if (!pecaIds.has(idCod)) {
      erros.push(`pecaId no código sem peça no mapa: ${idCod}`);
    }
  }
  for (const idMapa of pecaIds) {
    if (!idsCodigo.has(idMapa)) {
      erros.push(`Peça no mapa sem instrumentar('${idMapa}') no código`);
    }
  }

  let anteriorCheioPorChave = {};
  if (existsSync(CAMINHO_CHEIO)) {
    try {
      const ant = JSON.parse(readFileSync(CAMINHO_CHEIO, 'utf8'));
      for (const p of ant.pecas || []) {
        (p.itens || []).forEach((it, idx) => {
          anteriorCheioPorChave[`${p.id}:${it.arquivo}:${idx}`] = it;
        });
      }
    } catch {}
  }

  const itensAlterados = [];
  const pecasCheias = [];

  for (const peca of mapa.pecas || []) {
    const itensCheios = [];
    for (let idx = 0; idx < (peca.itens || []).length; idx++) {
      const item = peca.itens[idx];
      const relArq = item.arquivo.replace(/\\/g, '/');
      const absArq = join(RAIZ, relArq);
      if (!existsSync(absArq)) {
        erros.push(`Arquivo ausente em ${peca.id}: ${relArq}`);
        continue;
      }

      const chave = `${peca.id}:${relArq}:${idx}`;
      const antigo = anteriorCheioPorChave[chave];
      const linhasArq = readFileSync(absArq, 'utf8').split(/\r?\n/);
      const resAncora = resolverAncoraELinhas(item, linhasArq, antigo);
      if (!resAncora.ok) {
        erros.push(`${peca.id} (${relArq}): ${resAncora.motivo || `linhas [${item.linhas}] fora de [1..${linhasArq.length}]`}`);
        continue;
      }

      if (resAncora.realocado) {
        avisos.push(`Âncora ajustou linhas de ${peca.id} (${relArq}): [${item.linhas[0]}, ${item.linhas[1]}] -> [${resAncora.ini}, ${resAncora.fim}]`);
        item.linhas = [resAncora.ini, resAncora.fim];
        houveRealocacao = true;
      }

      const trechoBruto = linhasArq.slice(resAncora.ini - 1, resAncora.fim);
      const { conteudo, redacoes } = redigirSegredosTrecho(trechoBruto, relArq, resAncora.ini);
      todasRedacoes.push(...redacoes);
      const hash = sha256(conteudo);

      // Confirma nenhum padrão de segredo sobrou
      for (const p of PADROES_REDACAO) {
        p.regex.lastIndex = 0;
        if (p.regex.test(conteudo)) {
          erros.push(`Padrão sensível (${p.nome}) permaneceu após redação em ${relArq}`);
        }
      }

      if (verificar && (!antigo || antigo.hash !== hash)) {
        itensAlterados.push(`${peca.id} -> ${item.titulo} (${relArq}:${resAncora.ini}-${resAncora.fim})`);
      }

      const varsEncontradas = item.tipo === 'prompt' ? extrairVariaveisPrompt(conteudo) : undefined;
      itensCheios.push({
        ...item,
        arquivo: relArq,
        linhas: [resAncora.ini, resAncora.fim],
        primeiraLinha: resAncora.ini,
        hash,
        conteudo,
        ...(varsEncontradas ? { variaveisEncontradas: varsEncontradas } : {})
      });
    }
    pecasCheias.push({ ...peca, itens: itensCheios });
  }

  if (houveRealocacao) {
    writeFileSync(CAMINHO_MAPA, `${JSON.stringify(mapa, null, 2)}\n`, 'utf8');
  }

  if (verificar) {
    if (itensAlterados.length > 0) {
      erros.push(`Itens alterados desde a última geração (${itensAlterados.length}):\n  - ${itensAlterados.join('\n  - ')}`);
    }
    if (!existsSync(CAMINHO_CHEIO) || !existsSync(CAMINHO_HTML)) {
      erros.push('harness-map.cheio.json ou mapa-do-harness.html ainda não foi gerado.');
    }
    return {
      ok: erros.length === 0,
      erros,
      avisos,
      arquivosSemPeca,
      redacoes: todasRedacoes,
      itensAlterados,
      houveRealocacao,
      blocos: (mapa.blocos || []).length,
      pecas: pecasCheias.length
    };
  }

  if (erros.length > 0) {
    return { ok: false, erros, avisos, arquivosSemPeca, redacoes: todasRedacoes, itensAlterados, houveRealocacao };
  }

  const dadosCheios = {
    ...mapa,
    geradoEm: new Date().toISOString(),
    commit: obterCommitGit(),
    redacoes: todasRedacoes,
    pecas: pecasCheias
  };

  writeFileSync(CAMINHO_CHEIO, `${JSON.stringify(dadosCheios, null, 2)}\n`, 'utf8');

  const vendorCss = readFileSync(join(DIR_VENDOR, 'reactflow.css'), 'utf8');
  const reactJs = readFileSync(join(DIR_VENDOR, 'react.production.min.js'), 'utf8');
  const reactDomJs = readFileSync(join(DIR_VENDOR, 'react-dom.production.min.js'), 'utf8');
  const reactFlowJs = readFileSync(join(DIR_VENDOR, 'reactflow.umd.min.js'), 'utf8');
  const html = renderizarHtmlMapaHarness({ dadosCheios, vendorCss, reactJs, reactDomJs, reactFlowJs });
  writeFileSync(CAMINHO_HTML, html, 'utf8');

  return {
    ok: true,
    erros: [],
    avisos,
    arquivosSemPeca: [],
    redacoes: todasRedacoes,
    itensAlterados: [],
    houveRealocacao,
    blocos: dadosCheios.blocos.length,
    pecas: dadosCheios.pecas.length,
    commit: dadosCheios.commit
  };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('montar-mapa.mjs')) {
  const verificar = process.argv.includes('--verificar');
  const res = processarMapaHarness({ verificar });
  for (const av of res.avisos || []) console.log('[aviso]', av);
  if (!res.ok) {
    console.error('[montar-mapa] FALHOU:');
    for (const e of res.erros) console.error(' -', e);
    process.exit(1);
  }
  console.log(
    verificar
      ? `[montar-mapa --verificar] OK (${res.blocos} blocos, ${res.pecas} peças, ${res.redacoes.length} redações).`
      : `[montar-mapa] Gerado harness-map.cheio.json e mapa-do-harness.html (${res.blocos} blocos, ${res.pecas} peças, commit=${res.commit}, ${res.redacoes.length} redações).`
  );
}
