use super::*;
use syntect::parsing::{ParseState, ScopeStack, SyntaxSet};

const RUST: &str = "syntaxes/01_Packages/Rust/Rust.sublime-syntax";
const LOCAL: &str = "patches/001-probe.patch";
const PROBE: &str = "variable.other.probe-a.rust";

// Putting the new context before Rust's entry contexts in name order shifts
// the target of Markdown's external reference as well as Rust's own includes.
const PATCH: &str = "\
--- syntaxes/01_Packages/Rust/Rust.sublime-syntax
+++ syntaxes/01_Packages/Rust/Rust.sublime-syntax
@@ -14,3 +14,7 @@
 contexts:
+  00-local-probe:
+    - match: PRIVATE_MARKER_1
+      scope: variable.other.probe-a.rust
   main:
+    - include: 00-local-probe
     - include: statements
";

fn check(set: &SyntaxSet, extension: &str, leaf: &str) -> Result<()> {
    let code = "  PRIVATE_MARKER_1\ntrue\n";
    let (text, prefix) = if extension == "rs" {
        (code.to_owned(), "source.rust")
    } else {
        (format!("```rust\n{code}```\n\nOutside"),
         "text.html.markdown meta.paragraph.markdown markup.raw.code-fence.rust.markdown-gfm source.rust")
    };
    let syntax = set.find_syntax_by_extension(extension).unwrap();
    let mut parser = ParseState::new(syntax);
    let mut stack = ScopeStack::new();
    let mut coverage = Vec::new();
    // Syntect can split or merge runs even when every byte has the right stack.
    for line in text.split_inclusive('\n') {
        let mut start = 0;
        for (end, op) in parser.parse_line(line, set)? {
            coverage.extend(std::iter::repeat_n(stack.to_string(), end - start));
            stack.apply(&op)?;
            start = end;
        }
        coverage.extend(std::iter::repeat_n(stack.to_string(), line.len() - start));
    }
    let assert_scope = |token: &str, expected: &str| {
        let start = text.find(token).unwrap();
        for (offset, actual) in coverage[start..start + token.len()].iter().enumerate() {
            assert_eq!(
                actual.trim_end(),
                expected,
                "{extension} {token} byte {}",
                start + offset
            );
        }
    };
    assert_scope("true", &format!("{prefix} constant.language.rust"));
    if extension == "md" {
        assert_scope("Outside", "text.html.markdown meta.paragraph.markdown");
    }
    assert_scope("PRIVATE_MARKER_1", &format!("{prefix} {leaf}"));
    Ok(())
}

#[test]
fn local_context_relinks_rust_and_markdown_from_verified_sources() -> Result<()> {
    let project = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let tmp = std::env::temp_dir().join(format!("grammars-{}", std::process::id()));
    fs::create_dir(&tmp)?;
    // Project just the upstream layers, even if the maintainer's recipe already
    // has local patches. The probe is the only local rule in this test.
    let root = tmp.join("project");
    let mut recipe: Recipe = serde_json::from_slice(include_bytes!("../recipe.json"))?;
    recipe
        .inputs
        .retain(|(path, _, _)| !path.starts_with("patches/"));
    recipe
        .patches
        .retain(|(path, _)| !path.starts_with("patches/"));
    for (input, _, _) in &recipe.inputs {
        let name = source_path(input);
        let source = checked_path(&project, &name)?;
        let path = root.join(&name);
        fs::create_dir_all(path.parent().unwrap())?;
        fs::copy(source, path)?;
    }
    // Cargo's default output lives inside this crate, not among the patch inputs.
    let generated = root.join(source_path("target/debug"));
    fs::create_dir_all(&generated)?;
    fs::write(generated.join("generated.patch"), "not a source patch")?;
    // The checked-in output may already describe local edits. Derive both
    // private expectations from their own inputs, then replay them strictly.
    let draft = |recipe: &Recipe, directory: &str| -> Result<()> {
        let reviewed = root.join(source_path("recipe.json"));
        fs::write(&reviewed, recipe.document()?)?;
        let records = serde_json::to_vec(&serde_json::json!({
            "bat": recipe.bat, "modules": recipe.modules, "inputs": recipe.inputs,
        }))?;
        let out = tmp.join(directory);
        crate::maintain(&root, &out, Some(records.as_slice()), None)?;
        fs::copy(out.join("recipe.json"), reviewed)?;
        Ok(())
    };
    draft(&recipe, "stock-draft")?;
    // A nested target directory is still part of the source inventory.
    let extra = "compat/target/unlisted.patch";
    let unlisted = root.join(source_path(extra));
    fs::create_dir(unlisted.parent().unwrap())?;
    fs::write(&unlisted, PATCH)?;
    let Err(error) = crate::prepare(&root, &tmp.join("unlisted")) else {
        panic!("accepted an undeclared patch under compat/target");
    };
    let message = error.to_string();
    assert!(
        message.contains("grammar input inventory mismatch") && message.contains(extra),
        "{message}"
    );
    fs::remove_file(unlisted)?;
    // Re-adding the probe to the inherited recipe could simply restore the
    // maintainer's already reviewed result. Mutate the verified stock instead.
    let mut recipe = Recipe::load(&root)?;
    let verify = |output: &Path, leaf: &str| -> Result<()> {
        let compiled = crate::compile(&root, output)?;
        let saved: SyntaxSet =
            syntect::dumps::from_uncompressed_dump_file(output.join(crate::DUMP))?;
        for extension in ["rs", "md"] {
            check(&saved, extension, leaf)?;
        }
        assert_eq!(compiled.names.iter().any(|n| n == PROBE), leaf == PROBE);
        Ok(())
    };
    let stock = tmp.join("stock");
    verify(&stock, "constant.other.rust")?;
    let patch = root.join(source_path(LOCAL));
    fs::create_dir(patch.parent().unwrap())?;
    fs::write(&patch, PATCH)?;
    let blob = Command::new("git")
        .args(["hash-object", "--no-filters"])
        .arg(&patch)
        .output()?;
    assert!(blob.status.success());
    recipe.inputs.push((
        LOCAL.into(),
        String::from_utf8(blob.stdout)?.trim().into(),
        digest(PATCH.as_bytes()),
    ));
    recipe.patches.push((LOCAL.into(), RUST.into()));
    // Keep the identity valid so only the missing image pair can explain
    // rejection before staging, even if the probe was previously adopted.
    recipe.sha256 = digest(&serde_json::to_vec(&recipe)?);
    fs::write(root.join(source_path("recipe.json")), recipe.document()?)?;
    let stale = tmp.join("stale");
    let error = crate::compile(&root, &stale)
        .err()
        .expect("stale recipe accepted");
    let message = error.to_string();
    assert!(
        message.contains("expected one image pair per patch"),
        "{message}"
    );
    assert!(message.contains("review a new draft"), "{message}");
    assert!(!stale.exists());
    draft(&recipe, "probe-draft")?;
    verify(&tmp.join("changed"), PROBE)?;
    // Rehash a well-formed but incorrect expected result. Comparing only the
    // recipe's internal identity, or only the stock bytes, would accept this.
    let mut wrong = Recipe::load(&root)?;
    wrong.output.length += 1;
    wrong.sha256 = digest(&serde_json::to_vec(&wrong)?);
    fs::write(root.join(source_path("recipe.json")), wrong.document()?)?;
    let refused = tmp.join("wrong-output");
    let error = crate::compile(&root, &refused)
        .err()
        .expect("incorrect output accepted");
    assert!(
        error
            .to_string()
            .contains("reviewed grammar output mismatch"),
        "{error}"
    );
    assert!(!refused.join(crate::DUMP).exists());
    fs::remove_dir_all(tmp)?;
    Ok(())
}
