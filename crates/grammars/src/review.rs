use crate::compiler::{link, Compiled, DUMP};
use crate::prepare::{digest, staged, Recipe, Result};
use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::path::Path;
use syntect::parsing::syntax_definition::Pattern;

// Generated owner context names can shift when an unrelated rule is inserted.
// Count the serialized, unresolved destinations within each grammar instead.
fn unresolved(grammar: &Compiled) -> Result<BTreeMap<String, i64>> {
    let mut counts = BTreeMap::new();
    for syntax in grammar.set.clone().into_builder().syntaxes() {
        for context in syntax.contexts.values() {
            for pattern in &context.patterns {
                if let Pattern::Include(target) = pattern {
                    if target.resolve(&grammar.set).is_err() {
                        let key = serde_json::to_string(&(
                            &syntax.name,
                            syntax.scope.build_string(),
                            target,
                        ))?;
                        *counts.entry(key).or_default() += 1;
                    }
                }
            }
        }
    }
    Ok(counts)
}

/// Internal package command. Only an explicit checkout draft has fresh Git
/// records. Reproduction uses the reviewed recipe and the build's strict checks.
#[doc(hidden)]
pub fn maintain(
    root: &Path,
    out: &Path,
    records: Option<impl Read>,
    actual: Option<&Path>,
) -> Result<()> {
    // Read an independent artifact before creating anything under OUT, even if
    // ACTUAL names the path where this run would create its own dump.
    let supplied = if let Some(path) = actual {
        let name = path.display();
        let hint = |e| format!("read actual dump {name}: {e}; supply an existing regular file");
        if !fs::symlink_metadata(path).map_err(hint)?.is_file() {
            return Err(format!("read actual dump {name}: supply a regular file, not a link, directory or special file").into());
        }
        Some(fs::read(path).map_err(hint)?)
    } else {
        None
    };
    let mut recipe = Recipe::load(root)?;
    let draft = records.is_some();
    if let Some(inputs) = records {
        recipe.refresh(serde_json::from_reader(inputs)?)?;
    }
    let mut delta = BTreeMap::new();
    let mut stock_count: i64 = 0;
    let mut local = false;
    let out = std::env::current_dir()?.join(out);
    let parent = out.parent().ok_or("missing output parent")?;
    let resolved = parent.canonicalize().map_err(|error| {
        format!(
            "resolve output parent {}: {error}; choose an existing parent directory outside the project",
            parent.display()
        )
    })?;
    if resolved.starts_with(root.canonicalize()?) {
        return Err("choose a fresh maintenance output outside the project".into());
    }
    let (linked, bytes) = staged(root, &out, &mut recipe, draft, |stage, paths, upstream| {
        let result = link(stage, paths, upstream)?;
        if upstream {
            delta = unresolved(&result.0)?;
            stock_count = delta.values().sum();
        } else {
            local = true;
            for (key, count) in unresolved(&result.0)? {
                *delta.entry(key).or_default() -= count;
            }
        }
        Ok(result)
    })?;
    let facts = linked.facts()?;
    if draft {
        recipe.seal(facts)?;
    } else {
        recipe.check_output(&facts)?;
    }
    if let Some(existing) = supplied {
        if existing != bytes {
            return Err(format!("actual grammar dump differs: got {} bytes, SHA-256 {}; reproduced {} bytes, SHA-256 {}; restore the reviewed dump or rebuild it", existing.len(), digest(&existing), bytes.len(), linked.sha256).into());
        }
    }
    if !local {
        delta.clear();
    }
    fs::File::create_new(out.join(DUMP))?.write_all(&bytes)?;
    fs::File::create_new(out.join("recipe.json"))?.write_all(recipe.document()?.as_bytes())?;
    let outcome = if draft {
        "draft: candidate only"
    } else {
        "reproduce: reviewed output matched"
    };
    println!(
        "grammar-maintain {outcome}; pins: rust-toolchain.toml and crates/grammars/Cargo.lock"
    );
    if actual.is_some() {
        println!("Actual dump matches every reproduced byte");
    }
    recipe.report()?;
    println!(
        "{}; {}",
        crate::vocabulary_build::ASSET_REVISION,
        crate::vocabulary_build::SCHEMA
    );
    println!(
        "Verified stock: {} unresolved includes; changes by grammar, scope and target:",
        stock_count
    );
    for (key, removed) in delta {
        if removed != 0 {
            println!("{:+} {key}", -removed);
        }
    }
    if draft {
        println!("Draft only: review source, include differences, parse regressions and asset revision before replacing recipe.json and reproducing from scratch.");
    }
    Ok(())
}
