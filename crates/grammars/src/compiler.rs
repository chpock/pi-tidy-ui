use crate::prepare::{digest, staged, Output, Recipe, Result};
use crate::vocabulary_build;
use std::fs;
use std::io::Write;
use std::path::Path;
use syntect::dumps::{dump_to_uncompressed_file, from_uncompressed_data};
use syntect::parsing::{SyntaxDefinition, SyntaxSet, SyntaxSetBuilder};

// Independent stock reference from the locked two-face 0.5.2+bat-0.26.1
// extra_newlines payload. Never refresh it from a locally edited recipe.
const STOCK_LENGTH: usize = 983684;
const STOCK_SHA256: &str = "7b567f54cf1b4b33abb7b64258647c256f99043c4bee6804b38f9ef612d0110a";
pub const DUMP: &str = "grammars.dump";

/// The vocabulary and routing data come from the reload of the emitted bytes.
pub struct Compiled {
    pub set: SyntaxSet,
    pub names: Vec<String>,
    pub sha256: String,
    pub length: usize,
}

impl Compiled {
    pub(crate) fn facts(&self) -> Result<Output> {
        let rows: Vec<_> = self
            .set
            .syntaxes()
            .iter()
            .map(|s| {
                (
                    &s.name,
                    s.scope.build_string(),
                    &s.file_extensions,
                    s.hidden,
                    &s.first_line_match,
                )
            })
            .collect();
        let revision = vocabulary_build::ASSET_REVISION;
        Ok(Output {
            length: self.length,
            sha256: self.sha256.clone(),
            syntaxes: rows.len(),
            inventory: digest(&serde_json::to_vec(&rows)?),
            names: self.names.len(),
            asset: vocabulary_build::asset_fingerprint(revision),
            vocabulary: vocabulary_build::fingerprint(revision, &self.names),
        })
    }
}

pub(crate) fn link(stage: &Path, paths: &[String], upstream: bool) -> Result<(Compiled, Vec<u8>)> {
    let mut builder = SyntaxSetBuilder::new();
    builder.add_plain_text_syntax();
    for path in paths {
        let source = fs::read_to_string(stage.join(path))?;
        let fallback = Path::new(path).file_stem().and_then(|s| s.to_str());
        let definition = SyntaxDefinition::load_from_str(&source, true, fallback)
            .map_err(|e| format!("load grammar {path}: {e}"))?;
        builder.add(definition);
    }
    // A fresh builder for the entire layer is essential: an embedded grammar
    // can move a referenced context even when the host source did not change.
    let linked = builder.build();
    let temporary = stage.join("pending.dump");
    dump_to_uncompressed_file(&linked, &temporary)?;
    let bytes = fs::read(&temporary)?;
    fs::remove_file(temporary)?;
    let sha256 = digest(&bytes);
    if upstream && (bytes.len() != STOCK_LENGTH || sha256 != STOCK_SHA256) {
        return Err(format!("upstream grammar mismatch: got {} bytes, SHA-256 {sha256}; expected {STOCK_LENGTH} bytes, SHA-256 {STOCK_SHA256}; check pinned sources, compatibility patches and compiler", bytes.len()).into());
    }
    let set: SyntaxSet = from_uncompressed_data(&bytes)?;
    let unresolved = set.find_unlinked_contexts();
    if !unresolved.is_empty() {
        return Err(format!("unresolved grammar contexts: {unresolved:?}").into());
    }
    // Lazy context data is not decoded by the outer deserializer. Exercise all
    // definitions and linked references with the same traversal used at build time.
    let names = vocabulary_build::extract(&set);
    let length = bytes.len();
    Ok((
        Compiled {
            set,
            names,
            sha256,
            length,
        },
        bytes,
    ))
}

/// Materialize verified project inputs in a new directory below an existing
/// build or check root. Consume `output/DUMP` only after this function succeeds.
pub fn compile(root: &Path, output: &Path) -> Result<Compiled> {
    let mut recipe = Recipe::load(root)?;
    let (compiled, bytes) = staged(root, output, &mut recipe, false, link)?;
    recipe.check_output(&compiled.facts()?)?;
    fs::File::create_new(output.join(DUMP))?.write_all(&bytes)?;
    Ok(compiled)
}
