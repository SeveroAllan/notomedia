/**
 * Texto de WhatsApp com o resultado do levantamento de pagamentos sem nota,
 * usado quando a leitura termina em segundo plano e o resultado precisa chegar
 * ao médico sem passar pelo modelo. Cada linha diz o que já está resolvido e o
 * que falta, no mesmo padrão calmo e curto da voz do Noto.
 */

import { formatarValorReais } from '../../emissao/extrair-cpf-mensagem.js';
import type {
  ComprovanteSemNotaEncontrado,
  ResultadoVerificacaoComprovantesWhatsapp
} from './selecionar-comprovantes-sem-nota.js';

function formatarDiaMes(iso: string): string {
  const [, mes, dia] = iso.split('-');
  return dia && mes ? `${dia}/${mes}` : iso;
}

function descreverSituacao(item: ComprovanteSemNotaEncontrado): string {
  if (item.situacao === 'pronta_para_preparar') return 'tudo certo para preparar a nota';
  const faltas: string[] = [];
  if (item.faltando?.includes('cpf')) faltas.push('CPF');
  if (item.faltando?.includes('data_consulta')) faltas.push('data da consulta');
  if (item.faltando?.includes('valor')) faltas.push('valor');
  const resumoFalta = faltas.length ? `falta ${faltas.join(' e ')}` : 'conferir dados';
  if (!item.cpfEncontrado) return resumoFalta;
  const origemCpf = item.cpfFonte === 'conversa' ? 'CPF já encontrado na conversa' : 'CPF já encontrado';
  return `${origemCpf}, ${resumoFalta}`;
}

function descreverLinha(item: ComprovanteSemNotaEncontrado): string {
  const nome = item.pagadorNome || item.contato;
  const valor = item.valorCentavos ? formatarValorReais(item.valorCentavos) : 'valor não identificado';
  const consulta = item.dataConsultaProvavel
    ? `, consulta ${formatarDiaMes(item.dataConsultaProvavel)}`
    : '';
  return `${nome} (${valor}, pago ${formatarDiaMes(item.dataComprovante)}${consulta}): ${descreverSituacao(item)}`;
}

export function formatarResumoComprovantesWhatsapp(resultado: ResultadoVerificacaoComprovantesWhatsapp): string {
  if (!resultado.ok) {
    return 'Não consegui conferir as conversas do seu WhatsApp agora. Se quiser, tento de novo daqui a pouco.';
  }
  if (!resultado.pendentesSemNota.length) {
    if (resultado.leiturasComFalha && resultado.leiturasComFalha > 0) {
      return `Olhei as conversas dos últimos ${resultado.periodoDias} dias, mas não consegui ler ${resultado.leiturasComFalha} anexo(s) por uma instabilidade na leitura dos comprovantes. Não dá para garantir que está sem pendências ainda.`;
    }
    if (resultado.jaComNota > 0) {
      return `Olhei as conversas dos últimos ${resultado.periodoDias} dias no seu WhatsApp e os ${resultado.jaComNota} comprovantes que encontrei já tinham nota enviada depois.`;
    }
    return `Olhei as conversas recentes dos últimos ${resultado.periodoDias} dias no seu WhatsApp e não encontrei comprovantes de pagamento sem nota enviada.`;
  }

  const qtd = resultado.pendentesSemNota.length;
  const cabecalho = qtd === 1
    ? `Olhei os últimos ${resultado.periodoDias} dias do seu WhatsApp e encontrei 1 comprovante sem nota enviada depois:`
    : `Olhei os últimos ${resultado.periodoDias} dias do seu WhatsApp e encontrei ${qtd} comprovantes sem nota enviada depois:`;
  const linhas = resultado.pendentesSemNota.slice(0, 10).map(descreverLinha);
  return `${cabecalho}\n${linhas.join('\n')}`;
}
