use occipital_grammars::{asset_fingerprint, build_inputs, compile, fingerprint, ASSET_REVISION};
use std::fmt::Write;
use std::path::{Path, PathBuf};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    for path in [
        "build.rs",
        "vocabulary_build.rs",
        "Cargo.toml",
        "../../Cargo.lock",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let root = Path::new("../..");
    let out = PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    // Cargo preserves OUT_DIR across builds, even after failure. Only discard
    // our own staging tree: the compiler requires a fresh directory.
    let stage = out.join("grammars");
    if stage.try_exists()? {
        std::fs::remove_dir_all(&stage)?;
    }
    let names = compile(root, &stage)?.names;
    for input in build_inputs(root)? {
        println!("cargo:rerun-if-changed={}", root.join(input).display());
    }
    let mut generated = format!(
        "pub const ASSET_REVISION: &str = {:?};\npub const ASSET_FINGERPRINT: &str = {:?};\npub const FINGERPRINT: &str = {:?};\npub const SCOPE_COUNT: usize = {};\nstatic NAMES: &[&str] = &[\n",
        ASSET_REVISION,
        asset_fingerprint(ASSET_REVISION),
        fingerprint(ASSET_REVISION, &names),
        names.len(),
    );
    for name in names {
        writeln!(generated, "{name:?},").unwrap();
    }
    generated.push_str("];\n");
    std::fs::write(out.join("vocabulary.rs"), generated)?;
    Ok(())
}
