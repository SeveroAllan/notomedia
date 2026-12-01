/** Pareamento isolado de homologação. Nunca reutiliza a instância que atende o Noto. */
import type { ConfigEvolutionDocker } from './adaptador-evolution-docker.js';

export type ResultadoConexaoHarness = { status: 'conectado' | 'codigo' | 'qr' | 'erro'; codigo?: string; printBase64?: string; detalhe?: string };
export interface PortaConexaoHarness {
  iniciar(telefone: string, modo: 'codigo' | 'qr'): Promise<ResultadoConexaoHarness>;
  consultar(telefone: string): Promise<boolean>;
}
export function telefoneTeste(telefone: string): string {
  const n = telefone.replace(/\D/g, '');
  if (!['5551993904763', '555193904763'].includes(n)) throw new Error('Pareamento restrito ao telefone de homologação.');
  return '5551993904763';
}
/** Nome da instância isolada de pareamento de um telefone (nunca a instância que atende o Noto). */
export const nomeInstanciaPareamento = (numero: string) => `harness_teste_${numero}`;
export function criarConexaoWhatsappHarness(cfg: ConfigEvolutionDocker & {
  telefonePareamento?: string;
  telefonesAutorizados?: readonly string[];
  /** Telefones que pareiam o próprio WhatsApp (instância isolada derivada do número do remetente). */
  telefonesPareiamOProprio?: readonly string[];
  capturarQr?: (base64: string) => Promise<string>;
  fetchFn?: typeof fetch;
} = {}): PortaConexaoHarness {
  const base = (cfg.urlBase || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  const apiKey = cfg.apiKey || 'notowhats_secret_key';
  const requisitar = async (caminho: string, body?: object) => {
    const r = await (cfg.fetchFn || fetch)(base + caminho, { method: body ? 'POST' : 'GET',
      headers: { apikey: apiKey, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
    const dados = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, dados };
  };
  const destino = (t: string) => {
    const permitidos = cfg.telefonesAutorizados ?? ['5551993904763'];
    const variantes = (v: string) => { const n = v.replace(/\D/g, ''); return [n, ...(n.length === 13 && n[4] === '9' ? [n.slice(0,4) + n.slice(5)] : [])]; };
    if (!permitidos.some(p => variantes(p).includes(t.replace(/\D/g, '')))) throw new Error('Pareamento restrito ao telefone de homologação.');
    // Usuário que pareia o PRÓPRIO WhatsApp (onboarding): o número pareado é o do remetente, sempre na forma com 9.
    const d = t.replace(/\D/g, '');
    const proprio = d.length === 12 ? d.slice(0, 4) + '9' + d.slice(4) : d;
    const numero = (cfg.telefonesPareiamOProprio ?? []).some(p => variantes(p).includes(d)) ? proprio : (cfg.telefonePareamento || '5551993904763');
    if (!/^55\d{10,11}$/.test(numero)) throw new Error('Telefone de pareamento inválido na configuração.');
    return numero;
  };
  const nome = (t: string) => nomeInstanciaPareamento(destino(t));
  const consultar = async (t: string) => {
    const r = await requisitar(`/instance/connectionState/${nome(t)}`);
    return r.ok && r.dados.instance?.state === 'open';
  };
  const emAndamento = new Map<string, Promise<ResultadoConexaoHarness>>();
  return { consultar,
    async iniciar(telefone, modo) {
      const numero = destino(telefone);
      if (modo === 'qr' && !cfg.capturarQr) return { status: 'erro', detalhe: 'Captura pelo navegador indisponível. Nenhuma imagem crua será enviada.' };
      const chave = `${numero}:${modo}`;
      const existente = emAndamento.get(chave);
      if (existente) return existente;
      const trabalho = (async (): Promise<ResultadoConexaoHarness> => {
        try {
          if (await consultar(telefone)) return { status: 'conectado' };
          const criada = await requisitar('/instance/create', { instanceName: nome(telefone), integration: 'WHATSAPP-BAILEYS', qrcode: false, syncFullHistory: false });
          if (!criada.ok && ![403, 409].includes(criada.status)) return { status: 'erro', detalhe: `Não foi possível preparar a instância de teste (HTTP ${criada.status}).` };
          const r = await requisitar(`/instance/connect/${nome(telefone)}${modo === 'codigo' ? `?number=${numero}` : ''}`);
          if (!r.ok) return { status: 'erro', detalhe: `Evolution não gerou o pareamento (HTTP ${r.status}).` };
          if (r.dados.instance?.state === 'open') return { status: 'conectado' };
          if (modo === 'codigo' && typeof r.dados.pairingCode === 'string' && /^[A-Z0-9-]{8,12}$/i.test(r.dados.pairingCode)) return { status: 'codigo', codigo: r.dados.pairingCode };
          const qr = r.dados.base64 || r.dados.qrcode?.base64;
          if (modo === 'qr' && typeof qr === 'string' && cfg.capturarQr) return { status: 'qr', printBase64: await cfg.capturarQr(qr) };
          return { status: 'erro', detalhe: 'Evolution ainda não devolveu o pareamento. Nenhuma conexão foi confirmada.' };
        } catch { return { status: 'erro', detalhe: 'Não foi possível obter o pareamento agora. Nenhuma conexão foi confirmada.' }; }
      })();
      emAndamento.set(chave, trabalho);
      try { return await trabalho; } finally { emAndamento.delete(chave); }
    }
  };
}
