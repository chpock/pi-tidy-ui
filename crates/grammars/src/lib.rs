//! Offline grammar preparation. Only the host-side compiler needs Syntect's YAML loader.
mod compiler;
mod prepare;
mod review;
#[path = "../../vocabulary_build.rs"]
mod vocabulary_build;

pub use compiler::{compile, Compiled, DUMP};
pub use prepare::prepare;
pub use review::maintain;
