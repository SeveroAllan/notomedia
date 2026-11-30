/**
 * Persistência Postgres das preferências de emissão da conta capturadas pela IA
 * na conversa do WhatsApp. Separado de `preferencias-emissao.ts` para manter as
 * regras de mesclagem e pendência puras e testáveis sem banco.
 */

import type pg from 'pg';
import {
  mesclarPreferenciasEmissao,
  PREFERENCIAS_EMISSAO_VAZIAS,
  preferenciasEmissaoCompletas,
  reconciliarPreferenciasComFalaDoMedico,
  type AtualizacaoPreferenciasEmissao,
  type PreferenciasEmissaoConta
} from './preferencias-emissao.js';

interface LinhaPreferenciasDb {
  emitir_apenas_com_comprovante: boolean | null;
  revisao_diaria_agenda: boolean | null;
  enviar_nota_para_paciente: boolean | null;
  pedir_aprovacao_antes_emitir: boolean | null;
  solicitar_cpf_direto_paciente: boolean | null;
}

function mapearLinha(row: LinhaPreferenciasDb | undefined): PreferenciasEmissaoConta {
  if (!row) return { ...PREFERENCIAS_EMISSAO_VAZIAS };
  return {
    emitirApenasComComprovante: row.emitir_apenas_com_comprovante ?? null,
    revisaoDiariaAgenda: row.revisao_diaria_agenda ?? null,
    enviarNotaParaPaciente: row.enviar_nota_para_paciente ?? null,
    pedirAprovacaoAntesDeEmitir: row.pedir_aprovacao_antes_emitir ?? null,
    solicitarCpfDiretoPaciente: row.solicitar_cpf_direto_paciente ?? null
  };
}

export async function consultarPreferenciasEmissaoConta(
  pool: Pick<pg.Pool, 'query'>,
  contaId: string
): Promise<PreferenciasEmissaoConta> {
  if (!contaId) return { ...PREFERENCIAS_EMISSAO_VAZIAS };
  try {
    const { rows } = await pool.query(
      `select emitir_apenas_com_comprovante,
              revisao_diaria_agenda,
              enviar_nota_para_paciente,
              pedir_aprovacao_antes_emitir,
              solicitar_cpf_direto_paciente
         from public.conta_preferencias_emissao
        where conta_id = $1
        limit 1`,
      [contaId]
    );
    return mapearLinha(rows[0] as LinhaPreferenciasDb | undefined);
  } catch {
    return { ...PREFERENCIAS_EMISSAO_VAZIAS };
  }
}

export async function salvarPreferenciasEmissaoConta(
  pool: Pick<pg.Pool, 'query'>,
  contaId: string,
  atualizacao: AtualizacaoPreferenciasEmissao,
  falaMedico?: string
): Promise<PreferenciasEmissaoConta> {
  if (!contaId) throw new Error('Conta não informada para salvar preferências de emissão.');

  const atual = await consultarPreferenciasEmissaoConta(pool, contaId);
  const reconciliada = reconciliarPreferenciasComFalaDoMedico(falaMedico, atual, atualizacao);
  const proximo = mesclarPreferenciasEmissao(atual, reconciliada);
  const completas = preferenciasEmissaoCompletas(proximo);

  const { rows } = await pool.query(
    `insert into public.conta_preferencias_emissao (
       conta_id,
       emitir_apenas_com_comprovante,
       revisao_diaria_agenda,
       enviar_nota_para_paciente,
       pedir_aprovacao_antes_emitir,
       solicitar_cpf_direto_paciente,
       configuracao_concluida_em,
       atualizado_em
     ) values ($1, $2, $3, $4, $5, $6, case when $7 then now() else null end, now())
     on conflict (conta_id) do update set
       emitir_apenas_com_comprovante = excluded.emitir_apenas_com_comprovante,
       revisao_diaria_agenda = excluded.revisao_diaria_agenda,
       enviar_nota_para_paciente = excluded.enviar_nota_para_paciente,
       pedir_aprovacao_antes_emitir = excluded.pedir_aprovacao_antes_emitir,
       solicitar_cpf_direto_paciente = excluded.solicitar_cpf_direto_paciente,
       configuracao_concluida_em = coalesce(
         public.conta_preferencias_emissao.configuracao_concluida_em,
         excluded.configuracao_concluida_em
       ),
       atualizado_em = now()
     returning emitir_apenas_com_comprovante,
               revisao_diaria_agenda,
               enviar_nota_para_paciente,
               pedir_aprovacao_antes_emitir,
               solicitar_cpf_direto_paciente`,
    [
      contaId,
      proximo.emitirApenasComComprovante,
      proximo.revisaoDiariaAgenda,
      proximo.enviarNotaParaPaciente,
      proximo.pedirAprovacaoAntesDeEmitir,
      proximo.solicitarCpfDiretoPaciente,
      completas
    ]
  );

  // Mantém a coluna legada dos médicos sincronizada quando a preferência de CPF é definida.
  if (typeof proximo.solicitarCpfDiretoPaciente === 'boolean') {
    await pool.query(
      `update public.medicos
          set solicitar_cpf_direto_paciente = $1,
              atualizado_em = now()
        where conta_id = $2`,
      [proximo.solicitarCpfDiretoPaciente, contaId]
    ).catch(() => undefined);
  }

  return mapearLinha(rows[0] as LinhaPreferenciasDb | undefined);
}

export async function consultarUsaAgendaFisica(
  pool: Pick<pg.Pool, 'query'>,
  contaId: string
): Promise<boolean> {
  if (!contaId) return false;
  try {
    const { rows } = await pool.query(
      `select usa_agenda_fisica
         from public.conta_preferencias_emissao
        where conta_id = $1
        limit 1`,
      [contaId]
    );
    return Boolean(rows[0]?.usa_agenda_fisica);
  } catch {
    return false;
  }
}

export interface EstadoAgendaInicialConta {
  readonly informada: boolean;
  readonly usaAgendaFisica: boolean;
  readonly nomeAgenda: string | null;
}

export async function consultarAgendaInicialConta(
  pool: Pick<pg.Pool, 'query'>,
  contaId: string
): Promise<EstadoAgendaInicialConta> {
  if (!contaId) return { informada: false, usaAgendaFisica: false, nomeAgenda: null };
  try {
    const { rows } = await pool.query(
      `select usa_agenda_fisica, agenda_inicial_informada, nome_agenda_informada
         from public.conta_preferencias_emissao
        where conta_id = $1
        limit 1`,
      [contaId]
    );
    const linha = rows[0];
    if (!linha) return { informada: false, usaAgendaFisica: false, nomeAgenda: null };
    return {
      informada: Boolean(linha.agenda_inicial_informada || linha.usa_agenda_fisica),
      usaAgendaFisica: Boolean(linha.usa_agenda_fisica),
      nomeAgenda: linha.nome_agenda_informada ? String(linha.nome_agenda_informada) : null
    };
  } catch {
    return { informada: false, usaAgendaFisica: false, nomeAgenda: null };
  }
}

export async function registrarEscolhaAgendaInicialConta(
  pool: Pick<pg.Pool, 'query'>,
  entrada: { contaId: string; usaAgendaFisica: boolean; nomeAgenda?: string | null }
): Promise<EstadoAgendaInicialConta> {
  if (!entrada.contaId) throw new Error('Conta não informada para salvar agenda inicial.');
  const nome = entrada.nomeAgenda?.trim() || (entrada.usaAgendaFisica ? 'WhatsApp / Agenda física' : 'Agenda digital');
  await pool.query(
    `insert into public.conta_preferencias_emissao (
       conta_id, usa_agenda_fisica, agenda_inicial_informada, nome_agenda_informada, revisao_diaria_agenda, atualizado_em
     ) values ($1, $2, true, $3, case when $2 then false else null end, now())
     on conflict (conta_id) do update set
       usa_agenda_fisica = excluded.usa_agenda_fisica,
       agenda_inicial_informada = true,
       nome_agenda_informada = coalesce(excluded.nome_agenda_informada, public.conta_preferencias_emissao.nome_agenda_informada),
       revisao_diaria_agenda = case
         when excluded.usa_agenda_fisica then false
         else public.conta_preferencias_emissao.revisao_diaria_agenda
       end,
       atualizado_em = now()`,
    [entrada.contaId, entrada.usaAgendaFisica, nome]
  );
  return { informada: true, usaAgendaFisica: entrada.usaAgendaFisica, nomeAgenda: nome };
}

export async function registrarAgendaFisicaConta(
  pool: Pick<pg.Pool, 'query'>,
  contaId: string,
  usaAgendaFisica = true
): Promise<boolean> {
  if (!contaId) throw new Error('Conta não informada para registrar agenda física.');
  await registrarEscolhaAgendaInicialConta(pool, {
    contaId,
    usaAgendaFisica,
    nomeAgenda: usaAgendaFisica ? 'WhatsApp / Agenda física' : null
  });
  return usaAgendaFisica;
}
