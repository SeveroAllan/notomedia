/**
 * Repositório incremental em Postgres que indexa dados de tomadores (CPF
 * criptografado, nome, e-mail, CEP, telefone, chave de acesso e data) dos XMLs
 * já emitidos pelo contratante (via ADN mTLS por NSU ou emissões próprias do
 * Noto). Custo zero de LLM e prova documental verificável antes de perguntar.
 */

import type pg from 'pg';
import { gerarHashCpf } from '../paciente/hash-cpf.js';
import { validarCpf } from '../paciente/validar-cpf.js';
import { normalizarNomeParaBusca } from '../emissao/cruzar-comprovante-agenda.js';
import { mascararCpfSeguro, correspondeNomeContato } from '../whatsapp/regras/extrair-dados-pessoais-conversa.js';
import { extrairTomadorXmlNfse } from '../whatsapp/regras/extrair-tomador-xml-nfse.js';
import { gerarVariantesTelefoneBrasileiro } from '../whatsapp/variantes-telefone-brasileiro.js';

export interface TomadorXmlIndexado {
  readonly encontrado: boolean;
  readonly cpf?: string | null;
  readonly cpfMascarado: string | null;
  readonly nomeCompleto: string | null;
  readonly email: string | null;
  readonly cep: string | null;
  readonly telefone: string | null;
  readonly numeroNota: string | null;
  readonly chaveAcesso: string | null;
  readonly dataEmissaoIso: string | null;
  readonly dataCompetenciaIso?: string | null;
  readonly valorCentavos?: number | null;
  readonly descricaoServico?: string | null;
  readonly informacoesAdicionais?: string | null;
  readonly origem: 'adn' | 'noto_emissao' | 'whatsapp_xml';
}

export interface NotaXmlDeltaEntrada {
  readonly nsu?: number | null;
  readonly chaveAcesso?: string | null;
  readonly xml: string;
  readonly origem?: 'adn' | 'noto_emissao' | 'whatsapp_xml';
}

export async function indexarXmlNfseTomador(
  pool: Pick<pg.Pool, 'query'>,
  segredos: { chaveCriptografia: string; pepper: string },
  entrada: { contaId: string; medicoId: string | null; nota: NotaXmlDeltaEntrada }
): Promise<boolean> {
  const extraido = extrairTomadorXmlNfse(entrada.nota.xml);
  if (!extraido.ehNfse || !extraido.tomadorCpf || !validarCpf(extraido.tomadorCpf)) return false;
  const chaveAcesso = entrada.nota.chaveAcesso?.trim() || extraido.chaveAcesso || `nsu:${entrada.nota.nsu ?? Date.now()}`;
  const cpfHash = gerarHashCpf(extraido.tomadorCpf, segredos.pepper);
  const nomeNorm = extraido.tomadorNome ? normalizarNomeParaBusca(extraido.tomadorNome) : null;
  const telLimpo = extraido.tomadorTelefone ? extraido.tomadorTelefone.replace(/\D/g, '') : null;

  await pool.query(
    `insert into public.noto_xml_tomadores_indice (
       conta_id, medico_id, nsu, chave_acesso, numero_nota, data_emissao, data_competencia, valor_centavos,
       descricao_servico, informacoes_adicionais,
       tomador_nome, tomador_nome_norm, tomador_telefone, tomador_email, tomador_cep,
       cpf_cnpj_hash, cpf_cnpj_encriptado, origem
     ) values (
       $1, $2, $3, $4, $5, $6::date, $7::date, $8, $9, $10, $11, $12, $13, $14, $15, $16, pgp_sym_encrypt($17, $18), $19
     )
     on conflict (conta_id, chave_acesso) do update set
       data_competencia = coalesce(excluded.data_competencia, public.noto_xml_tomadores_indice.data_competencia),
       valor_centavos = coalesce(excluded.valor_centavos, public.noto_xml_tomadores_indice.valor_centavos),
       descricao_servico = coalesce(excluded.descricao_servico, public.noto_xml_tomadores_indice.descricao_servico),
       informacoes_adicionais = coalesce(excluded.informacoes_adicionais, public.noto_xml_tomadores_indice.informacoes_adicionais),
       tomador_nome = coalesce(excluded.tomador_nome, public.noto_xml_tomadores_indice.tomador_nome),
       tomador_nome_norm = coalesce(excluded.tomador_nome_norm, public.noto_xml_tomadores_indice.tomador_nome_norm),
       tomador_telefone = coalesce(excluded.tomador_telefone, public.noto_xml_tomadores_indice.tomador_telefone),
       tomador_email = coalesce(excluded.tomador_email, public.noto_xml_tomadores_indice.tomador_email),
       tomador_cep = coalesce(excluded.tomador_cep, public.noto_xml_tomadores_indice.tomador_cep),
       atualizado_em = now()`,
    [
      entrada.contaId,
      entrada.medicoId,
      entrada.nota.nsu ?? null,
      chaveAcesso,
      extraido.numeroNota,
      extraido.dataEmissaoIso,
      extraido.dataCompetenciaIso,
      extraido.valorCentavos,
      extraido.descricaoServico,
      extraido.informacoesAdicionais,
      extraido.tomadorNome,
      nomeNorm,
      telLimpo,
      extraido.tomadorEmail,
      extraido.tomadorCep,
      cpfHash,
      extraido.tomadorCpf,
      segredos.chaveCriptografia,
      entrada.nota.origem ?? 'adn'
    ]
  ).catch(() => undefined);
  return true;
}

export async function lerCursorAdnConta(
  pool: Pick<pg.Pool, 'query'>,
  contaId: string,
  medicoId: string
): Promise<{
  ultimoNsu: number;
  maxNsu: number | null;
  sincronizadoEmMs: number | null;
  sincronizacaoIncompleta: boolean;
}> {
  const { rows } = await pool.query(
    `select ultimo_nsu, max_nsu, sincronizado_em from public.noto_adn_cursor_conta
      where conta_id = $1 and medico_id = $2 limit 1`,
    [contaId, medicoId]
  ).catch(() => ({ rows: [] as any[] }));
  if (!rows[0]) {
    return { ultimoNsu: 0, maxNsu: null, sincronizadoEmMs: null, sincronizacaoIncompleta: true };
  }
  const ultimoNsu = Number(rows[0].ultimo_nsu ?? 0);
  const maxNsu = rows[0].max_nsu === null || rows[0].max_nsu === undefined ? null : Number(rows[0].max_nsu);
  return {
    ultimoNsu,
    maxNsu,
    sincronizadoEmMs: rows[0].sincronizado_em ? Date.parse(String(rows[0].sincronizado_em)) : null,
    sincronizacaoIncompleta: maxNsu === null || ultimoNsu < maxNsu
  };
}

export async function atualizarCursorAdnConta(
  pool: Pick<pg.Pool, 'query'>,
  entrada: { contaId: string; medicoId: string; ultimoNsu: number; maxNsu: number | null; completo?: boolean }
): Promise<void> {
  const completo = entrada.completo ?? false;
  await pool.query(
    `insert into public.noto_adn_cursor_conta (conta_id, medico_id, ultimo_nsu, max_nsu, sincronizado_em)
     values ($1, $2, $3, case when $5::boolean then coalesce($4::bigint, $3::bigint) else $4::bigint end, now())
     on conflict (conta_id, medico_id) do update set
       ultimo_nsu = greatest(public.noto_adn_cursor_conta.ultimo_nsu, excluded.ultimo_nsu),
       max_nsu = case
         when $5::boolean then coalesce(excluded.max_nsu, greatest(public.noto_adn_cursor_conta.ultimo_nsu, excluded.ultimo_nsu))
         else excluded.max_nsu
       end,
       sincronizado_em = now()`,
    [entrada.contaId, entrada.medicoId, entrada.ultimoNsu, entrada.maxNsu, completo]
  ).catch(() => undefined);
}

export async function buscarTomadorNoIndiceXmlsConta(
  pool: Pick<pg.Pool, 'query'>,
  chaveCriptografia: string,
  entrada: {
    contaId: string;
    nomeBusca?: string | null;
    telefone?: string | null;
    incluirCpfInterno?: boolean;
  }
): Promise<TomadorXmlIndexado | null> {
  const variantesTel = entrada.telefone ? gerarVariantesTelefoneBrasileiro(entrada.telefone) : [];
  const nomeBusca = entrada.nomeBusca?.trim() || '';
  const padroesNome = nomeBusca
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(t => t.length >= 2)
    .slice(0, 6)
    .map(t => `%${t}%`);
  if (!variantesTel.length && !padroesNome.length) return null;

  const { rows } = await pool.query(
    `select chave_acesso, numero_nota, data_emissao::text as data_emissao,
            data_competencia::text as data_competencia, valor_centavos,
            descricao_servico, informacoes_adicionais,
            tomador_nome, tomador_nome_norm, tomador_telefone, tomador_email, tomador_cep, origem,
            case when cpf_cnpj_encriptado is not null
              then pgp_sym_decrypt(cpf_cnpj_encriptado, $2) else null end as cpf_limpo
       from public.noto_xml_tomadores_indice
      where conta_id = $1
        and (
          ($3::text[] is not null and regexp_replace(coalesce(tomador_telefone, ''), '[^0-9]', '', 'g') = any($3::text[]))
          or ($4::text[] is not null and tomador_nome_norm like any($4::text[]))
        )
      order by
        case when $4::text[] is not null and tomador_nome_norm like all($4::text[]) then 0 else 1 end,
        data_emissao desc nulls last,
        atualizado_em desc
      limit 80`,
    [
      entrada.contaId,
      chaveCriptografia,
      variantesTel.length ? [...variantesTel] : null,
      padroesNome.length ? padroesNome : null
    ]
  ).catch(() => ({ rows: [] as any[] }));

  const porTelefone = variantesTel.length
    ? rows.find(r => r.tomador_telefone && variantesTel.includes(String(r.tomador_telefone).replace(/\D/g, '')))
    : undefined;

  const porNome = !porTelefone && nomeBusca
    ? rows.find(r => r.tomador_nome && correspondeNomeContato(nomeBusca, String(r.tomador_nome)))
    : undefined;

  const alvo = porTelefone ?? porNome;
  if (!alvo) return null;
  const cpfLimpo = alvo.cpf_limpo && validarCpf(String(alvo.cpf_limpo)) ? String(alvo.cpf_limpo) : null;
  if (!cpfLimpo) return null;

  return {
    encontrado: true,
    ...(entrada.incluirCpfInterno ? { cpf: cpfLimpo } : {}),
    cpfMascarado: mascararCpfSeguro(cpfLimpo),
    nomeCompleto: alvo.tomador_nome ? String(alvo.tomador_nome) : null,
    email: alvo.tomador_email ? String(alvo.tomador_email) : null,
    cep: alvo.tomador_cep ? String(alvo.tomador_cep) : null,
    telefone: alvo.tomador_telefone ? String(alvo.tomador_telefone) : null,
    numeroNota: alvo.numero_nota ? String(alvo.numero_nota) : null,
    chaveAcesso: alvo.chave_acesso ? String(alvo.chave_acesso) : null,
    dataEmissaoIso: alvo.data_emissao ? String(alvo.data_emissao).slice(0, 10) : null,
    dataCompetenciaIso: alvo.data_competencia ? String(alvo.data_competencia).slice(0, 10) : null,
    valorCentavos: typeof alvo.valor_centavos === 'number' ? alvo.valor_centavos : (alvo.valor_centavos ? Number(alvo.valor_centavos) : null),
    descricaoServico: alvo.descricao_servico ? String(alvo.descricao_servico) : null,
    informacoesAdicionais: alvo.informacoes_adicionais ? String(alvo.informacoes_adicionais) : null,
    origem: (alvo.origem === 'noto_emissao' || alvo.origem === 'whatsapp_xml') ? alvo.origem : 'adn'
  };
}

function mapearTomadorAdnResumo(row: Record<string, unknown>) {
  const cpfLimpo = row.cpf_limpo ? String(row.cpf_limpo).replace(/\D/g, '') : '';
  return {
    nomeCompleto: String(row.tomador_nome ?? ''),
    cpfMascarado: cpfLimpo ? mascararCpfSeguro(cpfLimpo) : null,
    email: row.tomador_email ? String(row.tomador_email) : null,
    cep: row.tomador_cep ? String(row.tomador_cep) : null,
    telefone: row.tomador_telefone ? String(row.tomador_telefone) : null,
    dataEmissao: row.data_emissao ? String(row.data_emissao) : null,
    dataCompetencia: row.data_competencia ? String(row.data_competencia).slice(0, 10) : null,
    valorCentavos: typeof row.valor_centavos === 'number' ? row.valor_centavos : (row.valor_centavos ? Number(row.valor_centavos) : null),
    descricaoServico: row.descricao_servico ? String(row.descricao_servico) : null,
    informacoesAdicionais: row.informacoes_adicionais ? String(row.informacoes_adicionais) : null,
    numeroNota: row.numero_nota ? String(row.numero_nota) : null,
    chaveAcesso: String(row.chave_acesso ?? '')
  };
}

export async function resumirIndiceTomadoresAdn(
  pool: Pick<pg.Pool, 'query'>,
  chaveCriptografia: string,
  entrada: { contaId: string; limiteAmostra?: number }
) {
  const limite = Math.max(1, Math.min(20, entrada.limiteAmostra ?? 8));
  const { rows: countRows } = await pool.query(
    `select count(*)::int as total from public.noto_xml_tomadores_indice where conta_id = $1`,
    [entrada.contaId]
  ).catch(() => ({ rows: [{ total: 0 }] }));

  const { rows } = await pool.query(
    `with unicos as (
       select distinct on (coalesce(cpf_cnpj_hash, tomador_nome_norm, chave_acesso))
              chave_acesso, numero_nota, data_emissao, data_competencia, valor_centavos,
              descricao_servico, informacoes_adicionais, tomador_nome,
              tomador_telefone, tomador_email, tomador_cep, cpf_cnpj_encriptado, atualizado_em
         from public.noto_xml_tomadores_indice
        where conta_id = $1 and tomador_nome is not null
        order by coalesce(cpf_cnpj_hash, tomador_nome_norm, chave_acesso),
                 data_emissao desc nulls last, atualizado_em desc
     )
     select chave_acesso, numero_nota, data_emissao::text as data_emissao,
            data_competencia::text as data_competencia, valor_centavos,
            descricao_servico, informacoes_adicionais,
            tomador_nome, tomador_telefone, tomador_email, tomador_cep,
            case when cpf_cnpj_encriptado is not null
              then pgp_sym_decrypt(cpf_cnpj_encriptado, $2) else null end as cpf_limpo
       from unicos
      order by data_emissao desc nulls last, atualizado_em desc
      limit $3`,
    [entrada.contaId, chaveCriptografia, limite]
  ).catch(() => ({ rows: [] as any[] }));

  return {
    totalNotasIndexadas: Number(countRows[0]?.total ?? 0),
    tomadoresRecentes: rows.map(mapearTomadorAdnResumo)
  };
}

export interface NotaEmitidaAdnResumo {
  readonly numeroNota: string | null;
  readonly chaveAcesso: string;
  readonly tomadorNome: string | null;
  readonly dataEmissaoIso: string | null;
  readonly dataCompetenciaIso: string | null;
  readonly valorCentavos: number | null;
  readonly descricaoServico: string | null;
  readonly informacoesAdicionais: string | null;
  readonly origem: string;
}

/**
 * Lista notas fiscais já emitidas e indexadas no ADN para a conta (opcionalmente
 * filtradas por nome/telefone do tomador), permitindo que tanto o Orquestrador
 * quanto os subagentes vejam notas emitidas fora da fila local do Noto.
 */
export async function listarNotasEmitidasAdnConta(
  pool: Pick<pg.Pool, 'query'>,
  entrada: {
    contaId: string;
    nomeBusca?: string | null;
    telefone?: string | null;
    limite?: number;
  }
): Promise<{ totalNotasIndexadas: number; notas: NotaEmitidaAdnResumo[] }> {
  const limite = Math.max(1, Math.min(20, entrada.limite ?? 10));
  const { rows: countRows } = await pool.query(
    `select count(*)::int as total from public.noto_xml_tomadores_indice where conta_id = $1`,
    [entrada.contaId]
  ).catch(() => ({ rows: [{ total: 0 }] }));

  const variantesTel = entrada.telefone ? gerarVariantesTelefoneBrasileiro(entrada.telefone) : [];
  const nomeBusca = entrada.nomeBusca?.trim() || '';
  const padroesNome = nomeBusca
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(t => t.length >= 2)
    .slice(0, 6)
    .map(t => `%${t}%`);

  const temFiltro = variantesTel.length > 0 || padroesNome.length > 0;
  const { rows } = await pool.query(
    temFiltro
      ? `select chave_acesso, numero_nota, tomador_nome,
                data_emissao::text as data_emissao, data_competencia::text as data_competencia,
                valor_centavos, descricao_servico, informacoes_adicionais, origem
           from public.noto_xml_tomadores_indice
          where conta_id = $1
            and (
              ($2::text[] is not null and regexp_replace(coalesce(tomador_telefone, ''), '[^0-9]', '', 'g') = any($2::text[]))
              or ($3::text[] is not null and tomador_nome_norm like any($3::text[]))
            )
          order by
            case when $3::text[] is not null and tomador_nome_norm like all($3::text[]) then 0 else 1 end,
            data_emissao desc nulls last,
            atualizado_em desc
          limit $4`
      : `select chave_acesso, numero_nota, tomador_nome,
                data_emissao::text as data_emissao, data_competencia::text as data_competencia,
                valor_centavos, descricao_servico, informacoes_adicionais, origem
           from public.noto_xml_tomadores_indice
          where conta_id = $1
          order by data_emissao desc nulls last, atualizado_em desc
          limit $2`,
    temFiltro
      ? [
          entrada.contaId,
          variantesTel.length ? [...variantesTel] : null,
          padroesNome.length ? padroesNome : null,
          limite
        ]
      : [entrada.contaId, limite]
  ).catch(() => ({ rows: [] as any[] }));

  const filtradas = nomeBusca && !variantesTel.length
    ? rows.filter(r => r.tomador_nome && correspondeNomeContato(nomeBusca, String(r.tomador_nome)))
    : rows;
  const selecionadas = filtradas.length > 0 ? filtradas : rows;

  return {
    totalNotasIndexadas: Number(countRows[0]?.total ?? 0),
    notas: selecionadas.map(r => ({
      numeroNota: r.numero_nota ? String(r.numero_nota) : null,
      chaveAcesso: String(r.chave_acesso ?? ''),
      tomadorNome: r.tomador_nome ? String(r.tomador_nome) : null,
      dataEmissaoIso: r.data_emissao ? String(r.data_emissao).slice(0, 10) : null,
      dataCompetenciaIso: r.data_competencia ? String(r.data_competencia).slice(0, 10) : null,
      valorCentavos: typeof r.valor_centavos === 'number' ? r.valor_centavos : (r.valor_centavos ? Number(r.valor_centavos) : null),
      descricaoServico: r.descricao_servico ? String(r.descricao_servico) : null,
      informacoesAdicionais: r.informacoes_adicionais ? String(r.informacoes_adicionais) : null,
      origem: String(r.origem ?? 'adn')
    }))
  };
}
