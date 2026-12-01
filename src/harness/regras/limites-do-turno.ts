/**
 * Limites do turno: o que NÃO pode ser feito agora nesta instância, calculado do estado real (capacidades e portas ligadas).
 * O código só enumera os fatos; quem julga se a fala promete além disso é o modelo (planner, text_chat e porta de saída).
 */
import type { CapacidadesRuntime } from './capacidades-runtime.js';

export interface LimiteDoTurno { readonly capacidade: string; readonly motivo: string }

export function montarLimitesDoTurno(e: { capacidades: CapacidadesRuntime; linksOnboardingLigado: boolean }) {
  const f = e.capacidades.fontes_dominio;
  const nao_disponivel_agora: LimiteDoTurno[] = [];
  if (f.conversas.fonte !== 'real') nao_disponivel_agora.push({ capacidade: 'ler conversas reais do WhatsApp', motivo: 'leitura real desligada nesta instância' });
  if (f.notas.fonte !== 'real') nao_disponivel_agora.push({ capacidade: 'consultar notas reais', motivo: 'leitura real desligada nesta instância' });
  nao_disponivel_agora.push({ capacidade: 'consultar agenda', motivo: 'sem fonte nesta versão' });
  nao_disponivel_agora.push({ capacidade: 'emitir nota real', motivo: 'emissão só em homologação' });
  if (!e.linksOnboardingLigado) nao_disponivel_agora.push({ capacidade: 'enviar link seguro (agenda, certificado, cadastro)', motivo: 'envio de links não está ligado' });
  return {
    nao_disponivel_agora,
    regra: 'Esta lista vale só para o que a pessoa realmente pedir: ela não é um aviso geral e não trava a conversa nem o onboarding (conversar, conduzir cadastro, lembrar, agendar lembrete e mostrar o painel seguem livres). Só emitir nota real está bloqueado. O que está em nao_disponivel_agora não pode ser prometido, oferecido nem dado como feito. Se não souber ou não puder, diga isso com naturalidade, sem inventar e sem prometer prazo.'
  } as const;
}
