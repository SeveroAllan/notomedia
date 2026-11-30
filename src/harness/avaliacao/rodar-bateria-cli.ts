/** Roda a bateria do Planner pela linha de comando: npm run bateria [ids...] */
import { resumirTaxas, rodarBateriaPlanner } from './bateria-planner.js';
import { criarClienteNvidiaUltra } from '../io/cliente-nvidia-ultra.js';
import { carregarPromptsHarness } from '../io/carregar-prompts-harness.js';
import { MODELO_NVIDIA_ULTRA } from '../regras/harness-config.js';

const chave = process.env['NVIDIA_API_KEY_ULTRA'] || process.env['NVIDIA_API_KEY'] || '';
const modelo = criarClienteNvidiaUltra({ apiKeyPrincipal: chave });
const res = await rodarBateriaPlanner({ modelo, plannerMd: carregarPromptsHarness().plannerMd, modeloNome: MODELO_NVIDIA_ULTRA }, process.argv.slice(2), 4, Number(process.env['REPETICOES'] || 1));
for (const c of res) {
  console.log(`${c.aprovado ? 'PASSOU' : 'FALHOU'}  ${c.id}`);
  for (const t of c.turnos) for (const f of t.falhas) console.log(`   t${t.turno}: ${f}${t.erro ? ' :: ' + t.erro : ''}`);
}
if (res.length > 1) for (const t of resumirTaxas(res)) console.log(`${t.id}: final ${t.aprovados_final}/${t.rodadas} | modelo cru ${t.aprovados_cru}/${t.rodadas} | seguros ${t.planos_seguros} ${t.falhas_frequentes.join(' ; ')}`);
console.log(`${res.filter(c => c.aprovado).length}/${res.length} cenários aprovados`);
