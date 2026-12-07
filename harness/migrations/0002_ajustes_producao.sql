-- Ajustes de produção multi-tenant:
-- 1. Índice para divisão justa (fair scheduling) na fila de jobs por assinante.
-- 2. Controle de saúde da instância WhatsApp (auto-retenção da válvula).
-- 3. Índices de retenção de 90 dias para limpeza em lote sem degradar consultas.

CREATE INDEX IF NOT EXISTS idx_jobs_rodando_por_assinante
    ON jobs(assinante_id) WHERE status = 'rodando';

ALTER TABLE instancias_whatsapp
    ADD COLUMN IF NOT EXISTS falhas_consecutivas integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS ultimo_erro_em timestamptz;

CREATE INDEX IF NOT EXISTS idx_lotes_retencao
    ON lotes(criado_em) WHERE status = 'fechado';
CREATE INDEX IF NOT EXISTS idx_auditoria_retencao
    ON auditoria(criado_em);
CREATE INDEX IF NOT EXISTS idx_metricas_retencao
    ON eventos_metricas(criado_em);
