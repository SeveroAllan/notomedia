import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  extrairSlugDoSite,
  resolverIdentidadeSiteCofre
} from '../src/cofre/regras/resolver-site-cofre.js';
import {
  renderizarPaginaAgendaAdaptativa,
  renderizarPaginaAgendaCofre,
  renderizarPaginaCertificadoProfissional,
  renderizarPaginaConcluida
} from '../src/cofre/paginas-cofre-html.js';
import { paginaAcessoSalvo } from '../src/cofre/links-router.js';

describe('resolverIdentidadeSiteCofre', () => {
  it('extrai slug limpo sem protocolo, caminho ou prefixo www', () => {
    expect(extrairSlugDoSite('https://www.app.hidoctor.com.br/login?x=1')).toBe('app.hidoctor.com.br');
    expect(extrairSlugDoSite('app.amplimed.com.br')).toBe('app.amplimed.com.br');
    expect(extrairSlugDoSite('')).toBeNull();
  });

  it('resolve TribeMD com favicon local e slug app.tribemd.com', () => {
    const id = resolverIdentidadeSiteCofre({
      tipo: 'agenda',
      nomeAgenda: 'TribeMD',
      urlPortal: 'https://app.tribemd.com/'
    });
    expect(id.slug).toBe('app.tribemd.com');
    expect(id.faviconUrl).toBe('/assets/tribemd-logo.jpg');
  });

  it('resolve agenda externa com favicon do domínio e certificado com nfse.gov.br', () => {
    const ag = resolverIdentidadeSiteCofre({
      tipo: 'agenda',
      nomeAgenda: 'HiDoctor Web',
      hostPortal: 'app.hidoctor.com.br'
    });
    expect(ag.slug).toBe('app.hidoctor.com.br');
    expect(ag.faviconUrl).toContain('domain=app.hidoctor.com.br');

    const cert = resolverIdentidadeSiteCofre({ tipo: 'certificado' });
    expect(cert.slug).toBe('nfse.gov.br');
    expect(cert.faviconUrl).toContain('domain=nfse.gov.br');
  });
});

describe('design system Login/OTP e elementos visuais do vault', () => {
  it('renderiza página de agenda com favicon, cadeado aberto, slug, visualizar senha e consentimento abaixo do botão', () => {
    const html = renderizarPaginaAgendaCofre({
      nomeAgenda: 'TribeMD',
      urlPortal: 'https://app.tribemd.com/',
      consentimento: 'tribemd-leitura-v1',
      tipoLogin: 'email'
    });

    expect(html).toContain('--bg:#FFFFFF');
    expect(html).toContain('--surface:#F4F4F5');
    expect(html).not.toContain('box-shadow');
    expect(html).not.toContain('vault-subtitle">');
    expect(html).toContain('"Geist",sans-serif');
    expect(html).toContain('src="/assets/tribemd-logo.jpg"');
    expect(html).toContain('<span class="vault-site-slug">app.tribemd.com</span>');
    expect(html).toContain('data-estado-cofre="pendente"');
    expect(html).toContain('aria-label="Não preenchido"');
    expect(html).toContain('data-toggle-senha');
    expect(html).toContain('aria-label="Visualizar senha"');
    expect(html).toContain('Ao clicar, você aceita <a href="/termos" target="_blank" rel="noopener">termos de consentimento</a>');
    expect(html).toContain('name="consentimento" type="hidden" value="tribemd-leitura-v1"');

    const idxBotao = html.indexOf('type="submit"');
    const idxConsentimento = html.indexOf('Ao clicar, você aceita');
    expect(idxBotao).toBeGreaterThan(-1);
    expect(idxConsentimento).toBeGreaterThan(idxBotao);
  });

  it('renderiza agenda adaptativa com favicon do host descoberto e slug abaixo do favicon', () => {
    const html = renderizarPaginaAgendaAdaptativa({
      nomeAgenda: 'iClinic (Afya)',
      hostPortal: 'app.iclinic.com.br',
      consentimento: 'iclinic-leitura-v1'
    });
    expect(html).toContain('domain=app.iclinic.com.br');
    expect(html).toContain('<span class="vault-site-slug">app.iclinic.com.br</span>');
    expect(html).toContain('data-estado-cofre="pendente"');
    expect(html).toContain('data-toggle-senha');
  });

  it('renderiza página de Certificado A1 com visualizar senha e consentimento abaixo do botão', () => {
    const html = renderizarPaginaCertificadoProfissional({
      nomeProfissional: 'Dra. Maria Souza',
      versaoConsentimento: 'continuar-a1-v1'
    });
    expect(html).toContain('nfse.gov.br');
    expect(html).toContain('data-estado-cofre="pendente"');
    expect(html).toContain('data-toggle-senha');
    expect(html).toContain('Ao clicar, você aceita');
  });

  it('exibe o mesmo favicon com ícone de check após salvar no cofre', () => {
    const htmlSalvo = paginaAcessoSalvo('5551999998888', {
      tipo: 'agenda',
      nomeAgenda: 'TribeMD',
      urlPortal: 'https://app.tribemd.com/'
    });
    expect(htmlSalvo).toContain('src="/assets/tribemd-logo.jpg"');
    expect(htmlSalvo).toContain('<span class="vault-site-slug">app.tribemd.com</span>');
    expect(htmlSalvo).toContain('data-estado-cofre="salvo"');
    expect(htmlSalvo).toContain('aria-label="Salvo no cofre"');
    expect(htmlSalvo).toContain('https://wa.me/5551999998888');

    const htmlCertSalvo = renderizarPaginaConcluida({
      titulo: 'Certificado A1 salvo',
      mensagem: 'Tudo pronto no WhatsApp.',
      site: { tipo: 'certificado' }
    });
    expect(htmlCertSalvo).toContain('nfse.gov.br');
    expect(htmlCertSalvo).toContain('data-estado-cofre="salvo"');
  });

  it('aplica o design system do Login/OTP e visualizar senha nos modais do cofre e páginas institucionais', () => {
    const indexHtml = readFileSync(new URL('../src/ui/index.html', import.meta.url), 'utf8');
    expect(indexHtml).toContain('id="badgeModalCofre"');
    expect(indexHtml).toContain('id="badgeModalCofreAmplimed"');
    expect(indexHtml).toContain('app.tribemd.com');
    expect(indexHtml).toContain('app.amplimed.com.br');
    expect(indexHtml).toContain('data-toggle-senha');
    expect(indexHtml).toContain('Ao clicar, você aceita');

    for (const pagina of ['sobre.html', 'termos.html', 'privacidade.html']) {
      const conteudo = readFileSync(new URL(`../src/ui/${pagina}`, import.meta.url), 'utf8');
      expect(conteudo).toContain('--bg: #FFFFFF');
      expect(conteudo).toContain('--surface: #F4F4F5');
      expect(conteudo).not.toContain('box-shadow');
      expect(conteudo).toContain('Geist');
    }
  });
});
