/** QR só sai como screenshot de uma página renderizada em Chromium. */
import { chromium } from 'playwright';
export async function capturarTelaPareamento(base64: string): Promise<string> {
  const dados = base64.replace(/^data:image\/png;base64,/, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(dados) || dados.length > 2_000_000) throw new Error('QR inválido.');
  const navegador = await chromium.launch({ headless: true });
  try {
    const pagina = await navegador.newPage({ viewport: { width: 720, height: 900 }, deviceScaleFactor: 1 });
    await pagina.setContent(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><style>
      *{box-sizing:border-box}body{margin:0;background:#eff5f3;color:#183c32;font:20px Arial,sans-serif;padding:60px 55px}
      main{background:white;border-radius:24px;padding:40px;text-align:center;box-shadow:0 10px 30px #183c3210}
      header{font-size:28px;font-weight:bold;letter-spacing:2px;margin-bottom:24px}h1{font-size:30px;margin:0 0 16px}
      p{line-height:1.6;color:#52665e}img{width:300px;height:300px;margin:18px;image-rendering:pixelated}
      footer{font-size:15px;color:#647870;margin-top:28px}.selo{font-size:14px;color:#647870}
      </style><main><header>noto</header><span class="selo">AMBIENTE DE HOMOLOGAÇÃO</span>
      <h1>Conecte seu WhatsApp</h1><p>No WhatsApp, abra <b>Aparelhos conectados</b><br>e toque em <b>Conectar um aparelho</b>.</p>
      <img alt="QR Code de pareamento da sessão de teste" src="data:image/png;base64,${dados}">
      <p>Aponte a câmera para este código.<br>Se expirar, peça um novo.</p></main>
      <footer>Esta tela conecta somente a sessão de teste do Noto.</footer></html>`);
    await pagina.locator('img').evaluate((img: HTMLImageElement) => img.decode());
    return (await pagina.screenshot({ type: 'png' })).toString('base64');
  } finally { await navegador.close(); }
}
