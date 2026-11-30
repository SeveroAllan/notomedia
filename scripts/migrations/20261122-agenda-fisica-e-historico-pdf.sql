-- Suporte ao modo Agenda Física (consultório sem agenda digital) e cache de
-- valor padrão / data da última NFS-e extraída de PDFs do histórico do WhatsApp.

ALTER TABLE public.conta_preferencias_emissao
  ADD COLUMN IF NOT EXISTS usa_agenda_fisica boolean NOT NULL DEFAULT false;

ALTER TABLE public.pacientes
  ADD COLUMN IF NOT EXISTS valor_padrao_centavos integer;

ALTER TABLE public.pacientes
  ADD COLUMN IF NOT EXISTS ultima_emissao_pdf_em date;
