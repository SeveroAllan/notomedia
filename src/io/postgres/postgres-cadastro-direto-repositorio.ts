/**
 * Adaptador Postgres para o caso de uso de cadastro direto pelo WhatsApp.
 * Consulta o estado da conta/instância WhatsApp por variantes brasileiras do
 * telefone e garante o registro base em `medicos` quando necessário para criar
 * a instância de pareamento na Evolution API.
 */

import type pg from 'pg';
import {
  consultarAgendaInicialConta,
  registrarEscolhaAgendaInicialConta
} from '../../conta/preferencias-emissao-repositorio.js';
import { gerarVariantesTelefoneBrasileiro } from '../../whatsapp/variantes-telefone-brasileiro.js';
import type {
  EstadoContaCadastroDireto,
  RepositorioCadastroDiretoWhatsapp
} from '../../onboarding/fluxos/cadastro-direto-whatsapp.js';

export class PostgresCadastroDiretoRepositorio implements RepositorioCadastroDiretoWhatsapp {
  constructor(private readonly pool: Pick<pg.Pool, 'query'>) {}

  async buscarEstadoContaPorTelefone(telefone: string): Promise<EstadoContaCadastroDireto | null> {
    const variantes = gerarVariantesTelefoneBrasileiro(telefone);
    if (!variantes.length) return null;

    const { rows } = await this.pool.query(
      `select u.id as usuario_id,
              u.conta_id,
              (select m.id
                 from public.medicos m
                where m.conta_id = u.conta_id
                order by (m.usuario_id = u.id) desc, m.criado_em asc, m.id asc
                limit 1) as medico_id,
              exists(
                select 1
                  from public.whatsapp_instancias w
                 where (w.conta_id = u.conta_id
                        or w.medico_id in (select m2.id from public.medicos m2 where m2.conta_id = u.conta_id))
                   and w.oficial = false
                   and w.status = 'conectado'
                   and w.conectado_em is not null
              ) as whatsapp_conectado
         from public.usuarios u
        where u.ativo = true
          and u.auth_user_id is not null
          and u.conta_id is not null
          and regexp_replace(coalesce(u.telefone, ''), '[^0-9]', '', 'g') = any($1::text[])
        order by u.atualizado_em desc
        limit 2`,
      [variantes]
    );

    if (rows.length !== 1) return null;
    const linha = rows[0] as {
      usuario_id?: string;
      conta_id?: string;
      medico_id?: string | null;
      whatsapp_conectado?: boolean;
    };
    if (!linha.usuario_id || !linha.conta_id) return null;

    const agenda = await consultarAgendaInicialConta(this.pool, linha.conta_id);

    return {
      usuarioId: linha.usuario_id,
      contaId: linha.conta_id,
      medicoId: linha.medico_id ?? null,
      whatsappConectado: Boolean(linha.whatsapp_conectado),
      agendaInicialInformada: agenda.informada,
      usaAgendaFisica: agenda.usaAgendaFisica,
      nomeAgendaInformada: agenda.nomeAgenda
    };
  }

  async salvarEscolhaAgendaInicial(entrada: {
    contaId: string;
    usaAgendaFisica: boolean;
    nomeAgenda?: string | null;
  }): Promise<void> {
    await registrarEscolhaAgendaInicialConta(this.pool, entrada);
  }

  async garantirMedicoPrincipal(
    contaId: string,
    usuarioId: string,
    telefone: string
  ): Promise<string> {
    const existente = await this.pool.query(
      `select id from public.medicos where conta_id = $1 order by criado_em asc, id asc limit 1`,
      [contaId]
    );
    if (existente.rows[0]?.id) return String(existente.rows[0].id);

    const nomePadrao = `Médico ${telefone.replace(/\D/g, '').slice(-4) || 'Noto'}`;
    const criado = await this.pool.query(
      `insert into public.medicos (usuario_id, conta_id, nome_completo)
       values ($1, $2, $3)
       returning id`,
      [usuarioId, contaId, nomePadrao]
    );
    return String(criado.rows[0].id);
  }
}
