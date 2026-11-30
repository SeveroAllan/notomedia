/**
 * Coletor e servidor local Ao Vivo do Mapa do Harness (`127.0.0.1`).
 * Recebe `POST /eventos`, persiste NDJSON em `.harness-eventos/` (retendo as
 * últimas 200 execuções), transmite via SSE em `/eventos`, lista `/execucoes`,
 * devolve histórico em `/execucoes/:id`, expõe `/estado` e serve `mapa-do-harness.html`.
 */

import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { appendFile, readdir, readFile, unlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';

const RAIZ = resolve(process.cwd());
const DIR_EVENTOS = resolve(process.env['HARNESS_MAP_LOG_DIR']?.trim() || join(RAIZ, '.harness-eventos'));
const CAMINHO_HTML = join(RAIZ, 'mapa-do-harness.html');
const CAMINHO_MAPA_CHEIO = join(RAIZ, 'harness-map.cheio.json');
const MAX_EXECUCOES = 200;

export function criarColetorAoVivo({
  raiz = RAIZ,
  dirEventos = DIR_EVENTOS,
  host = process.env['HARNESS_MAP_HOST']?.trim() || '127.0.0.1',
  porta = Number(process.env['ANTIGRAVITY_SIDECAR_WEB_PORT'] || process.env['HARNESS_MAP_PORT'] || 4321),
  token = process.env['HARNESS_MAP_COLLECTOR_TOKEN']?.trim() || ''
} = {}) {
  mkdirSync(dirEventos, { recursive: true });
  const ouvintesSse = new Set();
  const idsTransmitidos = new Map();
  const offsetsArquivo = new Map();

  function ehLoopback(addr = '') {
    return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
  }

  function autorizado(req, res) {
    const remote = req.socket?.remoteAddress || '';
    const hostPublico = host !== '127.0.0.1' && host !== '::1' && host !== 'localhost';
    if (!ehLoopback(remote) || hostPublico) {
      if (!token) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, motivo: 'TOKEN_OBRIGATORIO_EM_REDE' }));
        return false;
      }
      const enviado = req.headers['x-harness-token'] || String(req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
      if (enviado !== token) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, motivo: 'NAO_AUTORIZADO' }));
        return false;
      }
    }
    return true;
  }

  function registrarETransmitir(ev) {
    if (!ev || typeof ev.execucao !== 'string' || typeof ev.pecaId !== 'string') return false;
    let set = idsTransmitidos.get(ev.execucao);
    if (!set) {
      set = new Set();
      idsTransmitidos.set(ev.execucao, set);
    }
    const chaveUnica = `${ev.id || ''}:${ev.ts || ''}:${ev.pecaId}:${ev.tipo}`;
    if (set.has(chaveUnica)) return false;
    set.add(chaveUnica);
    if (set.size > 4000) {
      const primeiro = set.values().next().value;
      if (primeiro) set.delete(primeiro);
    }
    const payload = `data: ${JSON.stringify(ev)}\n\n`;
    for (const res of ouvintesSse) {
      try {
        res.write(payload);
      } catch {
        ouvintesSse.delete(res);
      }
    }
    return true;
  }

  async function podarSeNecessario() {
    const arquivos = (await readdir(dirEventos))
      .filter(n => n.endsWith('.ndjson'))
      .map(n => ({ nome: n, mtimeMs: statSync(join(dirEventos, n)).mtimeMs }))
      .sort((a, b) => a.mtimeMs - b.mtimeMs);
    if (arquivos.length <= MAX_EXECUCOES) return;
    const remover = arquivos.slice(0, arquivos.length - MAX_EXECUCOES);
    await Promise.all(remover.map(x => unlink(join(dirEventos, x.nome)).catch(() => undefined)));
  }

  async function persistirEvento(ev) {
    if (!ev || typeof ev.execucao !== 'string') return;
    const seguro = ev.execucao.replace(/[^A-Za-z0-9._-]/g, '_');
    const arq = join(dirEventos, `${seguro}.ndjson`);
    if (registrarETransmitir(ev)) {
      await appendFile(arq, `${JSON.stringify(ev)}\n`, 'utf8');
      offsetsArquivo.set(arq, statSync(arq).size);
      void podarSeNecessario();
    }
  }

  function listarExecucoesSync() {
    if (!existsSync(dirEventos)) return [];
    const arqs = readdirSync(dirEventos).filter(n => n.endsWith('.ndjson'));
    const lista = arqs.map(nome => {
      const caminho = join(dirEventos, nome);
      const st = statSync(caminho);
      const conteudo = readFileSync(caminho, 'utf8').trim();
      const linhas = conteudo ? conteudo.split(/\r?\n/) : [];
      let ultimoTs = new Date(st.mtimeMs).toISOString();
      let abertas = 0;
      for (const l of linhas) {
        try {
          const ev = JSON.parse(l);
          if (ev.ts) ultimoTs = ev.ts;
          if (ev.tipo === 'inicio') abertas++;
          else abertas = Math.max(0, abertas - 1);
        } catch {}
      }
      return {
        execucao: nome.replace(/\.ndjson$/, ''),
        emExecucao: abertas > 0 && Date.now() - st.mtimeMs < 60_000,
        totalEventos: linhas.length,
        ultimoTs,
        mtimeMs: st.mtimeMs
      };
    });
    return lista.sort((a, b) => b.mtimeMs - a.mtimeMs).map(({ mtimeMs: _m, ...rest }) => rest);
  }

  async function lerExecucao(id) {
    const seguro = id.replace(/[^A-Za-z0-9._-]/g, '_');
    const arq = join(dirEventos, `${seguro}.ndjson`);
    if (!existsSync(arq)) return null;
    const txt = await readFile(arq, 'utf8');
    return txt
      .split(/\r?\n/)
      .filter(Boolean)
      .map(l => {
        try { return JSON.parse(l); } catch { return null; }
      })
      .filter(Boolean);
  }

  function calcularEstadoSync() {
    let commitAtual = null;
    try {
      commitAtual = execSync('git rev-parse --short HEAD', { cwd: raiz, stdio: ['ignore', 'pipe', 'ignore'] })
        .toString('utf8')
        .trim();
    } catch {}
    const itensDesatualizados = [];
    if (existsSync(CAMINHO_MAPA_CHEIO)) {
      try {
        const cheio = JSON.parse(readFileSync(CAMINHO_MAPA_CHEIO, 'utf8'));
        for (const p of cheio.pecas || []) {
          (p.itens || []).forEach((it, idx) => {
            const abs = join(raiz, it.arquivo);
            if (!existsSync(abs)) {
              itensDesatualizados.push(`${p.id}:${it.arquivo}:${idx}`);
              return;
            }
            const ls = readFileSync(abs, 'utf8').split(/\r?\n/);
            const trecho = ls.slice((it.linhas?.[0] || 1) - 1, it.linhas?.[1] || 1).join('\n');
            if (createHash('sha256').update(trecho, 'utf8').digest('hex') !== it.hash && it.hash) {
              // Apenas sinaliza quando hash bruto mudou e não foi redigido
              if (!it.conteudo?.includes('▮▮▮')) {
                itensDesatualizados.push(`${p.id}:${it.arquivo}:${idx}`);
              }
            }
          });
        }
      } catch {}
    }
    return { commitAtual, itensDesatualizados };
  }

  // Sincroniza arquivos NDJSON gravados direto pelo harness sem chamada HTTP
  const timerCauda = setInterval(() => {
    if (!existsSync(dirEventos) || ouvintesSse.size === 0) return;
    for (const nome of readdirSync(dirEventos)) {
      if (!nome.endsWith('.ndjson')) continue;
      const arq = join(dirEventos, nome);
      const st = statSync(arq);
      const offsetAnt = offsetsArquivo.get(arq) ?? 0;
      if (st.size <= offsetAnt) continue;
      const buf = readFileSync(arq);
      const novo = buf.subarray(offsetAnt).toString('utf8');
      offsetsArquivo.set(arq, buf.byteLength);
      for (const linha of novo.split(/\r?\n/)) {
        if (!linha.trim()) continue;
        try { registrarETransmitir(JSON.parse(linha)); } catch {}
      }
    }
  }, 300);
  timerCauda.unref?.();

  const server = createServer(async (req, res) => {
    if (!autorizado(req, res)) return;
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = urlObj.pathname;

    if (req.method === 'GET' && (pathname === '/' || pathname === '/mapa-do-harness.html')) {
      const htmlPath = join(raiz, 'mapa-do-harness.html');
      if (!existsSync(htmlPath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('mapa-do-harness.html não encontrado. Rode node scripts/atualizar-mapa.mjs');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(readFileSync(htmlPath, 'utf8'));
      return;
    }

    if (req.method === 'GET' && pathname === '/estado') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(calcularEstadoSync()));
      return;
    }

    if (req.method === 'GET' && pathname === '/execucoes') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(listarExecucoesSync()));
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/execucoes/')) {
      const id = decodeURIComponent(pathname.slice('/execucoes/'.length));
      const evs = await lerExecucao(id);
      if (!evs) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, motivo: 'EXECUCAO_NAO_ENCONTRADA' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(evs));
      return;
    }

    if (req.method === 'GET' && pathname === '/eventos') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive'
      });
      res.write(': conectado\n\n');
      ouvintesSse.add(res);
      const ping = setInterval(() => {
        try { res.write(': ping\n\n'); } catch { ouvintesSse.delete(res); }
      }, 15_000);
      ping.unref?.();
      req.on('close', () => {
        clearInterval(ping);
        ouvintesSse.delete(res);
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/eventos') {
      const chunks = [];
      for await (const ch of req) chunks.push(ch);
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const itens = Array.isArray(body) ? body : [body];
        for (const ev of itens) await persistirEvento(ev);
        res.writeHead(202, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, recebidos: itens.length }));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, motivo: 'JSON_INVALIDO' }));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, motivo: 'ROTA_NAO_ENCONTRADA' }));
  });

  return {
    server,
    iniciar: () =>
      new Promise(resolveInit => {
        server.listen(porta, host, () => {
          const addr = server.address();
          const portaReal = typeof addr === 'object' && addr ? addr.port : porta;
          resolveInit({ host, porta: portaReal, url: `http://${host}:${portaReal}` });
        });
      }),
    parar: () => {
      clearInterval(timerCauda);
      for (const r of ouvintesSse) r.end();
      ouvintesSse.clear();
      return new Promise(resolveStop => server.close(() => resolveStop()));
    }
  };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('servidor-ao-vivo.mjs')) {
  const idxPorta = process.argv.indexOf('--porta');
  const portaArg = idxPorta !== -1 ? Number(process.argv[idxPorta + 1]) : undefined;
  const coletor = criarColetorAoVivo(portaArg ? { porta: portaArg } : {});
  const info = await coletor.iniciar();
  console.log(`[servidor-ao-vivo] Escutando em ${info.url} (eventos em ${DIR_EVENTOS})`);
  const encerrar = async () => {
    await coletor.parar();
    process.exit(0);
  };
  process.on('SIGINT', encerrar);
  process.on('SIGTERM', encerrar);
}
