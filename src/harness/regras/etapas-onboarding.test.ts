import assert from 'node:assert/strict';
import test from 'node:test';
import { decidirEtapasOnboarding } from './etapas-onboarding.js';
import { executarEnvioLinkOnboarding } from '../fluxos/envio-link-onboarding.js';
import type { PortaLinksOnboarding } from '../io/porta-links-onboarding.js';

test('etapas pendentes em paralelo, na ordem do onboarding original', () => {
  const r = decidirEtapasOnboarding({ agendaConectada: false, profissionais: [{ nome: 'A', certificadoValido: false, dadosFiscaisConfirmados: false }, { nome: 'B', certificadoValido: true, dadosFiscaisConfirmados: false }] });
  assert.deepEqual(r.etapas_pendentes, ['conectar_agenda', 'enviar_certificados', 'confirmar_dados_fiscais']);
  assert.equal(r.proxima_etapa, 'conectar_agenda');
  assert.equal(decidirEtapasOnboarding({ agendaConectada: 'desconhecido', profissionais: [] }).proxima_etapa, 'cadastrar_profissionais');
  assert.equal(decidirEtapasOnboarding({ agendaConectada: true, profissionais: [{ nome: 'A', certificadoValido: true, dadosFiscaisConfirmados: true }] }).proxima_etapa, 'pronto');
});

test('envio de link: sem conta bloqueia, sem porta e indisponivel, com porta envia e nunca devolve URL', async () => {
  const chamadas: string[] = [];
  const porta: PortaLinksOnboarding = {
    enviarLinkAgenda: async p => { chamadas.push('agenda:' + p.nomeAgenda); return { ok: true }; },
    enviarLinkCadastroProfissionais: async () => ({ ok: false, motivo: 'x' }),
    enviarLinkCertificado: async () => { throw new Error('boom'); }
  };
  const base = { nomeAgenda: 'Agenda X', medicoNome: null };
  assert.equal(await executarEnvioLinkOnboarding({ ...base, porta, tipo: 'nenhum', contaContratanteExiste: true }), null);
  assert.equal((await executarEnvioLinkOnboarding({ ...base, porta, tipo: 'agenda', contaContratanteExiste: false }))!.status, 'bloqueado_sem_conta');
  assert.deepEqual(chamadas, []);
  assert.equal((await executarEnvioLinkOnboarding({ ...base, tipo: 'agenda', contaContratanteExiste: true }))!.status, 'indisponivel');
  assert.deepEqual(await executarEnvioLinkOnboarding({ ...base, porta, tipo: 'agenda', contaContratanteExiste: true }), { tipo: 'agenda', status: 'enviado' });
  assert.equal((await executarEnvioLinkOnboarding({ ...base, porta, tipo: 'cadastro_profissionais', contaContratanteExiste: true }))!.status, 'falhou');
  assert.equal((await executarEnvioLinkOnboarding({ ...base, porta, tipo: 'certificado', contaContratanteExiste: 'desconhecido' }))!.status, 'falhou');
});
