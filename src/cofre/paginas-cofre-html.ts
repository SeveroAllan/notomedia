/**
 * Geração pura das páginas HTML seguras do cofre (`/c/...`): agenda dedicada
 * ou adaptativa, cadastro de múltiplos profissionais (Nome, CRM, RQE),
 * certificado A1 individual por profissional, XML de referência e registro manual.
 */

import {
  envolverPaginaCofre,
  htmlSeguro,
  renderizarCampoSenhaCofre,
  renderizarCampoTextoCofre,
  renderizarConsentimentoNotaCofre
} from './design-system-cofre-html.js';
import type { EntradaIdentidadeSiteCofre } from './regras/resolver-site-cofre.js';

export { envolverPaginaCofre, htmlSeguro };

export function renderizarPaginaAgendaCofre(entrada: {
  nomeAgenda: string;
  hostPortal?: string | null;
  urlPortal?: string | null;
  consentimento: string;
  tipoLogin?: 'email' | 'text';
  rotuloLogin?: string;
  textoBotao?: string;
}): string {
  const nome = htmlSeguro(entrada.nomeAgenda);
  const tipoLogin = entrada.tipoLogin ?? 'text';
  const rotuloLogin = entrada.rotuloLogin ?? (tipoLogin === 'email' ? 'E-mail' : 'E-mail ou usuário');
  const textoBotao = htmlSeguro(entrada.textoBotao ?? 'Salvar e conectar');
  const site: EntradaIdentidadeSiteCofre = {
    tipo: 'agenda',
    nomeAgenda: entrada.nomeAgenda,
    hostPortal: entrada.hostPortal,
    urlPortal: entrada.urlPortal
  };

  return envolverPaginaCofre(
    `Conectar ${entrada.nomeAgenda}`,
    `<div class="vault-heading">` +
    `<h1>Conectar ${nome}</h1>` +
    `</div>` +
    `<form class="vault-form" method="post" onsubmit="this.action=location.pathname+'/enviar'">` +
    renderizarCampoTextoCofre({
      label: rotuloLogin,
      name: 'email',
      type: tipoLogin,
      placeholder: tipoLogin === 'email' ? 'seu@email.com' : 'E-mail ou usuário',
      maxLength: 254,
      autocomplete: 'username',
      required: true
    }) +
    renderizarCampoSenhaCofre({
      label: 'Senha',
      name: 'senha',
      placeholder: 'Digite sua senha',
      maxLength: 256,
      autocomplete: 'current-password',
      required: true
    }) +
    `<input name="consentimento" type="hidden" value="${htmlSeguro(entrada.consentimento)}">` +
    `<div class="vault-acoes">` +
    `<button class="btn-action" type="submit">${textoBotao}</button>` +
    renderizarConsentimentoNotaCofre() +
    `</div></form>`,
    { site, estado: 'pendente' }
  );
}

export function renderizarPaginaAgendaAdaptativa(entrada: {
  nomeAgenda: string;
  hostPortal: string | null;
  consentimento: string;
}): string {
  return renderizarPaginaAgendaCofre({
    nomeAgenda: entrada.nomeAgenda,
    hostPortal: entrada.hostPortal,
    consentimento: entrada.consentimento,
    tipoLogin: 'text',
    rotuloLogin: 'E-mail ou usuário',
    textoBotao: 'Salvar e conectar'
  });
}

export function renderizarPaginaRegistroProfissional(nomeProfissional: string): string {
  const nome = htmlSeguro(nomeProfissional);
  return envolverPaginaCofre(
    'Dados profissionais',
    `<div class="vault-heading">` +
    `<h1>Dados profissionais</h1>` +
    `<p class="vault-subtitle">Confira o nome: ${nome}. Preencha CRM com UF e, se tiver, o RQE. Nada será salvo no cadastro profissional antes da sua confirmação no WhatsApp.</p>` +
    `</div>` +
    `<form class="vault-form" method="post" onsubmit="this.action=location.pathname+'/enviar'">` +
    renderizarCampoTextoCofre({
      label: 'CRM com UF',
      name: 'crm',
      minLength: 4,
      maxLength: 60,
      placeholder: '12345/RS',
      autocomplete: 'off',
      required: true
    }) +
    renderizarCampoTextoCofre({
      label: 'RQE (se houver)',
      name: 'rqe',
      maxLength: 12,
      pattern: '[0-9]*',
      inputMode: 'numeric',
      placeholder: 'Opcional',
      autocomplete: 'off'
    }) +
    `<div class="vault-acoes">` +
    `<button class="btn-action" type="submit">Enviar dados para revisão</button>` +
    renderizarConsentimentoNotaCofre() +
    `</div></form>`,
    { site: { tipo: 'registro' }, estado: 'pendente' }
  );
}

export function renderizarPaginaCadastroProfissionais(existentes: readonly string[] = []): string {
  const resumo = existentes.length
    ? `<p class="nota">Profissionais já cadastrados: ${htmlSeguro(existentes.join(', '))}.</p>`
    : '';
  return envolverPaginaCofre(
    'Cadastrar profissionais',
    `<div class="vault-heading">` +
    `<h1>Profissionais da conta</h1>` +
    `${resumo}</div>` +
    `<div id="alertaForm" class="alerta" role="alert"></div>` +
    `<form id="formProfissionais" class="vault-form" method="post" onsubmit="return enviarProfissionais(event)">` +
    `<div id="listaProfissionais">` +
    `<div class="bloco" data-item>` +
    `<div class="bloco-topo"><span>Profissional 1</span></div>` +
    renderizarCampoTextoCofre({ label: 'Nome completo *', name: 'nome', placeholder: 'Ex.: Dra. Maria Souza', maxLength: 150, autocomplete: 'name', required: true }) +
    `<div class="linha-2">` +
    renderizarCampoTextoCofre({ label: 'CRM com UF *', name: 'crm', placeholder: '12345/SP', maxLength: 40, autocomplete: 'off', required: true }) +
    renderizarCampoTextoCofre({ label: 'RQE (opcional)', name: 'rqe', placeholder: '67890', maxLength: 12, inputMode: 'numeric', autocomplete: 'off' }) +
    `</div></div></div>` +
    `<button type="button" class="btn-sec" id="btnAddProfissional" onclick="adicionarLinha()">+ Adicionar outro profissional</button>` +
    `<div class="vault-acoes">` +
    `<button type="submit" class="btn-action" id="btnSalvarProfissionais">Salvar e continuar</button>` +
    renderizarConsentimentoNotaCofre() +
    `</div></form>` +
    `<script>
function atualizarTitulos(){
  document.querySelectorAll('#listaProfissionais [data-item]').forEach(function(el,idx){
    el.querySelector('.bloco-topo span').textContent='Profissional '+(idx+1);
  });
}
function adicionarLinha(){
  var lista=document.getElementById('listaProfissionais');
  if(lista.children.length>=20)return;
  var div=document.createElement('div');
  div.className='bloco';div.setAttribute('data-item','');
  div.innerHTML='<div class="bloco-topo"><span></span><button type="button" class="btn-remover" onclick="this.closest(\\'[data-item]\\').remove();atualizarTitulos()">Remover</button></div>'
    +'<label class="campo"><span class="campo-label">Nome completo *</span><div class="input-shell"><input name="nome" type="text" required placeholder="Ex.: Dr. João Pereira" maxlength="150"></div></label>'
    +'<div class="linha-2"><label class="campo"><span class="campo-label">CRM com UF *</span><div class="input-shell"><input name="crm" type="text" required placeholder="12345/SP" maxlength="40"></div></label>'
    +'<label class="campo"><span class="campo-label">RQE (opcional)</span><div class="input-shell"><input name="rqe" type="text" placeholder="Opcional" maxlength="12" inputmode="numeric"></div></label></div>';
  lista.appendChild(div);atualizarTitulos();
}
async function enviarProfissionais(ev){
  ev.preventDefault();
  var alerta=document.getElementById('alertaForm'),btn=document.getElementById('btnSalvarProfissionais');
  alerta.style.display='none';btn.disabled=true;btn.textContent='Salvando...';
  var itens=[];
  document.querySelectorAll('#listaProfissionais [data-item]').forEach(function(el){
    itens.push({nome:el.querySelector('[name="nome"]').value,crm:el.querySelector('[name="crm"]').value,rqe:el.querySelector('[name="rqe"]').value});
  });
  try{
    var r=await fetch(location.pathname+'/enviar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({profissionais:itens})});
    var html=await r.text();
    if(r.ok){document.open();document.write(html);document.close();return false;}
    alerta.textContent=html.indexOf('<')===-1?html:'Confira nome completo e CRM com UF (ex.: 12345/SP).';
    alerta.style.display='block';
  }catch(e){alerta.textContent='Falha de conexão. Tente novamente.';alerta.style.display='block';}
  finally{btn.disabled=false;btn.textContent='Salvar e continuar';}
  return false;
}
</script>`,
    { site: { tipo: 'profissionais' }, estado: 'pendente' }
  );
}

export function renderizarPaginaCertificadoProfissional(entrada: {
  nomeProfissional: string;
  versaoConsentimento: string;
}): string {
  const nome = htmlSeguro(entrada.nomeProfissional);
  const versao = htmlSeguro(entrada.versaoConsentimento);
  return envolverPaginaCofre(
    `Certificado A1 — ${entrada.nomeProfissional}`,
    `<div class="vault-heading">` +
    `<h1>Certificado A1 — ${nome}</h1>` +
    `</div>` +
    `<div id="alertaCert" class="alerta" role="alert"></div>` +
    `<form id="formCert" class="vault-form" onsubmit="return enviarCertificado(event)">` +
    `<label class="upload-box" for="arquivoPfx">` +
    `<input id="arquivoPfx" type="file" accept=".pfx,.p12" required onchange="document.getElementById('nomeArquivoPfx').textContent=this.files[0]?this.files[0].name:''">` +
    `<span class="upload-titulo">Selecionar arquivo .pfx ou .p12</span>` +
    `<span class="upload-desc">Toque para escolher o certificado A1</span>` +
    `<span class="upload-nome" id="nomeArquivoPfx"></span>` +
    `</label>` +
    renderizarCampoSenhaCofre({
      id: 'senhaPfx',
      label: 'Senha do certificado',
      placeholder: 'Digite a senha do certificado A1',
      autocomplete: 'off',
      required: true
    }) +
    `<div class="vault-acoes">` +
    `<button type="submit" class="btn-action" id="btnEnviarCert">Salvar certificado A1</button>` +
    renderizarConsentimentoNotaCofre() +
    `</div></form>` +
    `<script>
async function enviarCertificado(ev){
  ev.preventDefault();
  var alerta=document.getElementById('alertaCert'),btn=document.getElementById('btnEnviarCert');
  var arq=document.getElementById('arquivoPfx').files[0],senha=document.getElementById('senhaPfx').value;
  if(!arq||!senha){alerta.textContent='Selecione o arquivo .pfx/.p12 e informe a senha.';alerta.style.display='block';return false;}
  alerta.style.display='none';btn.disabled=true;btn.textContent='Validando certificado...';
  try{
    var base64=await new Promise(function(res,rej){
      var rd=new FileReader();
      rd.onload=function(){res(String(rd.result||'').split(',')[1]||'');};
      rd.onerror=rej;rd.readAsDataURL(arq);
    });
    var r=await fetch(location.pathname+'/enviar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({arquivoBase64:base64,senha:senha,consentimentoFiscal:'${versao}'})});
    var txt=await r.text();
    if(r.ok){document.open();document.write(txt);document.close();return false;}
    alerta.textContent=txt.indexOf('<')===-1?txt:'Certificado A1 ou senha inválidos. Confira e tente novamente.';
    alerta.style.display='block';
  }catch(e){alerta.textContent='Não foi possível enviar o certificado agora.';alerta.style.display='block';}
  finally{btn.disabled=false;btn.textContent='Salvar certificado A1';}
  return false;
}
</script>`,
    { site: { tipo: 'certificado' }, estado: 'pendente' }
  );
}

export function renderizarPaginaXmlProfissional(nomeProfissional: string): string {
  const nome = htmlSeguro(nomeProfissional);
  return envolverPaginaCofre(
    `XML de referência — ${nomeProfissional}`,
    `<div class="vault-heading">` +
    `<h1>XML — ${nome}</h1>` +
    `</div>` +
    `<div id="alertaXml" class="alerta" role="alert"></div>` +
    `<form class="vault-form" onsubmit="return enviarXml(event)">` +
    `<label class="upload-box" for="arquivoXml">` +
    `<input id="arquivoXml" type="file" accept=".xml,application/xml,text/xml" required onchange="document.getElementById('nomeArquivoXml').textContent=this.files[0]?this.files[0].name:''">` +
    `<span class="upload-titulo">Selecionar arquivo XML (.xml)</span>` +
    `<span class="upload-desc">Toque para escolher o XML da NFS-e</span>` +
    `<span class="upload-nome" id="nomeArquivoXml"></span>` +
    `</label>` +
    `<div class="vault-acoes">` +
    `<button type="submit" class="btn-action" id="btnEnviarXml">Importar XML</button>` +
    renderizarConsentimentoNotaCofre() +
    `</div></form>` +
    `<script>
async function enviarXml(ev){
  ev.preventDefault();
  var alerta=document.getElementById('alertaXml'),btn=document.getElementById('btnEnviarXml');
  var arq=document.getElementById('arquivoXml').files[0];
  if(!arq){alerta.textContent='Selecione um arquivo XML válido.';alerta.style.display='block';return false;}
  alerta.style.display='none';btn.disabled=true;btn.textContent='Importando...';
  try{
    var xmlString=await arq.text();
    var r=await fetch(location.pathname+'/enviar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({xmlString:xmlString})});
    var txt=await r.text();
    if(r.ok){document.open();document.write(txt);document.close();return false;}
    alerta.textContent=txt.indexOf('<')===-1?txt:'Não foi possível ler o XML enviado.';
    alerta.style.display='block';
  }catch(e){alerta.textContent='Falha de conexão ao importar o XML.';alerta.style.display='block';}
  finally{btn.disabled=false;btn.textContent='Importar XML';}
  return false;
}
</script>`,
    { site: { tipo: 'xml' }, estado: 'pendente' }
  );
}

export function renderizarPaginaConcluida(entrada: {
  titulo: string;
  mensagem: string;
  telefoneAssistente?: string | null;
  site?: EntradaIdentidadeSiteCofre;
  nota?: string;
}): string {
  const destino = entrada.telefoneAssistente && /^\d{10,15}$/.test(entrada.telefoneAssistente)
    ? `https://wa.me/${entrada.telefoneAssistente}`
    : 'whatsapp://';
  const nota = entrada.nota ?? 'Você pode fechar esta página. O Noto continua com você no WhatsApp.';
  return envolverPaginaCofre(
    entrada.titulo,
    `<div class="vault-heading">` +
    `<h1>${htmlSeguro(entrada.titulo)}</h1>` +
    `<p class="vault-subtitle">${htmlSeguro(entrada.mensagem)}</p>` +
    `</div>` +
    `<div class="vault-acoes">` +
    `<a class="btn-action" href="${destino}">Voltar para o WhatsApp</a>` +
    `<p class="nota">${htmlSeguro(nota)}</p>` +
    `</div>`,
    { site: entrada.site ?? { tipo: 'noto' }, estado: 'salvo', concluido: true }
  );
}
