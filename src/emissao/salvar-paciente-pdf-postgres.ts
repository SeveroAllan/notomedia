/**
 * Adaptador PostgreSQL que persiste em `public.pacientes` os dados extraídos
 * do último PDF de NFS-e de cada conversa do WhatsApp, sempre com CPF
 * criptografado via `pgp_sym_encrypt` + hash HMAC (`cpf_cnpj_hash`).
 */

import type pg from 'pg';
import { gerarHashCpf } from '../paciente/hash-cpf.js';
import type { PacienteExtraidoDePdf } from './importar-pacientes-pdfs-whatsapp.js';

export async function salvarPacienteExtraidoDePdfPostgres(
  pool: Pick<pg.Pool, 'query'>,
  segredos: { chaveCriptografia: string; pepper: string },
  paciente: PacienteExtraidoDePdf
): Promise<'criado' | 'atualizado'> {
  const cpfLimpo = paciente.cpf.replace(/\D/g, '');
  const telefoneLimpo = paciente.telefone.replace(/\D/g, '');
  const cpfHash = gerarHashCpf(cpfLimpo, segredos.pepper);

  const existente = await pool.query(
    `select id from public.pacientes
      where medico_id = $1 and (telefone = $2 or cpf_cnpj_hash = $3)
      order by atualizado_em desc
      limit 1`,
    [paciente.medicoId, telefoneLimpo, cpfHash]
  );

  if (existente.rows[0]?.id) {
    await pool.query(
      `update public.pacientes
          set nome = coalesce(nullif(nome, ''), $2),
              nome_validado = true,
              cpf_cnpj_hash = coalesce(cpf_cnpj_hash, $3),
              cpf_cnpj_encriptado = coalesce(cpf_cnpj_encriptado, pgp_sym_encrypt($4, $5)),
              email = coalesce(email, $6),
              cep = coalesce(cep, $7),
              valor_padrao_centavos = coalesce($8, valor_padrao_centavos),
              ultima_emissao_pdf_em = greatest(coalesce(ultima_emissao_pdf_em, $9::date), $9::date),
              atualizado_em = now()
        where id = $1`,
      [
        existente.rows[0].id,
        paciente.nome,
        cpfHash,
        cpfLimpo,
        segredos.chaveCriptografia,
        paciente.email,
        paciente.cep,
        paciente.valorPadraoCentavos,
        paciente.ultimaEmissaoPdfEm
      ]
    );
    return 'atualizado';
  }

  await pool.query(
    `insert into public.pacientes (
       medico_id, telefone, nome, email, cpf_cnpj_hash, cpf_cnpj_encriptado,
       origem_cadastro, nome_validado, cep, valor_padrao_centavos, ultima_emissao_pdf_em
     ) values ($1, $2, $3, $4, $5, pgp_sym_encrypt($6, $7), 'pdf_whatsapp', true, $8, $9, $10::date)
     on conflict (medico_id, telefone) do update set
       nome = coalesce(nullif(public.pacientes.nome, ''), excluded.nome),
       nome_validado = true,
       cpf_cnpj_hash = coalesce(public.pacientes.cpf_cnpj_hash, excluded.cpf_cnpj_hash),
       cpf_cnpj_encriptado = coalesce(public.pacientes.cpf_cnpj_encriptado, excluded.cpf_cnpj_encriptado),
       email = coalesce(public.pacientes.email, excluded.email),
       cep = coalesce(public.pacientes.cep, excluded.cep),
       valor_padrao_centavos = coalesce(excluded.valor_padrao_centavos, public.pacientes.valor_padrao_centavos),
       ultima_emissao_pdf_em = greatest(
         coalesce(public.pacientes.ultima_emissao_pdf_em, excluded.ultima_emissao_pdf_em),
         excluded.ultima_emissao_pdf_em
       ),
       atualizado_em = now()`,
    [
      paciente.medicoId,
      telefoneLimpo,
      paciente.nome,
      paciente.email,
      cpfHash,
      cpfLimpo,
      segredos.chaveCriptografia,
      paciente.cep,
      paciente.valorPadraoCentavos,
      paciente.ultimaEmissaoPdfEm
    ]
  );
  return 'criado';
}
