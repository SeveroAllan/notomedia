-- Diferencia o canal WhatsApp da clínica entre Evolution API (com agenda digital)
-- e sessão persistente no WhatsApp Web virtual (sem agenda digital / direto no WhatsApp),
-- exigindo a escolha de agenda antes do pareamento inicial.

begin;

alter table public.whatsapp_instancias
  add column if not exists canal_tipo text not null default 'evolution';

do $$ begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'whatsapp_instancias_canal_tipo_check'
  ) then
    alter table public.whatsapp_instancias
      add constraint whatsapp_instancias_canal_tipo_check
      check (canal_tipo in ('evolution', 'whatsapp_web'));
  end if;
end $$;

alter table public.conta_preferencias_emissao
  add column if not exists agenda_inicial_informada boolean not null default false,
  add column if not exists nome_agenda_informada text;

-- Preserva contas antigas já pareadas ou já marcadas com agenda física.
update public.conta_preferencias_emissao p
   set agenda_inicial_informada = true
 where p.agenda_inicial_informada = false
   and (
     p.usa_agenda_fisica = true
     or exists (
       select 1
         from public.whatsapp_instancias w
        where w.conta_id = p.conta_id
          and w.oficial = false
          and w.status = 'conectado'
     )
   );

commit;
