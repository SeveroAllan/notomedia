import type pg from 'pg';
import {
  resolverDestinoAutorizado,
  type ModoAutorizacaoTelefone
} from './regras/autorizar-telefone-webhook.js';

export interface BoasVindasPareamentoDeps {
  pool: Pick<pg.Pool, 'query'>;
  ativo: boolean;
  nomeInstancia: string;
  allowlist: readonly string[];
  modoAutorizacao?: ModoAutorizacaoTelefone;
  enviar: (telefone: string, texto: string) => Promise<boolean>;
}

function primeiroNomeConfiavel(nome: string | null): string | null {
  const valor = nome?.trim() ?? '';
  // Login OTP gera placeholders "Médico 1234"; nunca tratar como nome verificado.
  if (!valor || /^m[eé]dic[oa](?:\s|$)/i.test(valor) || /^dr\.?\s*\(?a\)?\.?$/i.test(valor)) return null;
  const primeiro = valor.split(/\s+/)[0] ?? '';
  return /^[\p{L}][\p{L}'-]{1,39}$/u.test(primeiro) ? primeiro : null;
}

/** Texto exclusivo do primeiro pareamento. Não infere últimas notas, agenda nem autorização fiscal. */
export function mensagemBoasVindasPareamento(
  nome: string | null,
  agenda?: { informada?: boolean; usaAgendaFisica?: boolean; nomeAgenda?: string | null }
): string {
  const primeiro = primeiroNomeConfiavel(nome);
  const saudacao = primeiro ? `Olá, ${primeiro}! Sou o Noto.` : 'Olá! Sou o Noto.';
  if (agenda?.informada && agenda.usaAgendaFisica) {
    return [
      saudacao,
      'Seu WhatsApp Web está conectado ao Noto.',
      'Como o consultório atende direto pelo WhatsApp, já consigo ler o histórico completo para organizar suas notas.',
      'A emissão ainda depende do cadastro e das confirmações necessárias.',
      'Qual é o nome completo do médico para eu preparar o cadastro?'
    ].join('\n');
  }
  if (agenda?.informada && !agenda.usaAgendaFisica) {
    return [
      saudacao,
      'Seu WhatsApp está conectado ao Noto.',
      `Como você usa ${agenda.nomeAgenda || 'agenda digital'}, o próximo passo é conectar sua agenda ou cadastrar o profissional.`,
      'Quer conectar sua agenda agora?'
    ].join('\n');
  }
  return [
    saudacao,
    'Vou te ajudar a organizar as notas do consultório.',
    'Seu WhatsApp está conectado ao Noto.',
    'A emissão ainda depende das informações e autorizações necessárias.',
    'Qual agenda você usa: TribeMD, Amplimed ou outra?'
  ].join('\n');
}

/**
 * Só é chamada depois de conexão OPEN confirmada pela Evolution.
 * A reserva no Postgres garante NO MÁXIMO uma tentativa por conta, em qualquer
 * réplica. Falhas/timeouts de transporte ficam "incerta" sem reenvio automático;
 * sem idempotency key no provedor não há como prometer entrega exatamente uma vez.
 */
export async function enviarBoasVindasAposPareamento(deps: BoasVindasPareamentoDeps): Promise<boolean> {
  const modo = deps.modoAutorizacao ?? 'piloto_unico';
  if (!deps.ativo || !deps.nomeInstancia) return false;
  if (modo === 'piloto_unico' && deps.allowlist.length !== 1) return false;
  if (modo === 'allowlist' && deps.allowlist.length === 0) return false;
  try {
    const identificacao = await deps.pool.query(
      `select w.conta_id, u.nome, u.telefone,
              coalesce(p.agenda_inicial_informada, false) as agenda_inicial_informada,
              coalesce(p.usa_agenda_fisica, false) as usa_agenda_fisica,
              p.nome_agenda_informada
         from whatsapp_instancias w
         join medicos m on m.id = w.medico_id and m.conta_id = w.conta_id
         join usuarios u on u.id = m.usuario_id and u.conta_id = w.conta_id
         left join public.conta_preferencias_emissao p on p.conta_id = w.conta_id
        where w.nome_instancia = $1 and w.status = 'conectado'
          and w.conectado_em is not null and w.oficial = false
          and u.ativo = true and u.auth_user_id is not null
        limit 2`,
      [deps.nomeInstancia]
    );
    // Nunca escolher identidade arbitrária se a relação ficar ambígua.
    if (identificacao.rows.length !== 1) return false;
    const registro = identificacao.rows[0] as {
      conta_id?: string;
      nome?: string | null;
      telefone?: string | null;
      agenda_inicial_informada?: boolean;
      usa_agenda_fisica?: boolean;
      nome_agenda_informada?: string | null;
    };
    if (!registro.conta_id || !registro.telefone) return false;
    const destino = resolverDestinoAutorizado({
      telefone: registro.telefone,
      allowlist: deps.allowlist,
      modo
    });
    if (!destino) return false;

    // Um INSERT é o limite de concorrência: conflito não gera segunda mensagem.
    const reservado = await deps.pool.query(
      `insert into noto_boas_vindas_pareamento (conta_id, nome_instancia, estado)
       select w.conta_id, w.nome_instancia, 'reservada'
         from whatsapp_instancias w
        where w.nome_instancia = $1 and w.conta_id = $2
          and w.status = 'conectado' and w.conectado_em is not null
       on conflict (conta_id) do nothing returning conta_id`,
      [deps.nomeInstancia, registro.conta_id]
    );
    if (reservado.rows.length !== 1) return false;

    // Após reservar, nunca repetir envio automaticamente, mesmo se der timeout.
    let enviado = false;
    try {
      const agenda = registro.agenda_inicial_informada === undefined
        ? undefined
        : {
            informada: Boolean(registro.agenda_inicial_informada),
            usaAgendaFisica: Boolean(registro.usa_agenda_fisica),
            nomeAgenda: registro.nome_agenda_informada ?? null
          };
      enviado = await deps.enviar(destino, mensagemBoasVindasPareamento(registro.nome ?? null, agenda));
    } catch {
      enviado = false;
    }
    await deps.pool.query(
      `update noto_boas_vindas_pareamento
          set estado = $2, enviado_em = case when $2 = 'enviada' then now() else null end
        where conta_id = $1 and estado = 'reservada'`,
      [registro.conta_id, enviado ? 'enviada' : 'incerta']
    );
    return enviado;
  } catch {
    // Sem telefone, texto, nome, SQL, credenciais ou error.message nos logs.
    console.warn('[boas-vindas] indisponivel_ou_indeterminado');
    return false;
  }
}
