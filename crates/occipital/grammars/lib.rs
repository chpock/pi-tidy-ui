//! Offline grammar preparation. Only the host-side compiler needs Syntect's YAML loader.
mod prepare;
pub use prepare::{build_inputs, prepare};

#[cfg(feature = "compiler")]
mod compiler;
#[cfg(feature = "compiler")]
mod review;
#[cfg(feature = "compiler")]
pub use review::maintain;
#[cfg(feature = "compiler")]
#[path = "../vocabulary_build.rs"]
mod vocabulary_build;

#[cfg(feature = "compiler")]
pub use compiler::{compile, Compiled, DUMP};
#[cfg(feature = "compiler")]
pub use vocabulary_build::{asset_fingerprint, fingerprint, ASSET_REVISION, SCHEMA};
