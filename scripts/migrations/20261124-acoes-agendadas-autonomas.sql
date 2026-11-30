-- Fila/cron durável de ações autônomas e verificações periódicas planejadas
-- pelo próprio Noto (Orquestrador ou subagentes via `proximaAcaoAutomatica`),
-- evitando que pendências fiquem paradas esperando cobrança manual do médico.

begin;

create table if not exists public.noto_acoes_agendadas (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null references public.contas(id) on delete cascade,
  telefone_contratante text,
  origem text not null default 'orquestrador',
  tipo text not null check (tipo in ('agendar_retorno_unico', 'verificar_periodicamente', 'retomar_apos_evento')),
  motivo text not null,
  objetivo text not null,
  alvo text,
  chave_dedup text not null,
  oportunidades jsonb not null default '[]'::jsonb,
  estado text not null default 'agendada' check (estado in ('agendada', 'em_execucao', 'concluida', 'cancelada', 'falhou')),
  executar_em timestamptz not null,
  repetir_a_cada_min integer,
  execucoes integer not null default 0,
  max_execucoes integer not null default 6,
  requer_contato boolean not null default false,
  condicao_parada text,
  ultimo_erro text,
  ultima_execucao_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create index if not exists idx_noto_acoes_agendadas_vencimento
  on public.noto_acoes_agendadas (estado, executar_em asc)
  where estado in ('agendada', 'em_execucao');

create index if not exists idx_noto_acoes_agendadas_conta_dedup
  on public.noto_acoes_agendadas (conta_id, chave_dedup)
  where estado in ('agendada', 'em_execucao');

alter table public.noto_acoes_agendadas enable row level security;
revoke all on table public.noto_acoes_agendadas from public;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table public.noto_acoes_agendadas from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on table public.noto_acoes_agendadas from authenticated';
  end if;
end $$;

commit;
