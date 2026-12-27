use serde::Deserialize;
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};
use std::fmt::Write;
use std::fs;
use std::path::PathBuf;
use syntect::parsing::SyntaxSet;

#[path = "../vocabulary_build.rs"]
mod vocabulary_build;
use vocabulary_build::{asset_fingerprint, extract, fingerprint, ASSET_REVISION};

const RECIPE: &str = "../grammars/recipe.json";
const DUMP: &str = "../../build/grammars/grammars.dump";
const RECOVERY: &str =
    "restore the reviewed recipe and supply its matching dump (locally: make grammars)";

// Source selection, patch order and the syntax inventory belong to the producer.
// The consumer needs the exact payload identity and the facts it derives itself.
#[derive(Deserialize)]
struct Recipe<'a> {
    schema: u32,
    #[serde(borrow)]
    output: &'a RawValue,
}

#[derive(Deserialize)]
struct Output {
    length: usize,
    sha256: String,
    syntaxes: usize,
    names: usize,
    asset: String,
    vocabulary: String,
}

// Serde also accepts positional arrays for structs. Decode each object from
// its original JSON so duplicate fields remain visible to the typed decoder.
fn parse_object<'a, T: Deserialize<'a>>(bytes: &'a [u8], name: &str) -> Result<T, String> {
    if !bytes.trim_ascii_start().starts_with(b"{") {
        return Err(format!("{RECIPE} {name} must be a JSON object; {RECOVERY}"));
    }
    serde_json::from_slice(bytes).map_err(|e| format!("invalid {RECIPE} {name}: {e}; {RECOVERY}"))
}

fn read_input(path: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let error = |e| format!("read {path}: {e}; {RECOVERY}");
    if !fs::symlink_metadata(path).map_err(error)?.is_file() {
        return Err(format!("expected a regular file: {path}; {RECOVERY}").into());
    }
    Ok(fs::read(path).map_err(error)?)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    for path in [
        "build.rs",
        "../vocabulary_build.rs",
        "Cargo.toml",
        "Cargo.lock",
        RECIPE,
        DUMP,
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let source = read_input(RECIPE)?;
    let recipe: Recipe = parse_object(&source, "root")?;
    if recipe.schema != 1 {
        return Err(format!("unsupported {RECIPE} schema {}; {RECOVERY}", recipe.schema).into());
    }
    let expected: Output = parse_object(recipe.output.get().as_bytes(), "output")?;
    let bytes = read_input(DUMP)?;
    if bytes.len() != expected.length {
        return Err(format!("{DUMP} size differs from {RECIPE}; {RECOVERY}").into());
    }
    if format!("{:x}", Sha256::digest(&bytes)) != expected.sha256 {
        return Err(format!("{DUMP} SHA-256 differs from {RECIPE}; {RECOVERY}").into());
    }
    let set: SyntaxSet = syntect::dumps::from_uncompressed_data(&bytes)
        .map_err(|e| format!("decode {DUMP}: {e}; {RECOVERY}"))?;
    let names = extract(&set);
    let asset = asset_fingerprint(ASSET_REVISION);
    let vocabulary = fingerprint(ASSET_REVISION, &names);
    if set.syntaxes().len() != expected.syntaxes
        || names.len() != expected.names
        || asset != expected.asset
        || vocabulary != expected.vocabulary
    {
        return Err(
            format!("{DUMP} counts or fingerprints differ from {RECIPE}; {RECOVERY}").into(),
        );
    }
    let mut generated = format!(
        "pub const ASSET_REVISION: &str = {:?};\npub const ASSET_FINGERPRINT: &str = {:?};\npub const FINGERPRINT: &str = {:?};\npub const SCOPE_COUNT: usize = {};\nstatic NAMES: &[&str] = &[\n",
        ASSET_REVISION,
        asset,
        vocabulary,
        names.len(),
    );
    for name in names {
        writeln!(generated, "{name:?},").unwrap();
    }
    generated.push_str("];\n");
    // Embed the buffer we just checked, not a second read of the external file.
    let out = PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    fs::create_dir_all(out.join("grammars"))?;
    fs::write(out.join("grammars/grammars.dump"), bytes)?;
    fs::write(out.join("vocabulary.rs"), generated)?;
    Ok(())
}
