-- Permite que vários assinantes compartilhem a mesma instância do Assistente Noto na Evolution API.
ALTER TABLE instancias_whatsapp
    DROP CONSTRAINT IF EXISTS instancias_whatsapp_instancia_nome_key;
