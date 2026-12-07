//! Plano de execução assíncrono: planejador, orquestrador, executores e validadores.
//! Nunca fala diretamente com o usuário — comunica-se apenas via tabela `resultados`.

pub mod orquestrador;
pub mod planejador;
