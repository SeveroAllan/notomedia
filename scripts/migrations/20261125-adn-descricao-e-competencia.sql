-- Expõe descrição do serviço, informações adicionais e data de competência
-- extraídas dos XMLs de NFS-e no índice incremental do ADN para permitir
-- validação confiável do vínculo entre nota emitida e consulta/pagamento.
alter table public.noto_xml_tomadores_indice
  add column if not exists data_competencia date,
  add column if not exists descricao_servico text,
  add column if not exists informacoes_adicionais text;
