/**
 * Memória de longo prazo sobre a PESSOA (como fala, o que pesa, combinados). O Planner PROPÕE operações; o código aplica.
 * Privacidade (regras aprovadas pelo Allan): nada de dado de paciente, CPF/CNPJ, certificado, senha, dado fiscal ou diagnóstico.
 * Quem julga o que é sensível é o modelo (tipo 'sensivel'); o código só o mantém FORA do contexto por padrão.
 * Única trava de formato: 11 ou mais dígitos no texto (documento, telefone) é recusado. Dado real de paciente não entra nesta fase.
 */
import { z } from 'zod';

export const TIPOS_FATO = ['fala', 'importa', 'combinado', 'sensivel'] as const;

export const FatoPessoaSchema = z.object({
  id: z.string().min(1),
  texto: z.string().min(1),
  tipo: z.enum(TIPOS_FATO),
  criado_em: z.string(),
  atualizado_em: z.string()
});
export type FatoPessoa = z.infer<typeof FatoPessoaSchema>;

export const OperacaoMemoriaSchema = z.object({
  op: z.enum(['adicionar', 'atualizar', 'esquecer']),
  id: z.string().nullable().default(null),
  texto: z.string().nullable().default(null),
  tipo: z.enum(TIPOS_FATO).nullable().default(null)
});
export type OperacaoMemoria = z.infer<typeof OperacaoMemoriaSchema>;

const MAX_FATOS = 30;
const MAX_TEXTO = 200;
const CONTEXTO_MAX = 12;
const temDocumento = (t: string) => t.replace(/\D/g, '').length >= 11;

export function aplicarOperacoesMemoria(atual: readonly FatoPessoa[], ops: readonly OperacaoMemoria[], agoraIso: string, novoId: () => string) {
  let lista = atual.map(f => ({ ...f }));
  const rejeitadas: Array<{ op: OperacaoMemoria['op']; motivo: string }> = [];
  for (const o of ops) {
    if (o.op === 'esquecer') {
      if (!lista.some(f => f.id === o.id)) { rejeitadas.push({ op: o.op, motivo: 'id inexistente' }); continue; }
      lista = lista.filter(f => f.id !== o.id);
      continue;
    }
    const texto = (o.texto ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXTO);
    if (!texto) { rejeitadas.push({ op: o.op, motivo: 'texto vazio' }); continue; }
    if (temDocumento(texto)) { rejeitadas.push({ op: o.op, motivo: 'documento numerico' }); continue; }
    if (o.op === 'adicionar') {
      lista.push({ id: novoId(), texto, tipo: o.tipo ?? 'fala', criado_em: agoraIso, atualizado_em: agoraIso });
    } else {
      const alvo = lista.find(f => f.id === o.id);
      if (!alvo) { rejeitadas.push({ op: o.op, motivo: 'id inexistente' }); continue; }
      alvo.texto = texto; alvo.tipo = o.tipo ?? alvo.tipo; alvo.atualizado_em = agoraIso;
    }
  }
  return { lista: lista.slice(-MAX_FATOS), rejeitadas };
}

/** Contexto para o modelo: sensível fica de fora por padrão; só os mais recentes. */
export function memoriaParaContexto(lista: readonly FatoPessoa[], incluirSensivel = false) {
  return lista.filter(f => incluirSensivel || f.tipo !== 'sensivel').slice(-CONTEXTO_MAX).map(f => ({ id: f.id, texto: f.texto, tipo: f.tipo }));
}

/** Para o Studio: só contagem por tipo, nunca o texto. */
export function resumoMemoria(lista: readonly FatoPessoa[]) {
  return Object.fromEntries(TIPOS_FATO.map(t => [t, lista.filter(f => f.tipo === t).length]));
}
