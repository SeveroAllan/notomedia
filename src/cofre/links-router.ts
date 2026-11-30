import { MENSAGEM_INSTABILIDADE, registroErroNoto } from '../observabilidade/erros.js';
import express, { type Request } from 'express';
import { z } from 'zod';
import { AGENDAS_SUPORTADAS } from '../agenda/agendas-suportadas.js';
import type { LinksCofre } from './links.js';
import type { LinksOnboardingService } from './links-onboarding-service.js';
import { criarRouterLinksOnboarding } from './links-onboarding-router.js';
import {
    envolverPaginaCofre,
    renderizarPaginaAgendaAdaptativa,
    renderizarPaginaAgendaCofre,
    renderizarPaginaConcluida,
    renderizarPaginaRegistroProfissional
} from './paginas-cofre-html.js';
import type { EntradaIdentidadeSiteCofre } from './regras/resolver-site-cofre.js';
import { normalizarCrm } from '../conta/validar-dados-emissao.js';

const credencial = z.object({ email: z.string().trim().email().max(254), senha: z.string().min(1).max(256), consentimento: z.enum([AGENDAS_SUPORTADAS.tribemd.consentimento, AGENDAS_SUPORTADAS.amplimed.consentimento]) }).strict();
const credencialAdaptativa = z.object({ email: z.string().trim().min(2).max(254), senha: z.string().min(1).max(256), consentimento: z.string().trim().min(3).max(80) }).strict();
const apagar = (req: Request) => { if (Buffer.isBuffer((req as any).rawBody)) (req as any).rawBody.fill(0); delete (req as any).rawBody; req.body = {}; };

export const pagina = (
    titulo: string,
    corpo: string,
    opcoes?: { site?: EntradaIdentidadeSiteCofre; estado?: 'pendente' | 'salvo'; concluido?: boolean }
) => envolverPaginaCofre(titulo, corpo, opcoes);

const expirado = pagina('Link seguro', `<div class="vault-heading"><h1>Link expirado</h1><p class="vault-subtitle">Este link deixou de valer.<br>Peça um novo link ao Noto pelo WhatsApp.</p></div>`, { site: { tipo: 'noto' }, estado: 'pendente' });
const origemRecusada = pagina('Link seguro', `<div class="vault-heading"><h1>Não consegui abrir este link</h1><p class="vault-subtitle">Volte para a conversa com o Noto no WhatsApp e abra o link mais recente que eu te enviei.</p></div><div class="vault-acoes"><a class="btn-action" href="whatsapp://">Voltar para o WhatsApp</a><p class="nota">Se o link mais recente também não abrir, me peça um novo por lá.</p></div>`, { site: { tipo: 'noto' }, estado: 'pendente' });
const entradaRecusada = pagina('Conectar agenda', `<div class="vault-heading"><h1>Não consegui ler os dados</h1><p class="vault-subtitle">Confira o e-mail e a senha informados. Depois toque em salvar novamente.</p></div>`, { site: { tipo: 'noto' }, estado: 'pendente' });

/** Guarda de origem/host compartilhada pelos links seguros (/c e /p). */
export function guardaOrigem(origem: string, paginaRecusada: string) {
    return (req: Request, res: express.Response, next: () => void) => {
        const url = new URL(origem);
        const semWww = url.host.replace(/^www\./, '');
        const hostsPublicos = new Set([url.host, semWww, 'www.' + semWww,
            req.header('x-forwarded-host')?.split(',')[0]?.trim()].filter((host): host is string => !!host));
        const origemAceita = (valor: string) => {
            try {
                const recebida = new URL(valor);
                return hostsPublicos.has(recebida.host) && (recebida.protocol === url.protocol ||
                    recebida.protocol === 'http:' && url.protocol === 'https:' && req.secure);
            } catch { return false; }
        };
        // O POST precisa de Origin/Referer/Sec-Fetch-Site compatível; sem todos eles (navegadores móveis antigos), a capacidade é o token descartável na URL.
        const postConfiavel = () => {
            const cabecalhoOrigem = req.header('origin');
            // No formulário com no-referrer, Origin null segue a mesma cadeia de um cabeçalho ausente.
            if (cabecalhoOrigem !== undefined && cabecalhoOrigem !== 'null') return origemAceita(cabecalhoOrigem);
            const referer = req.header('referer');
            if (referer !== undefined) { try { return origemAceita(new URL(referer).origin); } catch { return false; } }
            const fetchSite = req.header('sec-fetch-site');
            if (fetchSite !== undefined) return fetchSite === 'same-origin' || fetchSite === 'none';
            return true;
        };
        if (!hostsPublicos.has(req.headers.host ?? '') || url.protocol === 'https:' && !req.secure || req.method === 'POST' && !postConfiavel()) {
            // Não copiar caminhos, credenciais de URL ou valores arbitrários de cabeçalhos para o log.
            const valor = (nome: string) => {
                const v = req.header(nome);
                if (!v) return '-';
                if (nome === 'origin' && v === 'null') return 'null';
                if (nome === 'origin' || nome === 'referer') { try { return new URL(v).origin; } catch { return 'invalido'; } }
                if (nome === 'sec-fetch-site') return ['same-origin', 'same-site', 'cross-site', 'none'].includes(v) ? v : 'invalido';
                if (nome === 'x-forwarded-proto') return v.split(',').map(p => ['http', 'https'].includes(p.trim()) ? p.trim() : 'invalido').join(',');
                return v.split(',').map(h => /^[a-z0-9.[\]:-]+$/i.test(h.trim()) ? h.trim().replace(/[A-Za-z0-9_-]{43,}/g, '[OCULTO]') : 'invalido').join(',');
            };
            console.warn(registroErroNoto('ORIGEM_RECUSADA', 'tecnico', { detalhe: 'metodo=' + req.method + ' origin=' + valor('origin') + ' referer=' + valor('referer') + ' secfetch=' + valor('sec-fetch-site') + ' host=' + valor('host') + ' xfh=' + valor('x-forwarded-host') + ' xfp=' + valor('x-forwarded-proto') }));
            res.status(403).type('html').send(paginaRecusada); return;
        }
        next();
    };
}

export function criarRouterLinksCofre(
    links: LinksCofre | undefined,
    origem: string,
    obterWhatsappAssistente?: () => Promise<string | null>,
    registroAtivo = false,
    linksOnboarding?: LinksOnboardingService
) {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', 1);
    app.use((req, res, next) => {
        res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options':'DENY' });
        if ((!links && !linksOnboarding) || !origem) { res.status(503).send('Estamos com uma instabilidade no sistema. Tente novamente em instantes.'); return; }
        guardaOrigem(origem, origemRecusada)(req, res, next);
    });
    if (linksOnboarding) {
        app.use(criarRouterLinksOnboarding(linksOnboarding, obterWhatsappAssistente));
    }
    // Mesmo cofre, mesma guarda de origem e token de uso único da agenda;
    // finalidade separada para jamais tratar CRM/RQE como senha de portal.
    const cadastroManual=z.object({
      crm:z.string().trim().min(1).max(60).refine(v=>!!normalizarCrm(v)?.includes('/')),
      rqe:z.string().trim().max(12).regex(/^\d*$/)
    }).strict();
    app.get('/registro/:token', async(req,res)=>{
      if(!registroAtivo){res.status(404).send('Página indisponível.');return;}
      try{
        const r=await links!.validarLinkRegistro(req.params.token);
        if(!r){res.status(410).type('html').send(expirado);return;}
        res.type('html').send(renderizarPaginaRegistroProfissional(r.nome));
      }catch{res.status(503).type('html').send(pagina('Indisponível','<div class="vault-heading"><h1>Não consegui abrir a página agora</h1><p class="vault-subtitle">Não alterei seus dados.</p></div>',{site:{tipo:'registro'},estado:'pendente'}));}
    });
    app.use(express.urlencoded({limit:'4kb',extended:false}),express.json({limit:'4kb'}));
    app.post('/registro/:token/enviar',async(req,res)=>{
      if(!registroAtivo){apagar(req);res.status(404).send('Página indisponível.');return;}
      try{
        const dados=cadastroManual.parse(req.body);
        apagar(req);
        const ok=await links!.enviarRegistroManual(req.params.token,dados);
        if(!ok){res.status(410).type('html').send(expirado);return;}
        const telefone=await obterWhatsappAssistente?.().catch(()=>null);
        res.status(202).type('html').send(renderizarPaginaConcluida({
          titulo:'Dados recebidos',
          mensagem:'O Noto vai apresentar CRM e RQE, se informado, para sua confirmação no WhatsApp. O cadastro profissional ainda não foi alterado.',
          telefoneAssistente:telefone,
          site:{tipo:'registro'},
          nota:'Você pode fechar esta página; não precisa enviar outra mensagem.'
        }));
      }catch(erro){
        if(erro instanceof z.ZodError){
          res.status(400).type('html').send(pagina('Dados inválidos',
            '<div class="vault-heading"><h1>Confira os dados</h1><p class="vault-subtitle">Informe o CRM com UF e, se houver, apenas os números do RQE. Nada foi cadastrado.</p></div>',{site:{tipo:'registro'},estado:'pendente'}));
        }else{
          res.status(503).type('html').send(pagina('Não concluído',
            '<div class="vault-heading"><h1>Não concluí o preenchimento</h1><p class="vault-subtitle">Não alterei seus dados profissionais.</p></div>',{site:{tipo:'registro'},estado:'pendente'}));
        }
      }finally{apagar(req);}
    });

    app.get('/:token', async (req, res) => {
        try {
            const token = req.params.token;
            if (links && await links.validar(token)) {
                // A ação relativa conserva o token só na URL, sem copiá-lo para a resposta.
                const chave = await links.agendaDoLink(token) ?? 'tribemd';
                const ag = AGENDAS_SUPORTADAS[chave];
                res.type('html').send(renderizarPaginaAgendaCofre({
                    nomeAgenda: ag.nome,
                    urlPortal: ag.urlLoginPadrao,
                    consentimento: ag.consentimento,
                    tipoLogin: chave === 'amplimed' ? 'text' : 'email',
                    rotuloLogin: chave === 'amplimed' ? 'E-mail ou usuário' : 'E-mail',
                    textoBotao: 'Salvar e conectar'
                }));
                return;
            }
            const adaptativa = linksOnboarding ? await linksOnboarding.validarLinkAgendaAdaptativa(token) : null;
            if (adaptativa) {
                res.type('html').send(renderizarPaginaAgendaAdaptativa(adaptativa));
                return;
            }
            res.status(410).type('html').send(expirado);
        } catch { res.status(503).send('Estamos com uma instabilidade no sistema. Tente novamente em instantes.'); }
    });
    app.use(express.json({ limit: '4kb' }), express.urlencoded({ limit: '4kb', extended: false }));
    app.post('/:token/enviar', async (req, res) => {
        let dados: { email: string; senha: string; consentimento: string } | undefined;
        try {
            const token = req.params.token as string;
            const adaptativa = linksOnboarding ? await linksOnboarding.validarLinkAgendaAdaptativa(token) : null;
            const ehAdaptativa = Boolean(adaptativa);
            const agendaChave = !ehAdaptativa && links ? await links.agendaDoLink(token).catch(() => null) : null;
            const siteSalvo: EntradaIdentidadeSiteCofre = adaptativa
                ? { tipo: 'agenda', nomeAgenda: adaptativa.nomeAgenda, hostPortal: adaptativa.hostPortal, urlPortal: adaptativa.urlPortal }
                : (() => {
                    const ag = AGENDAS_SUPORTADAS[agendaChave ?? 'tribemd'];
                    return { tipo: 'agenda', nomeAgenda: ag.nome, urlPortal: ag.urlLoginPadrao };
                })();
            dados = ehAdaptativa ? credencialAdaptativa.parse(req.body) : credencial.parse(req.body);
            apagar(req);
            const consumiu = ehAdaptativa
                ? await linksOnboarding!.consumirLinkAgendaAdaptativa(token, dados)
                : Boolean(links && await links.enviarCredencial(token, dados));
            if (!consumiu) { res.status(410).type('html').send(expirado); return; }
            const telefone = await obterWhatsappAssistente?.().catch(() => null);
            res.status(202).type('html').send(paginaAcessoSalvo(telefone, siteSalvo));
        } catch (erro) {
            if (erro instanceof z.ZodError) console.warn(registroErroNoto('SALVAR_ACESSO_RECUSADO', 'tecnico', { detalhe: 'campos=' + erro.issues.map(i => i.path.join('.')).join(',') }));
            else console.warn(registroErroNoto('SALVAR_ACESSO_FALHOU', 'tecnico', { etapa: 'pagina_acesso' }));
            if (erro instanceof z.ZodError) { res.status(400).type('html').send(entradaRecusada); }
            else res.status(503).send(MENSAGEM_INSTABILIDADE);
        } finally { if (dados) { dados.email = ''; dados.senha = ''; } apagar(req); }
    });
    app.use((_req, res) => res.status(404).send('Página indisponível.'));
    app.use((_erro: unknown, req: Request, res: express.Response, _next: unknown) => { apagar(req); res.status(400).type('html').send(entradaRecusada); });
    return app;
}

/** O botão é cortesia: a continuação depende do evento de verificação, nunca do clique. */
export function paginaAcessoSalvo(telefone?: string | null, site?: EntradaIdentidadeSiteCofre): string {
    return renderizarPaginaConcluida({
        titulo: 'Salvo no seu cofre',
        mensagem: 'O Noto já está verificando a conexão e continua com você pelo WhatsApp.',
        telefoneAssistente: telefone,
        site: site ?? { tipo: 'noto' },
        nota: 'Você pode fechar esta página. Não precisa me avisar que salvou.'
    });
}
