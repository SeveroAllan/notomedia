/**
 * Consolidador assíncrono em segundo plano (Sleep-Time Compute, inspirado no
 * Letta). Roda fora do caminho crítico de resposta do WhatsApp para manter os
 * blocos `perfil_medico` e `pendencias_e_combinados` enxutos, sem duplicatas e
 * livres de contradições com `estado_vivo_consultorio`.
 */

import OpenAI from 'openai';
import type { SinalErroHarness } from '../regras/licoes-aprendidas-harness.js';
import {
  COOLDOWN_SLEEP_TIME_MS,
  MIN_NOVAS_MENSAGENS_SLEEP_TIME,
  sanitizarConteudoBloco,
  type BlocoMemoriaNucleo
} from './blocos-memoria-config.js';
import type { BlocosMemoriaRepositorio } from './blocos-memoria-repositorio.js';
import type { ServicoMemoriaConversa } from './gerenciar-memoria-conversa.js';

export interface EntradaConsolidacaoSleepTime {
  estadoVivoConsultorio: string;
  perfilMedicoAtual: string;
  pendenciasAtuais: string;
  turnosRecentes: readonly string[];
  sinaisErroRecentes?: readonly SinalErroHarness[];
}

export interface SaidaConsolidacaoSleepTime {
  perfilMedico?: string | null;
  pendenciasECombinados?: string | null;
}

export interface ConsolidadorBlocosIa {
  consolidar(entrada: EntradaConsolidacaoSleepTime): Promise<SaidaConsolidacaoSleepTime | null>;
}

const INSTRUCAO_SLEEP_TIME = [
  'Você mantém a memória núcleo de uma secretária médica no WhatsApp (Noto).',
  'Receberá o estado real do banco (`estadoVivoConsultorio`), os blocos atuais (`perfilMedicoAtual` e `pendenciasAtuais`), os turnos recentes (`turnosRecentes`) e eventuais sinais de erro ou correção (`sinaisErroRecentes`).',
  'Devolva JSON estrito: {"perfilMedico":"...","pendenciasECombinados":"..."}.',
  'Regras para `perfilMedico`: guarde preferências de comunicação, hábitos do consultório, exceções/regras que o usuário (médico ou secretária) expressou em `turnosRecentes` (inclusive correções sobre o que não citar ou como responder, ex.: prefere mensagens curtas, não citar volume total de notas nem cobrar configuração sem pedido, pagamentos da secretária/convênios não entram nas notas) e lições práticas para não repetir falhas recorrentes indicadas em `sinaisErroRecentes`. É ESTRITAMENTE PROIBIDO copiar, inferir ou transformar campos de `estadoVivoConsultorio` (especialmente "Preferências de emissão pendentes", agenda, certificado A1 ou WhatsApp conectado) em regra de `perfilMedico`! Se não houver preferência, exceção ou correção aprendida, devolva `perfilMedico: ""`. Máximo 8 linhas curtas e objetivas.',
  'Regras para `pendenciasECombinados`: guarde APENAS combinados ou pendências concretas realmente em aberto (ex.: aguardando CPF de paciente X, lembrar sexta de revisar notas). NUNCA grave restrições ou bloqueios repetindo regras de preferência (ex.: NUNCA escreva "emitir apenas após comprovante"). REMOVA imediatamente tudo que já foi resolvido, encerrado, não encontrado em busca completa ou que contradiga `estadoVivoConsultorio`. Se não houver nada aberto, devolva string vazia "".',
  'NUNCA inclua CPFs, senhas, links ou fatos inventados. Sem repetições. Português direto.'
].join(' ');

async function chamarModeloConsolidacao(
  client: OpenAI,
  modelo: string,
  usarChatCompletions: boolean,
  payloadJson: string
): Promise<string> {
  if (usarChatCompletions) {
    const resp = await client.chat.completions.create({
      model: modelo,
      messages: [
        { role: 'system', content: INSTRUCAO_SLEEP_TIME },
        { role: 'user', content: payloadJson }
      ]
    });
    return resp.choices[0]?.message?.content?.trim() ?? '';
  }
  const resp = await client.responses.create({
    model: modelo,
    instructions: INSTRUCAO_SLEEP_TIME,
    input: payloadJson
  });
  return resp.output_text?.trim() ?? '';
}

export function criarConsolidadorBlocosOpenAi(
  apiKey: string,
  modelo = 'gpt-4.1-mini',
  opcoes?: { readonly baseURL?: string }
): ConsolidadorBlocosIa {
  const baseURL = opcoes?.baseURL?.trim();
  const client = new OpenAI({
    apiKey,
    ...(baseURL ? { baseURL } : {}),
    maxRetries: 1
  });

  return {
    async consolidar(entrada) {
      if (!apiKey || !entrada.turnosRecentes.length) return null;
      try {
        const texto = await chamarModeloConsolidacao(
          client,
          modelo,
          Boolean(baseURL),
          JSON.stringify(entrada)
        );
        const limpo = texto.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
        const json = JSON.parse(limpo) as Record<string, unknown>;
        return {
          perfilMedico: typeof json['perfilMedico'] === 'string' ? json['perfilMedico'] : null,
          pendenciasECombinados: typeof json['pendenciasECombinados'] === 'string'
            ? json['pendenciasECombinados']
            : null
        };
      } catch {
        return null;
      }
    }
  };
}

function extrairBloco(blocos: readonly BlocoMemoriaNucleo[], rotulo: BlocoMemoriaNucleo['rotulo']): string {
  return blocos.find(b => b.rotulo === rotulo)?.conteudo ?? '';
}

export interface ServicoSleepTimeMemoria {
  notificarTurno(contaId: string, sinais?: readonly SinalErroHarness[]): void;
  executarAgora(contaId: string): Promise<boolean>;
}

export function criarConsolidadorSleepTime(deps: {
  blocosRepo: BlocosMemoriaRepositorio;
  memoriaConversa: Pick<ServicoMemoriaConversa, 'carregarContexto'>;
  obterEstadoVivo: (contaId: string) => Promise<string>;
  consolidadorIa: ConsolidadorBlocosIa | null;
  cooldownMs?: number;
  minNovasMensagens?: number;
  agora?: () => number;
}): ServicoSleepTimeMemoria {
  const cooldownMs = deps.cooldownMs ?? COOLDOWN_SLEEP_TIME_MS;
  const minNovas = deps.minNovasMensagens ?? MIN_NOVAS_MENSAGENS_SLEEP_TIME;
  const agoraFn = deps.agora ?? (() => Date.now());
  const emExecucao = new Set<string>();
  const ultimoRunPorConta = new Map<string, number>();
  const turnosDesdeRun = new Map<string, number>();
  const sinaisPendentesPorConta = new Map<string, SinalErroHarness[]>();

  async function executarAgora(contaId: string): Promise<boolean> {
    if (!contaId || !deps.consolidadorIa || emExecucao.has(contaId)) return false;
    emExecucao.add(contaId);
    try {
      const [blocos, contexto, estadoVivo] = await Promise.all([
        deps.blocosRepo.listarBlocos(contaId),
        deps.memoriaConversa.carregarContexto(contaId),
        deps.obterEstadoVivo(contaId).catch(() => '')
      ]);
      if (!contexto.turnosCurtoPrazo.length) return false;

      const perfilAtual = extrairBloco(blocos, 'perfil_medico');
      const pendenciasAtuais = extrairBloco(blocos, 'pendencias_e_combinados');
      const sinaisBuffer = sinaisPendentesPorConta.get(contaId) ?? [];
      const resultado = await deps.consolidadorIa.consolidar({
        estadoVivoConsultorio: estadoVivo || extrairBloco(blocos, 'estado_vivo_consultorio'),
        perfilMedicoAtual: perfilAtual,
        pendenciasAtuais,
        turnosRecentes: contexto.turnosCurtoPrazo.slice(-16),
        ...(sinaisBuffer.length ? { sinaisErroRecentes: sinaisBuffer } : {})
      });
      if (!resultado) return false;

      sinaisPendentesPorConta.delete(contaId);
      let salvou = false;
      if (typeof resultado.perfilMedico === 'string') {
        const limpo = sanitizarConteudoBloco(resultado.perfilMedico);
        if (limpo !== perfilAtual) {
          await deps.blocosRepo.salvarBloco({
            contaId, rotulo: 'perfil_medico', conteudo: limpo, atualizadoPor: 'sleep_time'
          });
          salvou = true;
        }
      }
      if (typeof resultado.pendenciasECombinados === 'string') {
        const limpo = sanitizarConteudoBloco(resultado.pendenciasECombinados);
        if (limpo !== pendenciasAtuais) {
          await deps.blocosRepo.salvarBloco({
            contaId, rotulo: 'pendencias_e_combinados', conteudo: limpo, atualizadoPor: 'sleep_time'
          });
          salvou = true;
        }
      }
      ultimoRunPorConta.set(contaId, agoraFn());
      turnosDesdeRun.set(contaId, 0);
      return salvou;
    } catch {
      return false;
    } finally {
      emExecucao.delete(contaId);
    }
  }

  function notificarTurno(contaId: string, sinais?: readonly SinalErroHarness[]): void {
    if (!contaId || !deps.consolidadorIa) return;
    if (sinais?.length) {
      const atuais = sinaisPendentesPorConta.get(contaId) ?? [];
      sinaisPendentesPorConta.set(contaId, [...atuais, ...sinais].slice(-8));
    }
    const contagem = (turnosDesdeRun.get(contaId) ?? 0) + 1;
    turnosDesdeRun.set(contaId, contagem);
    const ultimo = ultimoRunPorConta.get(contaId) ?? 0;
    const passouCooldown = agoraFn() - ultimo >= cooldownMs;
    const temCorrecaoOuErro = Boolean(sinais?.length);
    if (emExecucao.has(contaId)) return;
    if (!temCorrecaoOuErro && contagem < minNovas && !passouCooldown) return;
    void executarAgora(contaId);
  }

  return { notificarTurno, executarAgora };
}
