import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const DIR_PADRAO = resolve('C:/Users/Emmy/Downloads/assistencialize_firefox_gecko_primeira_integracao/assistencialize-firefox-shell/noto');
const DIR_STANDALONE = resolve('C:/Users/Emmy/Downloads/assistencialize_firefox_gecko_primeira_integracao/noto-harness-studio-standalone');
const DIR_NOTO = fs.existsSync(DIR_PADRAO) ? DIR_PADRAO : DIR_STANDALONE;
const PORTA_STUDIO = Number(process.env['HARNESS_STUDIO_PORT'] || 38950);
const PORTA_SIDECAR = Number(process.env['ANTIGRAVITY_SIDECAR_WEB_PORT'] || process.env['HARNESS_MAP_PORT'] || 4321);

let processoFilho = null;
let iniciandoPromessa = null;

async function servidorStudioEstaAtivo() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORTA_STUDIO}/api/harness/graph`, {
      signal: AbortSignal.timeout(600)
    });
    return r.ok;
  } catch {
    return false;
  }
}

async function garantirServidorStudio() {
  if (await servidorStudioEstaAtivo()) return true;
  if (iniciandoPromessa) return iniciandoPromessa;

  iniciandoPromessa = (async () => {
    try {
      if (!processoFilho) {
        processoFilho = spawn(
          process.execPath,
          ['--import', 'tsx', 'src/harness/io/servidor-harness-studio.ts'],
          {
            cwd: DIR_NOTO,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
          }
        );
        processoFilho.stderr?.on('data', d => console.error('[harness-studio]', String(d).trim()));
        processoFilho.on('exit', () => { processoFilho = null; });
      }

      for (let i = 0; i < 25; i++) {
        if (await servidorStudioEstaAtivo()) return true;
        await new Promise(r => setTimeout(r, 200));
      }
      return false;
    } finally {
      iniciandoPromessa = null;
    }
  })();

  return iniciandoPromessa;
}

await garantirServidorStudio();

const proxy = http.createServer((req, res) => {
  const alvoReq = http.request(
    {
      hostname: '127.0.0.1',
      port: PORTA_STUDIO,
      path: req.url || '/',
      method: req.method || 'GET',
      headers: { ...req.headers, host: `127.0.0.1:${PORTA_STUDIO}` }
    },
    alvoRes => {
      const headers = { ...alvoRes.headers };
      delete headers['transfer-encoding'];
      res.writeHead(alvoRes.statusCode || 502, headers);
      alvoRes.pipe(res);
    }
  );

  alvoReq.on('error', err => {
    void garantirServidorStudio();
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, erro: `Studio indisponível (${err.message}). Conectando...` }));
    }
  });

  req.pipe(alvoReq);
});

await new Promise(resolveListen => proxy.listen(PORTA_SIDECAR, '127.0.0.1', resolveListen));
console.error(`[noto-harness-studio] sidecar ativo em http://127.0.0.1:${PORTA_SIDECAR}/ -> Studio :${PORTA_STUDIO}`);

const encerrar = () => {
  if (processoFilho) {
    try { processoFilho.kill(); } catch (_) {}
  }
  proxy.close(() => process.exit(0));
};
process.on('SIGINT', encerrar);
process.on('SIGTERM', encerrar);
