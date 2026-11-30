/**
 * Regras puras para leitura efêmera e segura de conversas no WhatsApp Web:
 * mantém integralmente o diálogo administrativo/financeiro para raciocínio da
 * IA (sem corte fixo de trechos), mascara CPFs em trânsito enquanto devolve CPFs
 * válidos para persistência criptografada e blinda o dossiê final contra vazamento
 * de CPF bruto ou texto clínico.
 */

import { validarCpf } from '../../paciente/validar-cpf.js';
import {
  extrairDadosPessoaisConversa,
  mascararCpfSeguro
} from '../../whatsapp/regras/extrair-dados-pessoais-conversa.js';
import {
  PROXIMA_ACAO_NENHUMA,
  type DossiePesquisaWhatsapp
} from '../../agente/subagentes/contratos-pesquisa.js';
import type { MensagemLidaWweb } from '../porta-agente-navegador-wweb.js';

const REGEX_CPF_CANDIDATO = /\b(\d{3}\.?\d{3}\.?\d{3}-?\d{2})\b/g;
const REGEX_CLINICO_SENSIVEL =
  /\b(?:diagnost[ií]c\w*|sintoma\w*|exame\s+de\s+\w+|receita\s+m[eé]dica|posologia|dosagem|mg\/dia|prontu[aá]rio|cid-?\d+|patologia|medica[çc][ãa]o|antidepressivo|ansiol[ií]tico)\b/gi;

export interface DadosFiscaisDetectadosEphemeros {
  readonly cpf: string;
  readonly cpfMascarado: string;
  readonly nomeCompleto: string | null;
  readonly email: string | null;
  readonly cep: string | null;
}

function mascararCpfsNoTexto(texto: string): { textoMascarado: string; cpfsValidos: string[] } {
  const cpfsValidos: string[] = [];
  const textoMascarado = texto.replace(REGEX_CPF_CANDIDATO, (match, grupo: string) => {
    const digitos = grupo.replace(/\D/g, '');
    if (digitos.length !== 11 || !validarCpf(digitos)) return match;
    // Ignora provável celular DDD+9xxxxxxx sem separadores nem menção a CPF
    const ehPontuado = /[.-]/.test(grupo);
    const temPistaCpf = /\bcpf\b/i.test(texto);
    if (!ehPontuado && !temPistaCpf && /^[1-9]{2}9\d{8}$/.test(digitos)) return match;
    if (!cpfsValidos.includes(digitos)) cpfsValidos.push(digitos);
    return mascararCpfSeguro(digitos) ?? match;
  });
  return { textoMascarado, cpfsValidos };
}

export function processarMensagensEphemerasWweb(mensagens: readonly MensagemLidaWweb[]): {
  mensagensVisiveis: MensagemLidaWweb[];
  dadosFiscais: DadosFiscaisDetectadosEphemeros | null;
} {
  const cpfsEncontrados: string[] = [];
  const mensagensVisiveis = mensagens.map(m => {
    const { textoMascarado, cpfsValidos } = mascararCpfsNoTexto(m.texto);
    for (const c of cpfsValidos) {
      if (!cpfsEncontrados.includes(c)) cpfsEncontrados.push(c);
    }
    return textoMascarado === m.texto ? m : { ...m, texto: textoMascarado };
  });

  const baseParaDados = mensagens.map((m, idx) => ({
    id: m.mensagemId,
    fromMe: m.remetente === 'clinica',
    timestamp: idx + 1,
    texto: m.texto
  }));
  const extraido = extrairDadosPessoaisConversa(baseParaDados);
  const cpfPrincipal = extraido.cpf && validarCpf(extraido.cpf)
    ? extraido.cpf
    : cpfsEncontrados[0] ?? null;

  const dadosFiscais: DadosFiscaisDetectadosEphemeros | null = cpfPrincipal
    ? {
        cpf: cpfPrincipal,
        cpfMascarado: mascararCpfSeguro(cpfPrincipal) ?? '***.***.***-**',
        nomeCompleto: extraido.nomeCompleto,
        email: extraido.email,
        cep: extraido.cep
      }
    : null;

  return { mensagensVisiveis, dadosFiscais };
}

function limparTextoPersistencia(texto: string): string {
  return mascararCpfsNoTexto(texto)
    .textoMascarado
    .replace(/\[\[[A-Z0-9_]+\]\]/g, '')
    .replace(REGEX_CLINICO_SENSIVEL, '[conteúdo clínico omitido]')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Garante que nenhum CPF bruto ou dado clínico vaze no dossiê salvo em banco. */
export function sanitizarDossieEphemeroWweb(dossie: DossiePesquisaWhatsapp): DossiePesquisaWhatsapp {
  return {
    ...dossie,
    resumoExecutivo: limparTextoPersistencia(dossie.resumoExecutivo),
    casos: dossie.casos.map(caso => ({
      ...caso,
      consulta: {
        ...caso.consulta,
        justificativaCurta: limparTextoPersistencia(caso.consulta.justificativaCurta),
        hipoteseData: caso.consulta.hipoteseData ? limparTextoPersistencia(caso.consulta.hipoteseData) : null
      },
      valores: {
        ...caso.valores,
        detalheDivergencia: caso.valores.detalheDivergencia
          ? limparTextoPersistencia(caso.valores.detalheDivergencia)
          : null
      },
      tomador: {
        ...caso.tomador,
        cpfMascarado: caso.tomador.cpfMascarado
          ? mascararCpfsNoTexto(caso.tomador.cpfMascarado).textoMascarado
          : null
      },
      provaExaustao: {
        ...caso.provaExaustao,
        fontesConsultadas: caso.provaExaustao.fontesConsultadas.map(f => ({
          ...f,
          observacao: f.observacao ? limparTextoPersistencia(f.observacao) : null
        }))
      }
    })),
    oportunidadesRelacionadas: (dossie.oportunidadesRelacionadas ?? []).map(op => ({
      ...op,
      alvo: op.alvo ? limparTextoPersistencia(op.alvo) : null,
      descricaoCurta: limparTextoPersistencia(op.descricaoCurta),
      acaoSugerida: limparTextoPersistencia(op.acaoSugerida)
    })),
    ...(dossie.printsCapturados
      ? {
          printsCapturados: dossie.printsCapturados.map(p => ({
            printId: p.printId,
            legenda: limparTextoPersistencia(p.legenda)
          }))
        }
      : {}),
    proximaAcaoAutomatica: {
      ...(dossie.proximaAcaoAutomatica ?? PROXIMA_ACAO_NENHUMA),
      objetivo: dossie.proximaAcaoAutomatica?.objetivo
        ? limparTextoPersistencia(dossie.proximaAcaoAutomatica.objetivo)
        : null,
      alvoPacienteOuContato: dossie.proximaAcaoAutomatica?.alvoPacienteOuContato
        ? limparTextoPersistencia(dossie.proximaAcaoAutomatica.alvoPacienteOuContato)
        : null,
      condicaoParada: dossie.proximaAcaoAutomatica?.condicaoParada
        ? limparTextoPersistencia(dossie.proximaAcaoAutomatica.condicaoParada)
        : null
    }
  };
}
