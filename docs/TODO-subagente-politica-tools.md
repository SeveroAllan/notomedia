# TODO (registrado, aplicar depois): política do subagente e das tools

Decisão do Allan (30/11/2026 07:44). Ainda NÃO implementado; fica aqui como contrato para a próxima rodada.

1. **Leitura livre.** O subagente pode usar qualquer tool de leitura sem pedir liberação.
2. **Escrita e execução só liberadas pelo Planner.** Tools de `escrever`/`executar`/`excluir` só rodam se o Planner as liberou na subtarefa (`tools_solicitadas` + `permissoes`). Sem troca de tool no meio da execução.
3. **Limites.** Teto de tentativas (`max_tentativas`) e teto de custo por subtarefa e por turno. Estourou o limite, para e reporta.
4. **Desvios registrados.** Toda tentativa de usar tool fora do liberado é bloqueada e registrada (etapa no Studio e log).
5. **Validador confere a rubrica.** Nada é entregue sem o Validador aprovar os itens obrigatórios da rubrica.
6. **Nunca contornar com atalho** que mexa em parâmetro fiscal ou fabrique dado (valor, alíquota, CPF, série, número de DPS). Faltou dado: a tarefa é descobrir o dado ou perguntar, nunca presumir.
