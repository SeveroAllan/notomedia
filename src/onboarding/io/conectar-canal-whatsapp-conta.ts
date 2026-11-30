/**
 * Orquestração de I/O para registrar a agenda inicial da conta e iniciar/consultar
 * a conexão do WhatsApp no canal correto: Evolution API (`medico_*`) para
 * consultórios com agenda digital ou WhatsApp Web persistente (`wweb_*`) apenas
 * para quem não possui agenda digital. Compartilhado entre `server.ts` e `dev-local-start.ts`.
 */

import type pg from 'pg';
import {
  consultarAgendaInicialConta,
  registrarEscolhaAgendaInicialConta
} from '../../conta/preferencias-emissao-repositorio.js';
import type { CanalWhatsappTipo, ResultadoPareamentoWweb } from '../../whatsapp-web/whatsapp-web-tipos.js';
import { conectarInstanciaWhatsappMedico, type ResultadoConexaoWhatsapp } from './conectar-instancia-whatsapp-medico.js';
import { consultarStatusInstanciaWhatsapp, type ResultadoStatusWhatsapp } from './consultar-status-instancia-whatsapp.js';

export interface PortaWhatsappWebOnboarding {
  iniciarPareamento(entrada: {
    medicoId: string;
    modoConexao?: 'codigo' | 'qrcode';
    telefoneConsultorio?: string;
  }): Promise<ResultadoPareamentoWweb>;
  consultarStatus(entrada: {
    medicoId: string;
    consultarCodigo?: boolean;
  }): Promise<ResultadoStatusWhatsapp>;
}

export async function buscarCanalWhatsappDoMedico(
  pool: Pick<pg.Pool, 'query'>,
  medicoId: string
): Promise<{ contaId: string | null; canalWhatsapp: CanalWhatsappTipo; usaAgendaFisica: boolean }> {
  const [medRes, instRes] = await Promise.all([
    pool.query('select to_jsonb(m)->>\'conta_id\' as conta_id from public.medicos m where m.id = $1 limit 1', [medicoId])
      .catch(() => ({ rows: [] as any[] })),
    pool.query(
      `select nome_instancia, canal_tipo
         from public.whatsapp_instancias
        where medico_id = $1 and oficial = false and status = 'conectado'
        order by conectado_em desc nulls last
        limit 1`,
      [medicoId]
    ).catch(() => ({ rows: [] as any[] }))
  ]);

  const contaId = medRes.rows[0]?.conta_id ? String(medRes.rows[0].conta_id) : null;
  const agenda = contaId ? await consultarAgendaInicialConta(pool, contaId) : null;
  const inst = instRes.rows[0] as { nome_instancia?: string; canal_tipo?: string } | undefined;

  if (inst?.canal_tipo === 'whatsapp_web' || String(inst?.nome_instancia ?? '').startsWith('wweb_')) {
    return { contaId, canalWhatsapp: 'whatsapp_web', usaAgendaFisica: Boolean(agenda?.usaAgendaFisica ?? true) };
  }
  if (inst?.nome_instancia) {
    return { contaId, canalWhatsapp: 'evolution', usaAgendaFisica: Boolean(agenda?.usaAgendaFisica) };
  }

  const usaFisica = Boolean(agenda?.usaAgendaFisica);
  return { contaId, canalWhatsapp: usaFisica ? 'whatsapp_web' : 'evolution', usaAgendaFisica: usaFisica };
}

export async function registrarAgendaInicialPorMedico(
  pool: Pick<pg.Pool, 'query'>,
  entrada: { medicoId: string; usaAgendaFisica: boolean; nomeAgenda?: string | null }
): Promise<{
  ok: boolean;
  medicoId: string;
  agendaInicialInformada: boolean;
  usaAgendaFisica: boolean;
  nomeAgendaInformada: string | null;
  canalWhatsapp: CanalWhatsappTipo;
  detalhe?: string;
}> {
  const { rows } = await pool.query(
    'select to_jsonb(m)->>\'conta_id\' as conta_id from public.medicos m where m.id = $1 limit 1',
    [entrada.medicoId]
  );
  const contaId = rows[0]?.conta_id ? String(rows[0].conta_id) : '';
  if (!contaId) {
    return {
      ok: false,
      medicoId: entrada.medicoId,
      agendaInicialInformada: false,
      usaAgendaFisica: false,
      nomeAgendaInformada: null,
      canalWhatsapp: 'evolution',
      detalhe: `Conta não localizada para o médico ${entrada.medicoId}.`
    };
  }

  const salvo = await registrarEscolhaAgendaInicialConta(pool, {
    contaId,
    usaAgendaFisica: entrada.usaAgendaFisica,
    nomeAgenda: entrada.nomeAgenda
  });
  return {
    ok: true,
    medicoId: entrada.medicoId,
    agendaInicialInformada: salvo.informada,
    usaAgendaFisica: salvo.usaAgendaFisica,
    nomeAgendaInformada: salvo.nomeAgenda,
    canalWhatsapp: salvo.usaAgendaFisica ? 'whatsapp_web' : 'evolution'
  };
}

export async function iniciarConexaoWhatsappPorAgenda(
  deps: {
    pool: pg.Pool;
    gerenciadorWhatsappWeb: PortaWhatsappWebOnboarding;
    evolutionUrl: string;
    evolutionApiKey: string;
    appWebhookUrl?: string;
    webhookSecret: string;
    exigirWebhookHttps?: boolean;
    aoConectarEvolution?: (medicoId: string) => Promise<void> | void;
  },
  entrada: { medicoId: string; telefoneConsultorio?: string; modoConexao?: 'codigo' | 'qrcode' }
): Promise<ResultadoConexaoWhatsapp & { canalWhatsapp: CanalWhatsappTipo; conectado?: boolean }> {
  const { canalWhatsapp } = await buscarCanalWhatsappDoMedico(deps.pool, entrada.medicoId);
  if (canalWhatsapp === 'whatsapp_web') {
    const res = await deps.gerenciadorWhatsappWeb.iniciarPareamento({
      medicoId: entrada.medicoId,
      modoConexao: entrada.modoConexao,
      telefoneConsultorio: entrada.telefoneConsultorio
    });
    return { ...res, canalWhatsapp: 'whatsapp_web' };
  }

  const webhookUrl = deps.appWebhookUrl ?? '';
  if (deps.exigirWebhookHttps && (!webhookUrl || !/^https:\/\/[^/]+$/i.test(webhookUrl))) {
    return {
      ok: false,
      nomeInstancia: `medico_${entrada.medicoId.replace(/-/g, '').slice(0, 12)}`,
      status: 'erro',
      canalWhatsapp: 'evolution',
      detalhe: 'APP_PUBLIC_ORIGIN HTTPS é obrigatório para pareamento.'
    };
  }

  const res = await conectarInstanciaWhatsappMedico(deps.pool, {
    medicoId: entrada.medicoId,
    telefoneConsultorio: entrada.telefoneConsultorio,
    modoConexao: entrada.modoConexao,
    evolutionUrl: deps.evolutionUrl,
    evolutionApiKey: deps.evolutionApiKey,
    appWebhookUrl: webhookUrl,
    webhookSecret: deps.webhookSecret,
    aoConectar: deps.aoConectarEvolution
  });
  return { ...res, canalWhatsapp: 'evolution' };
}

export async function consultarStatusWhatsappPorAgenda(
  deps: {
    pool: pg.Pool;
    gerenciadorWhatsappWeb: PortaWhatsappWebOnboarding;
    evolutionUrl: string;
    evolutionApiKey: string;
    aoConectarEvolution?: (medicoId: string) => Promise<void> | void;
  },
  entrada: { medicoId: string; consultarCodigo?: boolean }
): Promise<ResultadoStatusWhatsapp & { canalWhatsapp: CanalWhatsappTipo }> {
  const { canalWhatsapp } = await buscarCanalWhatsappDoMedico(deps.pool, entrada.medicoId);
  if (canalWhatsapp === 'whatsapp_web') {
    const st = await deps.gerenciadorWhatsappWeb.consultarStatus({
      medicoId: entrada.medicoId,
      consultarCodigo: entrada.consultarCodigo
    });
    return { ...st, canalWhatsapp: 'whatsapp_web' };
  }

  const st = await consultarStatusInstanciaWhatsapp(deps.pool, {
    medicoId: entrada.medicoId,
    consultarCodigo: entrada.consultarCodigo,
    evolutionUrl: deps.evolutionUrl,
    evolutionApiKey: deps.evolutionApiKey,
    aoConectar: deps.aoConectarEvolution
  });
  return { ...st, canalWhatsapp: 'evolution' };
}
