//! Outbox para avisos proativos (seção 14):
//! - Deduplicação por `dedup_key`.
//! - Janela de horário permitida (evita mandar aviso proativo de madrugada).
//! - Agrupamento de múltiplos avisos pendentes do mesmo assinante.
//! - Atraso variável para reduzir risco de bloqueio do número.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Timelike, Utc};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemOutbox {
    pub assinante_id: Uuid,
    pub dedup_key: String,
    pub texto: String,
    pub enviar_apos: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy)]
pub struct JanelaHorario {
    pub hora_inicio: u32,
    pub hora_fim: u32,
}

impl Default for JanelaHorario {
    fn default() -> Self {
        Self {
            hora_inicio: 8,
            hora_fim: 20,
        }
    }
}

pub fn dentro_da_janela(agora: DateTime<Utc>, janela: JanelaHorario) -> bool {
    let h = agora.hour();
    h >= janela.hora_inicio && h < janela.hora_fim
}

#[derive(Default)]
pub struct FilaOutbox {
    dedup: HashSet<String>,
    itens: Vec<ItemOutbox>,
}

impl FilaOutbox {
    pub fn enfileirar(&mut self, item: ItemOutbox) -> bool {
        if !self.dedup.insert(item.dedup_key.clone()) {
            return false;
        }
        self.itens.push(item);
        true
    }

    /// Drena avisos prontos dentro da janela de horário, agrupando por assinante.
    pub fn drenar_agrupados(
        &mut self,
        agora: DateTime<Utc>,
        janela: JanelaHorario,
    ) -> HashMap<Uuid, String> {
        if !dentro_da_janela(agora, janela) {
            return HashMap::new();
        }
        let mut prontos = Vec::new();
        let mut restantes = Vec::new();
        for item in self.itens.drain(..) {
            if item.enviar_apos <= agora {
                prontos.push(item);
            } else {
                restantes.push(item);
            }
        }
        self.itens = restantes;

        let mut agrupados: HashMap<Uuid, Vec<String>> = HashMap::new();
        for item in prontos {
            agrupados.entry(item.assinante_id).or_default().push(item.texto);
        }
        agrupados
            .into_iter()
            .map(|(id, partes)| (id, partes.join("\n\n")))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn deduplica_respeita_janela_e_agrupa_por_assinante() {
        let mut fila = FilaOutbox::default();
        let a1 = Uuid::new_v4();
        let madrugada = Utc.with_ymd_and_hms(2026, 12, 6, 3, 0, 0).unwrap();
        let manha = Utc.with_ymd_and_hms(2026, 12, 6, 10, 0, 0).unwrap();

        assert!(fila.enfileirar(ItemOutbox {
            assinante_id: a1,
            dedup_key: "aviso-1".into(),
            texto: "Emiti a nota da Maria.".into(),
            enviar_apos: madrugada,
        }));
        assert!(!fila.enfileirar(ItemOutbox {
            assinante_id: a1,
            dedup_key: "aviso-1".into(),
            texto: "Duplicado".into(),
            enviar_apos: madrugada,
        }));
        assert!(fila.enfileirar(ItemOutbox {
            assinante_id: a1,
            dedup_key: "aviso-2".into(),
            texto: "Emiti a nota da Joana.".into(),
            enviar_apos: madrugada,
        }));

        assert!(fila.drenar_agrupados(madrugada, JanelaHorario::default()).is_empty());
        let envios = fila.drenar_agrupados(manha, JanelaHorario::default());
        assert_eq!(envios.len(), 1);
        assert!(envios[&a1].contains("Maria") && envios[&a1].contains("Joana"));
    }
}
