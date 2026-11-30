-- Proposta de migração para índice incremental de XMLs emitidos (ADN + Noto)
-- e fila durável de investigações de contexto (sem curto-circuito no WhatsApp).

begin;

create table if not exists public.noto_adn_cursor_conta (
  conta_id uuid not null references public.contas(id) on delete cascade,
  medico_id uuid not null references public.medicos(id) on delete cascade,
  ultimo_nsu bigint not null default 0,
  max_nsu bigint,
  sincronizado_em timestamptz not null default now(),
  primary key (conta_id, medico_id)
);

create table if not exists public.noto_xml_tomadores_indice (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null references public.contas(id) on delete cascade,
  medico_id uuid references public.medicos(id) on delete set null,
  nsu bigint,
  chave_acesso text not null,
  numero_nota text,
  data_emissao date,
  valor_centavos integer,
  tomador_nome text,
  tomador_nome_norm text,
  tomador_telefone text,
  tomador_email text,
  tomador_cep text,
  cpf_cnpj_hash text,
  cpf_cnpj_encriptado bytea,
  origem text not null default 'adn' check (origem in ('adn', 'noto_emissao', 'whatsapp_xml')),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (conta_id, chave_acesso)
);

create index if not exists idx_noto_xml_tomadores_conta_nome
  on public.noto_xml_tomadores_indice (conta_id, tomador_nome_norm)
  where tomador_nome_norm is not null;

create index if not exists idx_noto_xml_tomadores_conta_tel
  on public.noto_xml_tomadores_indice (conta_id, tomador_telefone)
  where tomador_telefone is not null;

create table if not exists public.noto_trabalhos_investigacao (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null references public.contas(id) on delete cascade,
  gatilho text not null check (gatilho in ('pedido_usuario', 'webhook_midia', 'rotina_agendada', 'retentativa')),
  escopo jsonb not null default '{}'::jsonb,
  estado text not null default 'pendente' check (estado in ('pendente', 'em_execucao', 'aguardando_retentativa', 'concluido', 'falhou')),
  tentativas integer not null default 0,
  proxima_execucao_em timestamptz not null default now(),
  resultado jsonb,
  erro_motivo text,
  notificado_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create index if not exists idx_noto_trabalhos_investigacao_fila
  on public.noto_trabalhos_investigacao (estado, proxima_execucao_em asc)
  where estado in ('pendente', 'aguardando_retentativa');

alter table public.noto_adn_cursor_conta enable row level security;
alter table public.noto_xml_tomadores_indice enable row level security;
alter table public.noto_trabalhos_investigacao enable row level security;

revoke all on table public.noto_adn_cursor_conta from public;
revoke all on table public.noto_xml_tomadores_indice from public;
revoke all on table public.noto_trabalhos_investigacao from public;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table public.noto_adn_cursor_conta from anon';
    execute 'revoke all on table public.noto_xml_tomadores_indice from anon';
    execute 'revoke all on table public.noto_trabalhos_investigacao from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on table public.noto_adn_cursor_conta from authenticated';
    execute 'revoke all on table public.noto_xml_tomadores_indice from authenticated';
    execute 'revoke all on table public.noto_trabalhos_investigacao from authenticated';
  end if;
end $$;

commit;
