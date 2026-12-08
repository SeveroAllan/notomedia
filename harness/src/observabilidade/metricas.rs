//! Métricas por etapa (seções 13 e 18): recebimento, espera_buffer, compreensão, chat, envio.

use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum EtapaMetrica {
    Recebimento,
    EsperaBuffer,
    Compreensao,
    Chat,
    Envio,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ResumoPercentis {
    pub amostras: usize,
    pub p50_ms: u64,
    pub p95_ms: u64,
}

#[derive(Default)]
pub struct ColetorMetricas {
    latencias: HashMap<EtapaMetrica, Vec<u64>>,
}

impl ColetorMetricas {
    pub fn registrar(&mut self, etapa: EtapaMetrica, duracao_ms: u64) {
        self.latencias.entry(etapa).or_default().push(duracao_ms);
    }

    pub fn percentis(&self, etapa: EtapaMetrica) -> Option<ResumoPercentis> {
        let mut valores = self.latencias.get(&etapa)?.clone();
        if valores.is_empty() {
            return None;
        }
        valores.sort_unstable();
        let n = valores.len();
        let idx = |p: usize| ((n - 1) * p) / 100;
        Some(ResumoPercentis {
            amostras: n,
            p50_ms: valores[idx(50)],
            p95_ms: valores[idx(95)],
        })
    }
}

/// Estima o custo em USD por chamada com base no modelo e contagem de tokens.
pub fn estimar_custo_usd(modelo: &str, tokens_in: i32, tokens_out: i32) -> f64 {
    let m = modelo.to_lowercase();
    let (preco_in_1m, preco_out_1m) = if m.contains("gpt-4o-mini") {
        (0.15, 0.60)
    } else if m.contains("gpt-4o") {
        (2.50, 10.00)
    } else if m.contains("llama") || m.contains("nvidia") {
        (0.20, 0.20)
    } else {
        (0.50, 1.50)
    };
    let c_in = (tokens_in.max(0) as f64 / 1_000_000.0) * preco_in_1m;
    let c_out = (tokens_out.max(0) as f64 / 1_000_000.0) * preco_out_1m;
    ((c_in + c_out) * 1_000_000.0).round() / 1_000_000.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calcula_p50_e_p95_por_etapa() {
        let mut c = ColetorMetricas::default();
        for ms in 1..=100 {
            c.registrar(EtapaMetrica::Chat, ms * 10);
        }
        let r = c.percentis(EtapaMetrica::Chat).unwrap();
        assert_eq!(r.amostras, 100);
        assert_eq!(r.p50_ms, 500);
        assert_eq!(r.p95_ms, 950);
    }

    #[test]
    fn estima_custo_usd_por_modelo() {
        let custo = estimar_custo_usd("gpt-4o-mini", 1_000_000, 1_000_000);
        assert!((custo - 0.75).abs() < 1e-6);
    }
}
