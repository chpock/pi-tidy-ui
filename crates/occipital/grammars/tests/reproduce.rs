#![cfg(feature = "compiler")]

use occipital_grammars::DUMP;
use std::fs;
use std::path::Path;
use std::process::Command;

#[test]
fn compare_an_existing_artifact_not_the_file_about_to_be_written() -> std::io::Result<()> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let tmp = std::env::temp_dir().join(format!("grammar-reproduce-{}", std::process::id()));
    fs::create_dir(&tmp)?;
    let reproduce = |out: &Path, actual: Option<&Path>| {
        Command::new(env!("CARGO_BIN_EXE_grammar-maintain"))
            .arg("reproduce")
            .arg(&root)
            .arg(out)
            .args(actual)
            .output()
    };
    let missing = tmp.join("missing");
    let circular = reproduce(&missing, Some(&missing.join(DUMP)))?;
    assert!(!circular.status.success());
    assert!(String::from_utf8_lossy(&circular.stderr).contains("read actual dump"));
    assert!(!missing.exists());

    let stock = tmp.join("reviewed");
    let artifact = stock.join(DUMP);
    let generated = reproduce(&stock, None)?;
    assert!(
        generated.status.success(),
        "{}",
        String::from_utf8_lossy(&generated.stderr)
    );
    #[cfg(unix)]
    {
        let alias = tmp.join("alias");
        std::os::unix::fs::symlink(&artifact, &alias)?;
        let out = tmp.join("linked");
        let linked = reproduce(&out, Some(&alias))?;
        assert!(!linked.status.success());
        assert!(String::from_utf8_lossy(&linked.stderr).contains("regular file"));
        assert!(!out.exists());
        assert_eq!(fs::read_link(alias)?, artifact);
    }
    let mut bytes = fs::read(&artifact)?;
    bytes[0] ^= 1;
    fs::write(&artifact, &bytes)?;
    let bad = tmp.join("corrupted");
    let failure = reproduce(&bad, Some(&artifact))?;
    assert!(!failure.status.success());
    assert!(String::from_utf8_lossy(&failure.stderr).contains("actual grammar dump differs"));
    assert!(!bad.join(DUMP).exists());
    assert!(fs::read(&artifact)? == bytes);
    bytes[0] ^= 1;
    fs::write(&artifact, &bytes)?;
    let valid = tmp.join("valid");
    let saved = reproduce(&valid, Some(&artifact))?;
    assert!(
        saved.status.success(),
        "{}",
        String::from_utf8_lossy(&saved.stderr)
    );
    assert!(fs::read(valid.join(DUMP))? == bytes);
    fs::remove_dir_all(tmp)
}
