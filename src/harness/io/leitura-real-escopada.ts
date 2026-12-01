/**
 * Leitura real ESCOPADA de um profissional. Só vale para turnos cujo remetente é o telefone do profissional (variável do operador),
 * só lê a instância isolada dele (pareada por ele) e só os contatos da lista fechada do operador. Qualquer falta de config = leitura simulada
 * como hoje (falha fechada). Notas continuam simuladas e a emissão segue só em homologação.
 */
import { criarLeituraWppEvolution } from './leitura-wpp-evolution.js';
import { nomeInstanciaPareamento } from './conexao-whatsapp-harness.js';
import { montarCapacidadesRuntime } from '../regras/capacidades-runtime.js';
import type { PortaFontesDominioHarness } from './repositorio-historico-wpp.js';

export interface ConfigLeituraRealEscopada {
  readonly ligada: boolean;
  /** Telefone do profissional com DDI e 9º dígito (também nome da instância isolada dele). */
  readonly telefoneProfissional: string;
  /** Contatos liberados para leitura. Vazio = nada é lido. */
  readonly contatosLiberados: readonly string[];
  /** Instância que o próprio profissional pareou: lê todas as conversas dela (inclusive arquivadas). Só vale para o turno dele. */
  readonly todasConversas?: boolean;
  readonly urlBase: string;
  readonly apiKey: string;
  readonly fetchImpl?: typeof fetch;
}

const dig = (s: string) => s.replace(/\D/g, '');
const vars = (t: string) => { const d = dig(t); return d.length === 13 && d[4] === '9' ? [d, d.slice(0, 4) + d.slice(5)] : d.length === 12 ? [d, d.slice(0, 4) + '9' + d.slice(4)] : [d]; };

export function lerConfigLeituraReal(env: NodeJS.ProcessEnv): ConfigLeituraRealEscopada {
  return {
    ligada: env['HARNESS_LEITURA_REAL'] === 'true',
    telefoneProfissional: dig(env['HARNESS_LEITURA_REAL_TELEFONE'] ?? ''),
    todasConversas: env['HARNESS_LEITURA_REAL_TODAS'] === 'true',
    contatosLiberados: (env['HARNESS_LEITURA_REAL_CONTATOS'] ?? '').split(',').map(dig).filter(Boolean),
    urlBase: env['EVOLUTION_API_URL'] || 'http://127.0.0.1:8080',
    apiKey: env['EVOLUTION_GLOBAL_API_KEY'] || ''
  };
}

/** Devolve as fontes e capacidades reais só para o turno DO profissional; para qualquer outro remetente, null (fica simulado). */
export function leituraRealParaTurno(cfg: ConfigLeituraRealEscopada, remetente: string) {
  if (!cfg.ligada || !/^55\d{11}$/.test(cfg.telefoneProfissional) || (cfg.contatosLiberados.length === 0 && !cfg.todasConversas) || cfg.apiKey === '') return null;
  if (!vars(cfg.telefoneProfissional).includes(dig(remetente))) return null;
  const leitura = criarLeituraWppEvolution({ urlBase: cfg.urlBase, apiKey: cfg.apiKey, instancia: nomeInstanciaPareamento(cfg.telefoneProfissional), contatosPermitidos: cfg.contatosLiberados, todasConversas: Boolean(cfg.todasConversas), ...(cfg.fetchImpl ? { fetchImpl: cfg.fetchImpl } : {}) });
  const fontes: PortaFontesDominioHarness = { abrirConversaWpp: leitura.abrirConversaWpp, extrairHistoricoWpp: leitura.extrairHistoricoWpp, consultarNotasPaciente: async () => [] };
  return { fontes, capacidadesRuntime: montarCapacidadesRuntime({ conversas: 'real' }) };
}
