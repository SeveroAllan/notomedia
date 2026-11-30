/**
 * Design system compartilhado das páginas HTML do Cofre (`/c/...`), alinhado
 * 1:1 ao sistema visual de Login e OTP (`Geist`, fundo `#F4F4F5`, inputs
 * brancos sem borda com sombra suave e raio 12px, botão primário `#000000`).
 * Isolado das rotas Express para manter os templates puros e testáveis.
 */

import {
  resolverIdentidadeSiteCofre,
  type EntradaIdentidadeSiteCofre,
  type EstadoVisualCofre
} from './regras/resolver-site-cofre.js';

export function htmlSeguro(valor: string): string {
  return valor.replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[ch] ?? '');
}

const ICONE_CADEADO_ABERTO =
  `<svg class="vault-badge-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
  `<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 6.8-2.8"/></svg>`;

const ICONE_CHECK =
  `<svg class="vault-badge-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
  `<path d="M20 6 9 17l-5-5"/></svg>`;

const ICONE_OLHO_ABRIR =
  `<svg class="icone-olho-abrir" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
  `<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;

const ICONE_OLHO_OCULTAR =
  `<svg class="icone-olho-ocultar" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" hidden>` +
  `<path d="M9.9 4.24A10.9 10.9 0 0 1 12 4c6.4 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><path d="M10.73 5.08A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7"/><path d="M6.61 6.61A13.5 13.5 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/></svg>`;

const ESTILO_DESIGN_SYSTEM_COFRE = `<style>
:root{
  --bg:#FFFFFF;--surface:#F4F4F5;--text:#121C22;
  --text-secondary:rgba(18,28,34,0.72);--text-muted:rgba(18,28,34,0.45);
  --primary:#000000;--primary-hover:#202020;--font-family:"Geist",sans-serif;
  --display-md-size:30.77px;--display-md-line:35.08px;--display-md-tracking:-0.31px;
  --headline-lg-size:24.81px;--headline-lg-line:32px;
  --headline-md-size:21.48px;--headline-md-line:29px;
  --title-lg-size:18.61px;--title-lg-line:26.98px;
  --body-lg-size:15px;--body-lg-line:21.75px;
  --body-md-size:12.99px;--body-md-line:18.84px;
  --body-sm-size:11.25px;--body-sm-line:16.31px;
  --gap:1.5rem;
}
*{box-sizing:border-box;margin:0;padding:0;font-family:var(--font-family);font-optical-sizing:auto;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;-webkit-tap-highlight-color:transparent}
[hidden]{display:none !important}
input,button,select,textarea{font-family:var(--font-family);font-optical-sizing:auto}
body{background:var(--bg);color:var(--text);font-size:var(--body-lg-size);line-height:var(--body-lg-line);min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:2rem 1.5rem}
main.vault-shell{width:100%;max-width:380px;display:flex;flex-direction:column;align-items:center;gap:var(--gap)}
.vault-site-header{display:flex;flex-direction:column;align-items:center;gap:0.65rem;width:100%}
.vault-favicon-wrap{position:relative;width:64px;height:64px;display:flex;align-items:center;justify-content:center}
.vault-favicon-tile{width:64px;height:64px;border-radius:16px;background:var(--bg);border:1px solid rgba(18,28,34,0.1);display:flex;align-items:center;justify-content:center;overflow:hidden}
.vault-favicon-img{width:36px;height:36px;object-fit:contain;border-radius:8px;display:block}
.vault-favicon-fallback{font-size:20px;font-weight:600;letter-spacing:-0.4px;color:var(--text)}
.vault-status-badge{position:absolute;right:-5px;bottom:-5px;width:24px;height:24px;border-radius:9999px;background:var(--primary);color:#FFFFFF;border:2.5px solid var(--bg);display:flex;align-items:center;justify-content:center}
.vault-site-slug{font-size:var(--body-md-size);line-height:var(--body-md-line);color:var(--text-muted);font-weight:500;text-align:center;word-break:break-word}
.vault-heading{width:100%;display:flex;flex-direction:column;align-items:center;text-align:center;gap:0.5rem}
h1{font-size:var(--headline-lg-size);line-height:var(--headline-lg-line);font-weight:500;color:var(--text);letter-spacing:-0.25px}
.vault-subtitle{font-size:var(--body-lg-size);line-height:var(--body-lg-line);color:var(--text-secondary);text-align:center;max-width:340px}
form.vault-form{width:100%;display:flex;flex-direction:column;gap:1.1rem;text-align:left}
.campo{width:100%;display:flex;flex-direction:column;gap:0.45rem}
.campo-label{font-size:var(--body-md-size);line-height:var(--body-md-line);color:var(--text-secondary);font-weight:500}
.input-shell{position:relative;width:100%;height:58px;background:var(--surface);border:none;border-radius:12px;display:flex;align-items:center}
.input-shell:focus-within{outline:none;border:none}
.input-shell input{width:100%;height:100%;border:none;background:transparent;outline:none;padding:0 1.25rem;font-size:max(16px,var(--body-lg-size));color:var(--text)}
.input-shell input:focus,.input-shell input:focus-visible{outline:none;border:none}
.input-shell input::placeholder{color:var(--text-muted)}
.input-shell--senha input{padding-right:3.25rem}
.input-shell--senha input::-ms-reveal,.input-shell--senha input::-ms-clear{display:none}
.btn-toggle-senha{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:44px;height:44px;border:none;background:transparent;color:var(--text-muted);border-radius:10px;display:flex;align-items:center;justify-content:center;cursor:pointer;outline:none;transition:color 0.15s ease}
.btn-toggle-senha:hover{color:var(--text);background:transparent}
.btn-toggle-senha:focus,.btn-toggle-senha:focus-visible,.btn-toggle-senha:active{outline:none;border:none;background:transparent}
.bloco{width:100%;background:var(--surface);border-radius:16px;padding:1rem;display:flex;flex-direction:column;gap:0.9rem}
.bloco .input-shell{background:var(--bg)}
.bloco-topo{display:flex;justify-content:space-between;align-items:center;font-size:var(--body-md-size);font-weight:500;color:var(--text-secondary)}
.linha-2{display:grid;grid-template-columns:1fr 1fr;gap:0.75rem}
.upload-box{width:100%;background:var(--surface);border:1.5px dashed rgba(18,28,34,0.2);border-radius:12px;padding:1.35rem 1.15rem;text-align:center;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:0.35rem;transition:border-color 0.15s ease}
.upload-box:hover{border-color:var(--primary)}
.upload-box input[type=file]{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}
.upload-titulo{font-size:var(--body-lg-size);font-weight:500;color:var(--text)}
.upload-desc{font-size:var(--body-md-size);color:var(--text-muted)}
.upload-nome{font-size:var(--body-md-size);color:var(--text);font-weight:500;word-break:break-all;margin-top:0.2rem}
.alerta{width:100%;padding:0.85rem 1.1rem;border-radius:12px;background:#FFEBEB;border:1px solid #FF4757;color:#D63031;font-size:var(--body-md-size);line-height:var(--body-md-line);text-align:left;display:none}
.vault-acoes{width:100%;display:flex;flex-direction:column;align-items:center;gap:0.75rem;margin-top:0.35rem}
.btn-action{width:100%;min-height:54px;background:var(--primary);color:#FFFFFF;border:none;border-radius:12px;padding:0.95rem 1.5rem;font-size:var(--body-lg-size);font-weight:500;cursor:pointer;text-decoration:none;display:flex;align-items:center;justify-content:center;outline:none;transition:background-color 0.15s ease,transform 0.1s ease}
.btn-action:hover{background:var(--primary-hover);transform:translateY(-1px)}
.btn-action:active{transform:translateY(0)}
.btn-action:disabled{opacity:0.55;cursor:not-allowed;transform:none}
.btn-sec{width:100%;min-height:48px;background:var(--surface);color:var(--text);border:none;border-radius:12px;padding:0.8rem 1.25rem;font-size:var(--body-md-size);font-weight:500;cursor:pointer;outline:none;transition:background-color 0.15s ease}
.btn-sec:hover{background:#EAEAEF}
.btn-remover{background:none;border:none;color:#D63031;font-size:var(--body-md-size);cursor:pointer;padding:0}
.consentimento-nota{width:100%;text-align:center;font-size:var(--body-sm-size);line-height:var(--body-sm-line);color:var(--text-muted);margin:0}
.consentimento-nota a{color:var(--text-secondary);text-decoration:underline;text-underline-offset:2px}
.consentimento-nota a:hover{color:var(--text)}
.vault-concluido{gap:1.25rem;padding-top:1.5rem}
.vault-concluido .vault-acoes{margin-top:2.25rem}
.nota{font-size:var(--body-sm-size);line-height:var(--body-sm-line);color:var(--text-muted);text-align:center;margin:0}
</style>`;

const SCRIPT_TOGGLE_SENHA = `<script>
(function(){
  document.addEventListener('click',function(ev){
    var btn=ev.target&&ev.target.closest?ev.target.closest('[data-toggle-senha]'):null;
    if(!btn)return;
    var shell=btn.closest('.input-shell--senha');
    var input=shell?shell.querySelector('input'):null;
    if(!input)return;
    var visivel=input.type==='text';
    input.type=visivel?'password':'text';
    btn.setAttribute('aria-pressed',String(!visivel));
    btn.setAttribute('aria-label',visivel?'Visualizar senha':'Ocultar senha');
    var abrir=btn.querySelector('.icone-olho-abrir');
    var ocultar=btn.querySelector('.icone-olho-ocultar');
    if(abrir){if(!visivel)abrir.setAttribute('hidden','');else abrir.removeAttribute('hidden');}
    if(ocultar){if(visivel)ocultar.setAttribute('hidden','');else ocultar.removeAttribute('hidden');}
  });
})();
</script>`;

export function renderizarCabecalhoSiteCofre(entrada: {
  site?: EntradaIdentidadeSiteCofre;
  estado: EstadoVisualCofre;
}): string {
  const identidade = resolverIdentidadeSiteCofre(entrada.site);
  const iconeStatus = entrada.estado === 'salvo' ? ICONE_CHECK : ICONE_CADEADO_ABERTO;
  const rotuloStatus = entrada.estado === 'salvo' ? 'Salvo no cofre' : 'Não preenchido';
  const faviconHtml = identidade.faviconUrl
    ? `<img class="vault-favicon-img" src="${htmlSeguro(identidade.faviconUrl)}" alt="${htmlSeguro(identidade.nomeExibicao)}" width="36" height="36" referrerpolicy="no-referrer" onerror="this.hidden=true;if(this.nextElementSibling)this.nextElementSibling.hidden=false">` +
      `<span class="vault-favicon-fallback" hidden>${htmlSeguro(identidade.iniciais)}</span>`
    : `<span class="vault-favicon-fallback">${htmlSeguro(identidade.iniciais)}</span>`;

  return `<div class="vault-site-header">` +
    `<div class="vault-favicon-wrap">` +
    `<div class="vault-favicon-tile">${faviconHtml}</div>` +
    `<span class="vault-status-badge" data-estado-cofre="${entrada.estado}" aria-label="${rotuloStatus}">${iconeStatus}</span>` +
    `</div>` +
    `<span class="vault-site-slug">${htmlSeguro(identidade.slug)}</span>` +
    `</div>`;
}

export function renderizarCampoTextoCofre(entrada: {
  label: string;
  name?: string;
  id?: string;
  type?: 'text' | 'email';
  value?: string;
  placeholder?: string;
  maxLength?: number;
  minLength?: number;
  pattern?: string;
  inputMode?: string;
  autocomplete?: string;
  required?: boolean;
}): string {
  const attrs = [
    entrada.id ? `id="${htmlSeguro(entrada.id)}"` : '',
    entrada.name ? `name="${htmlSeguro(entrada.name)}"` : '',
    `type="${entrada.type ?? 'text'}"`,
    entrada.value ? `value="${htmlSeguro(entrada.value)}"` : '',
    entrada.placeholder ? `placeholder="${htmlSeguro(entrada.placeholder)}"` : '',
    entrada.minLength ? `minlength="${entrada.minLength}"` : '',
    entrada.maxLength ? `maxlength="${entrada.maxLength}"` : '',
    entrada.pattern ? `pattern="${htmlSeguro(entrada.pattern)}"` : '',
    entrada.inputMode ? `inputmode="${htmlSeguro(entrada.inputMode)}"` : '',
    entrada.autocomplete ? `autocomplete="${htmlSeguro(entrada.autocomplete)}"` : '',
    entrada.required ? 'required' : ''
  ].filter(Boolean).join(' ');

  return `<label class="campo"><span class="campo-label">${htmlSeguro(entrada.label)}</span>` +
    `<div class="input-shell"><input ${attrs}></div></label>`;
}

export function renderizarCampoSenhaCofre(entrada: {
  label: string;
  name?: string;
  id?: string;
  placeholder?: string;
  maxLength?: number;
  autocomplete?: string;
  required?: boolean;
}): string {
  const attrs = [
    entrada.id ? `id="${htmlSeguro(entrada.id)}"` : '',
    entrada.name ? `name="${htmlSeguro(entrada.name)}"` : '',
    'type="password"',
    entrada.placeholder ? `placeholder="${htmlSeguro(entrada.placeholder)}"` : '',
    `maxlength="${entrada.maxLength ?? 256}"`,
    `autocomplete="${htmlSeguro(entrada.autocomplete ?? 'current-password')}"`,
    entrada.required !== false ? 'required' : ''
  ].filter(Boolean).join(' ');

  return `<label class="campo"><span class="campo-label">${htmlSeguro(entrada.label)}</span>` +
    `<div class="input-shell input-shell--senha"><input ${attrs}>` +
    `<button type="button" class="btn-toggle-senha" data-toggle-senha aria-label="Visualizar senha" aria-pressed="false">` +
    `${ICONE_OLHO_ABRIR}${ICONE_OLHO_OCULTAR}</button></div></label>`;
}

export function renderizarConsentimentoNotaCofre(): string {
  return `<p class="consentimento-nota">Ao clicar, você aceita <a href="/termos" target="_blank" rel="noopener">termos de consentimento</a></p>`;
}

export function envolverPaginaCofre(
  titulo: string,
  corpo: string,
  opcoes?: {
    site?: EntradaIdentidadeSiteCofre;
    estado?: EstadoVisualCofre;
    concluido?: boolean;
  }
): string {
  const estado = opcoes?.estado ?? (opcoes?.concluido ? 'salvo' : 'pendente');
  const cabecalhoSite = renderizarCabecalhoSiteCofre({ site: opcoes?.site, estado });
  const classeMain = opcoes?.concluido ? 'vault-shell vault-concluido' : 'vault-shell';

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>${htmlSeguro(titulo)} | Noto</title>` +
    `<link rel="preconnect" href="https://fonts.googleapis.com">` +
    `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>` +
    `<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&display=swap" rel="stylesheet">` +
    `${ESTILO_DESIGN_SYSTEM_COFRE}</head>` +
    `<body><main class="${classeMain}">${cabecalhoSite}${corpo}</main>${SCRIPT_TOGGLE_SENHA}</body></html>`;
}
