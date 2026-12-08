import { createHash, randomBytes } from 'node:crypto';
import express, { type Request } from 'express';
import type pg from 'pg';
import type { SupabaseClient } from '@supabase/supabase-js';
import { guardaOrigem, pagina } from '../../cofre/links-router.js';
import { extrairChavesCertificado } from '../../io/fiscal/extrair-chaves-certificado.js';
import { salvarCertificadoMedico } from '../fluxos/salvar-certificado-medico.js';
import { registrarConsentimentoFiscal, adotarReferenciaConsentida, versaoConsentimentoFiscal } from '../fluxos/consentimento-fiscal.js';
import { processarOnboardingXml } from '../fluxos/processar-onboarding-xml.js';
import type { AdnNfseClient } from '../../io/fiscal/adn-nfse-client.js';

export interface LinksCertificadoDeps {
  pool: pg.Pool;
  supabase: SupabaseClient;
  origem: string;
  chaveCriptografia: string;
  pepperCpf: string;
  preparacaoFiscalAtiva: boolean;
  adnNfseClient: AdnNfseClient;
  agendarCadastro: (entrada: { medicoId: string; certificadoId: string; documentoTitular?: string }) => Promise<void>;
  enviarWhatsapp: (medicoId: string, texto: string) => Promise<'simulado' | 'enviado' | 'erro'>;
}

const expirado = pagina('Link seguro', '<h1>Link expirado</h1><p>Este link deixou de valer.<br>Peça um novo link ao Noto pelo WhatsApp.</p>');
const origemRecusada = pagina('Link seguro', '<h1>Não consegui abrir este link</h1><p>Volte para a conversa com o Noto no WhatsApp e abra o link mais recente.</p>');

export class LinksCertificado {
  private tabelaPronta?: Promise<void>;

  constructor(private readonly deps: LinksCertificadoDeps) {}

  private hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private async garantirTabela() {
    if (!this.tabelaPronta) {
      this.tabelaPronta = this.deps.pool.query(`
        create table if not exists certificado_links (
          token_hash text primary key,
          medico_id uuid not null,
          expira_em timestamptz not null,
          usado_em timestamptz
        )
      `).then(() => undefined);
    }
    return this.tabelaPronta;
  }

  async validar(token: string): Promise<boolean> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
    await this.garantirTabela();
    const { rowCount } = await this.deps.pool.query(
      'select 1 from certificado_links where token_hash = $1 and usado_em is null and expira_em > now()',
      [this.hash(token)]
    );
    return (rowCount ?? 0) > 0;
  }

  async consumir(token: string): Promise<string | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    await this.garantirTabela();
    const { rows } = await this.deps.pool.query(
      `update certificado_links
       set usado_em = now()
       where token_hash = $1 and usado_em is null and expira_em > now()
       returning medico_id`,
      [this.hash(token)]
    );
    return rows[0]?.medico_id ?? null;
  }

  async solicitarLink(medicoId: string): Promise<{ ok: boolean; motivo: string }> {
    await this.garantirTabela();
    const token = randomBytes(32).toString('base64url');
    await this.deps.pool.query(
      `insert into certificado_links (token_hash, medico_id, expira_em)
       values ($1, $2, now() + interval '15 minutes')`,
      [this.hash(token), medicoId]
    );
    const url = `${this.deps.origem}/cert/${token}`;

    const falas = [
      'Para enviar seu certificado digital A1 com segurança, use este link exclusivo. O arquivo e a senha são tratados apenas no envio criptografado e nunca aparecem aqui no chat.',
      url
    ];
    let motivo: 'simulado' | 'enviado' | undefined;
    for (const texto of falas) {
      const envio = await this.deps.enviarWhatsapp(medicoId, texto);
      if (envio === 'erro') return { ok: false, motivo: 'erro' };
      motivo = envio;
    }
    return { ok: true, motivo: motivo ?? 'enviado' };
  }

  criarRouter() {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', 1);
    app.use((req, res, next) => {
      res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
      if (!this.deps.origem) { res.status(503).send('Serviço temporariamente indisponível.'); return; }
      guardaOrigem(this.deps.origem, origemRecusada)(req, res, next);
    });

    app.get('/:token', async (req, res) => {
      if (!await this.validar(req.params.token)) {
        res.status(410).type('html').send(expirado);
        return;
      }
      res.type('html').send(pagina('Enviar Certificado A1', `
        <h1>Enviar Certificado Digital A1</h1>
        <p>Selecione seu arquivo (.pfx ou .p12) e digite a senha do certificado.</p>
        <form id="f-cert">
          <label class="campo"><span>Arquivo do certificado (.pfx / .p12)</span><input id="arq" type="file" accept=".pfx,.p12" required></label>
          <label class="campo"><span>Senha do certificado</span><input id="sen" type="password" maxlength="256" required autocomplete="off"></label>
          <label class="autoriza"><input id="cons" type="checkbox" required> <span>Autorizo o Noto a usar o certificado para consultar e emitir minhas NFS-e.</span></label>
          <button class="btn-action" id="btn" type="submit">Enviar certificado</button>
          <p class="nota" id="msg"></p>
        </form>
        <script>
        document.getElementById('f-cert').addEventListener('submit', async (e) => {
          e.preventDefault();
          const f = document.getElementById('arq').files[0];
          const senha = document.getElementById('sen').value;
          const msg = document.getElementById('msg');
          if (!f || !senha) return;
          document.getElementById('btn').disabled = true;
          msg.textContent = 'Enviando com segurança...';
          const reader = new FileReader();
          reader.onload = async () => {
            const b64 = String(reader.result).split(',')[1] || '';
            const r = await fetch(location.pathname + '/enviar', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ arquivoBase64: b64, nomeArquivo: f.name, senha, consentimentoFiscal: '${versaoConsentimentoFiscal}' })
            });
            const html = await r.text();
            document.open(); document.write(html); document.close();
          };
          reader.readAsDataURL(f);
        });
        </script>
      `));
    });

    app.use(express.json({ limit: '10mb' }));
    app.post('/:token/enviar', async (req: Request, res) => {
      try {
        const medicoId = await this.consumir(String(req.params['token'] || ''));
        if (!medicoId) { res.status(410).type('html').send(expirado); return; }

        const { arquivoBase64, nomeArquivo, senha, consentimentoFiscal } = req.body || {};
        if (!arquivoBase64 || !senha || consentimentoFiscal !== versaoConsentimentoFiscal) {
          res.status(400).type('html').send(pagina('Certificado inválido', '<h1>Dados incompletos</h1><p>Peça um novo link no WhatsApp e tente novamente.</p>'));
          return;
        }
        const arquivoBuffer = Buffer.from(String(arquivoBase64), 'base64');
        const cert = extrairChavesCertificado(arquivoBuffer, String(senha));
        if (cert.validoAte && cert.validoAte.getTime() < Date.now()) {
          res.status(400).type('html').send(pagina('Certificado vencido', '<h1>Certificado A1 vencido</h1><p>Envie um certificado válido.</p>'));
          return;
        }

        const salvo = await salvarCertificadoMedico(this.deps.pool, this.deps.supabase, {
          medicoId,
          arquivoBuffer,
          nomeArquivoOriginal: String(nomeArquivo || 'certificado.pfx'),
          senhaCertificado: String(senha)
        });
        await this.deps.agendarCadastro({ medicoId, certificadoId: salvo.certificadoId, documentoTitular: cert.documentoTitular }).catch(() => {});
        await registrarConsentimentoFiscal(this.deps.pool, medicoId, salvo.certificadoId);

        if (cert.documentoTitular) {
          try {
            const consulta = await this.deps.adnNfseClient.buscarNfseMaisRecente(arquivoBuffer, String(senha), cert.documentoTitular);
            const fiscal = await processarOnboardingXml({
              pool: this.deps.pool,
              documentoTitularEsperado: cert.documentoTitular,
              supabase: this.deps.supabase,
              chaveCriptografia: this.deps.chaveCriptografia,
              pepperCpf: this.deps.pepperCpf
            }, medicoId, consulta.documento.xml);
            await adotarReferenciaConsentida(
              { pool: this.deps.pool, preparacaoFiscalAtiva: this.deps.preparacaoFiscalAtiva },
              medicoId,
              fiscal.parametros.dadosReformaTributaria.hash
            );
          } catch {
            // Falha na busca automática do ADN não impede o salvamento do certificado.
          }
        }

        res.status(200).type('html').send(pagina('Certificado salvo', '<h1>Certificado recebido com segurança</h1><p>Você já pode voltar para a conversa com o Noto no WhatsApp.</p>'));
      } catch {
        res.status(400).type('html').send(pagina('Erro no certificado', '<h1>Não consegui validar o certificado</h1><p>Confira o arquivo e a senha. Peça um novo link no WhatsApp para tentar novamente.</p>'));
      }
    });

    return app;
  }
}
