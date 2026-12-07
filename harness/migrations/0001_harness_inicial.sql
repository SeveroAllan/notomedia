-- Schema inicial do Harness Noto (Postgres / Supabase)
-- 18 tabelas mínimas + travas_recursos + outbox_mensagens, com RLS por assinante_id,
-- idempotência, índices para FOR UPDATE SKIP LOCKED e NOTIFY entre planos.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. assinantes
CREATE TABLE IF NOT EXISTS assinantes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    nome text NOT NULL,
    valvula text NOT NULL DEFAULT 'aberta' CHECK (valvula IN ('aberta', 'retida', 'fechada')),
    n_emissoes_confirmadas integer NOT NULL DEFAULT 0,
    kill_switch_ativo boolean NOT NULL DEFAULT false,
    acoes_bloqueadas text[] NOT NULL DEFAULT '{}',
    perfil_tom text NOT NULL DEFAULT 'atencioso, simpático, humor seco, direto e prestativo',
    retencao_dias integer NOT NULL DEFAULT 90,
    criado_em timestamptz NOT NULL DEFAULT now(),
    atualizado_em timestamptz NOT NULL DEFAULT now()
);

-- 2. instancias_whatsapp
CREATE TABLE IF NOT EXISTS instancias_whatsapp (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    instancia_nome text NOT NULL UNIQUE,
    numero_assinante text NOT NULL,
    numeros_secretaria text[] NOT NULL DEFAULT '{}',
    status_saude text NOT NULL DEFAULT 'desconhecido',
    atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_instancias_whatsapp_assinante ON instancias_whatsapp(assinante_id);

-- 3. lotes (buffer de mensagens no banco)
CREATE TABLE IF NOT EXISTS lotes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'fechado')),
    aberto_em timestamptz NOT NULL DEFAULT now(),
    fecha_em timestamptz NOT NULL,
    versao bigint NOT NULL DEFAULT 1,
    criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_lotes_aberto_por_assinante
    ON lotes(assinante_id) WHERE status = 'aberto';
CREATE INDEX IF NOT EXISTS idx_lotes_fechamento
    ON lotes(status, fecha_em) WHERE status = 'aberto';

-- 4. mensagens (idempotência: instância + id externo + tipo)
CREATE TABLE IF NOT EXISTS mensagens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    instancia_id uuid NOT NULL REFERENCES instancias_whatsapp(id) ON DELETE CASCADE,
    lote_id uuid REFERENCES lotes(id) ON DELETE SET NULL,
    msg_externa_id text NOT NULL,
    tipo text NOT NULL,
    papel_remetente text NOT NULL CHECK (papel_remetente IN ('assinante', 'secretaria', 'paciente', 'desconhecido')),
    remote_jid text NOT NULL,
    conteudo_texto text,
    midia_ref jsonb,
    retida_por_valvula boolean NOT NULL DEFAULT false,
    segredo_removido boolean NOT NULL DEFAULT false,
    recebida_em timestamptz NOT NULL DEFAULT now(),
    UNIQUE (instancia_id, msg_externa_id, tipo)
);
CREATE INDEX IF NOT EXISTS idx_mensagens_lote ON mensagens(lote_id) WHERE lote_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_mensagens_assinante_data ON mensagens(assinante_id, recebida_em DESC);

-- 5. compreensoes
CREATE TABLE IF NOT EXISTS compreensoes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    lote_id uuid NOT NULL REFERENCES lotes(id) ON DELETE CASCADE,
    atos jsonb NOT NULL,
    pedidos jsonb NOT NULL,
    duvidas jsonb NOT NULL DEFAULT '[]'::jsonb,
    risco text NOT NULL DEFAULT 'nenhum' CHECK (risco IN ('nenhum', 'segredo', 'injecao')),
    criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_compreensoes_lote ON compreensoes(lote_id);

-- 6. estado_conversa
CREATE TABLE IF NOT EXISTS estado_conversa (
    assinante_id uuid PRIMARY KEY REFERENCES assinantes(id) ON DELETE CASCADE,
    ultima_resposta_texto text,
    ultimo_lote_respondido_id uuid REFERENCES lotes(id) ON DELETE SET NULL,
    etapa_onboarding text NOT NULL DEFAULT 'cadastro',
    atualizado_em timestamptz NOT NULL DEFAULT now()
);

-- 7. planos
CREATE TABLE IF NOT EXISTS planos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    roteiro text NOT NULL,
    status text NOT NULL DEFAULT 'pendente'
        CHECK (status IN ('pendente', 'rodando', 'aguardando_usuario', 'validado', 'falhou', 'cancelado')),
    passos jsonb NOT NULL DEFAULT '[]'::jsonb,
    criado_em timestamptz NOT NULL DEFAULT now(),
    atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_planos_assinante_status ON planos(assinante_id, status);

-- 8. ordens (PONTE: conversa -> execução)
CREATE TABLE IF NOT EXISTS ordens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    lote_id uuid REFERENCES lotes(id) ON DELETE SET NULL,
    plano_id uuid REFERENCES planos(id) ON DELETE SET NULL,
    acao text NOT NULL,
    status text NOT NULL DEFAULT 'pendente'
        CHECK (status IN ('pendente', 'rodando', 'aguardando_usuario', 'validado', 'falhou', 'cancelado')),
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    versao bigint NOT NULL DEFAULT 1,
    criado_em timestamptz NOT NULL DEFAULT now(),
    atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ordens_assinante_status ON ordens(assinante_id, status);

-- 9. perguntas_pendentes
CREATE TABLE IF NOT EXISTS perguntas_pendentes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    ordem_id uuid REFERENCES ordens(id) ON DELETE SET NULL,
    tipo_sim_nao boolean NOT NULL DEFAULT true,
    resumo text NOT NULL,
    status text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'respondida', 'expirada', 'cancelada')),
    expira_em timestamptz NOT NULL,
    criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_perguntas_abertas ON perguntas_pendentes(assinante_id, expira_em)
    WHERE status = 'aberta';

-- 10. resultados (PONTE: execução -> conversa)
CREATE TABLE IF NOT EXISTS resultados (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    ordem_id uuid REFERENCES ordens(id) ON DELETE SET NULL,
    tipo text NOT NULL CHECK (tipo IN ('achado', 'pergunta', 'concluido', 'falhou', 'precisa_aval')),
    urgencia text NOT NULL DEFAULT 'normal' CHECK (urgencia IN ('baixa', 'normal', 'alta')),
    validade timestamptz NOT NULL,
    validado boolean NOT NULL DEFAULT false,
    fatos jsonb NOT NULL DEFAULT '{}'::jsonb,
    contado_em timestamptz,
    criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_resultados_nao_contados
    ON resultados(assinante_id, urgencia, validade) WHERE contado_em IS NULL;

-- 11. pacientes
CREATE TABLE IF NOT EXISTS pacientes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    nome text NOT NULL,
    documento_hash text NOT NULL,
    telefone text,
    ficha jsonb NOT NULL DEFAULT '{}'::jsonb,
    atualizado_em timestamptz NOT NULL DEFAULT now(),
    UNIQUE (assinante_id, documento_hash)
);

-- 12. notas (fonte da verdade fiscal)
CREATE TABLE IF NOT EXISTS notas (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    paciente_id uuid REFERENCES pacientes(id) ON DELETE SET NULL,
    chave_idempotencia text NOT NULL UNIQUE,
    status text NOT NULL
        CHECK (status IN ('detectado', 'proposto', 'aprovado', 'emitindo', 'emitida', 'enviada', 'cancelada')),
    valor_centavos integer NOT NULL CHECK (valor_centavos > 0),
    competencia date NOT NULL,
    chave_acesso text,
    criado_em timestamptz NOT NULL DEFAULT now(),
    atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notas_assinante_status ON notas(assinante_id, status);

-- 13. skills
CREATE TABLE IF NOT EXISTS skills (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid REFERENCES assinantes(id) ON DELETE CASCADE,
    nome text NOT NULL,
    versao text NOT NULL,
    condicao_ativacao text NOT NULL,
    cartao jsonb NOT NULL,
    modo_sombra boolean NOT NULL DEFAULT false,
    taxa_acerto numeric(5,4),
    atualizado_em timestamptz NOT NULL DEFAULT now()
);

-- 14. regras_permanentes
CREATE TABLE IF NOT EXISTS regras_permanentes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    escopo text NOT NULL,
    criterio jsonb NOT NULL,
    acao_autorizada text NOT NULL,
    ativa boolean NOT NULL DEFAULT true,
    criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_regras_perm_assinante ON regras_permanentes(assinante_id) WHERE ativa = true;

-- 15. aprovacoes
CREATE TABLE IF NOT EXISTS aprovacoes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    ordem_id uuid REFERENCES ordens(id) ON DELETE SET NULL,
    pergunta_id uuid REFERENCES perguntas_pendentes(id) ON DELETE SET NULL,
    decisao text NOT NULL CHECK (decisao IN ('aprovado', 'recusado', 'lote_permanente')),
    aprovador_papel text NOT NULL,
    criado_em timestamptz NOT NULL DEFAULT now()
);

-- 16. jobs (fila durável com SKIP LOCKED e faixas)
CREATE TABLE IF NOT EXISTS jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    faixa text NOT NULL CHECK (faixa IN ('conversa', 'execucao', 'agendada')),
    tipo text NOT NULL,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'rodando', 'concluido', 'falhou', 'cancelado')),
    run_at timestamptz NOT NULL DEFAULT now(),
    tentativas integer NOT NULL DEFAULT 0,
    ultimo_erro text,
    criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_jobs_fila ON jobs(faixa, status, run_at) WHERE status = 'pendente';

-- 17. auditoria (somente acréscimo, dados mascarados)
CREATE TABLE IF NOT EXISTS auditoria (
    id bigserial PRIMARY KEY,
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    ator text NOT NULL,
    ferramenta text NOT NULL,
    entrada_mascarada jsonb NOT NULL DEFAULT '{}'::jsonb,
    resultado_resumo jsonb NOT NULL DEFAULT '{}'::jsonb,
    aprovado_por text,
    criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_auditoria_assinante ON auditoria(assinante_id, criado_em DESC);

-- 18. eventos_metricas (p50/p95 por etapa)
CREATE TABLE IF NOT EXISTS eventos_metricas (
    id bigserial PRIMARY KEY,
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    etapa text NOT NULL,
    duracao_ms integer NOT NULL CHECK (duracao_ms >= 0),
    metadados jsonb NOT NULL DEFAULT '{}'::jsonb,
    criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_metricas_etapa_data ON eventos_metricas(etapa, criado_em DESC);

-- Auxiliar 1: travas_recursos (lease + heartbeat por nota, paciente ou sessão)
CREATE TABLE IF NOT EXISTS travas_recursos (
    recurso_chave text PRIMARY KEY,
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    dono_worker text NOT NULL,
    lease_ate timestamptz NOT NULL,
    atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_travas_lease ON travas_recursos(lease_ate);

-- Auxiliar 2: outbox_mensagens (envio proativo com dedup, janela e agrupamento)
CREATE TABLE IF NOT EXISTS outbox_mensagens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    assinante_id uuid NOT NULL REFERENCES assinantes(id) ON DELETE CASCADE,
    dedup_key text NOT NULL UNIQUE,
    conteudo text NOT NULL,
    enviar_apos timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'enviado', 'descartado')),
    criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_outbox_pendente ON outbox_mensagens(status, enviar_apos) WHERE status = 'pendente';

-- RLS por assinante_id nas tabelas operacionais
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'instancias_whatsapp', 'lotes', 'mensagens', 'compreensoes',
        'estado_conversa', 'planos', 'ordens', 'perguntas_pendentes',
        'resultados', 'pacientes', 'notas', 'regras_permanentes',
        'aprovacoes', 'jobs', 'auditoria', 'eventos_metricas',
        'travas_recursos', 'outbox_mensagens'
    ]
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS rls_assinante ON %I', t);
        EXECUTE format(
            'CREATE POLICY rls_assinante ON %I USING (assinante_id = (SELECT nullif(current_setting(''app.assinante_id'', true), '''')::uuid))',
            t
        );
    END LOOP;
END $$;

-- LISTEN/NOTIFY para acordar faixas sem polling agressivo
CREATE OR REPLACE FUNCTION notificar_mudanca_ponte() RETURNS trigger AS $$
BEGIN
    PERFORM pg_notify(TG_ARGV[0], NEW.assinante_id::text || ':' || NEW.id::text);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_notify_ordens ON ordens;
CREATE TRIGGER trg_notify_ordens
    AFTER INSERT OR UPDATE OF status, versao ON ordens
    FOR EACH ROW EXECUTE FUNCTION notificar_mudanca_ponte('canal_execucao');

DROP TRIGGER IF EXISTS trg_notify_resultados ON resultados;
CREATE TRIGGER trg_notify_resultados
    AFTER INSERT ON resultados
    FOR EACH ROW EXECUTE FUNCTION notificar_mudanca_ponte('canal_conversa');
