// Offline source preparation. The checkout and a narrow native snapshot have
// the same relative inputs; neither Git metadata nor a network is needed here.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::env;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

pub(crate) type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const GRAMMARS: &str = "crates/occipital/grammars";
const BAT: &str = "vendor/bat";
const ASSETS: &str = "bat/assets/";
const MARKDOWN: &str = "syntaxes/01_Packages/Markdown/Markdown.sublime-syntax";
const COMPAT: &str = "compat/Markdown.sublime-syntax.patch";

#[derive(Default, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Output {
    pub length: usize,
    pub sha256: String,
    pub syntaxes: usize,
    pub inventory: String,
    pub names: usize,
    pub asset: String,
    pub vocabulary: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Recipe {
    schema: u8,
    bat: String,
    patches: Vec<(String, String)>, // ordered source, target relative to assets/
    modules: Vec<(String, String)>, // bat gitlink, commit (URLs belong to bat)
    inputs: Vec<(String, String, String)>, // logical name, Git blob, byte SHA-256
    images: Vec<(String, String)>,  // before and after each step, in the same order
    #[serde(default)]
    output: Output,
    #[serde(skip_serializing)]
    sha256: String,
}

pub(crate) fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn safe_name(path: &str) -> Result<()> {
    for part in path.split('/') {
        if part.is_empty()
            || part.ends_with(['.', ' '])
            || part.eq_ignore_ascii_case(".git")
            || part.contains(['\\', ':', '*', '?', '"', '<', '>', '|'])
            || part.chars().any(char::is_control)
        {
            return Err(format!("unsafe grammar path: {path:?}").into());
        }
    }
    Ok(())
}

// Keep the recipe independent of the checkout layout. Compare inventories by
// physical path so a copy in the crate cannot satisfy a missing vendor input.
fn source_path(name: &str) -> String {
    match name.strip_prefix("bat/") {
        Some(file) => format!("{BAT}/{file}"),
        None => format!("{GRAMMARS}/{name}"),
    }
}

// Watch the same trees we inventory. The crate's grammar root covers the
// first local patch even before patches/ exists.
const INPUT_DIRS: [&str; 3] = [
    GRAMMARS,
    "vendor/bat/assets/syntaxes",
    "vendor/bat/assets/patches",
];

/// Cargo also needs declared files outside those trees, e.g. bat's notices.
pub fn build_inputs(root: &Path) -> Result<Vec<String>> {
    let mut paths = INPUT_DIRS.map(String::from).to_vec();
    for (name, _, _) in Recipe::load(root)?.inputs {
        let path = source_path(&name);
        if !INPUT_DIRS
            .iter()
            .any(|dir| Path::new(&path).starts_with(dir))
        {
            paths.push(path);
        }
    }
    Ok(paths)
}

fn checked_path(root: &Path, name: &str) -> Result<PathBuf> {
    safe_name(name)?;
    let mut path = root.to_owned();
    for part in name.split('/') {
        path.push(part);
        let ty = fs::symlink_metadata(&path)
            .map_err(|e| format!("check provisioned grammar input {}: {e}", path.display()))?
            .file_type();
        if !ty.is_dir() && !ty.is_file() {
            return Err(format!("unexpected link or special file: {}", path.display()).into());
        }
    }
    Ok(path)
}

fn read(root: &Path, name: &str) -> Result<Vec<u8>> {
    let path = checked_path(root, name)?;
    fs::read(&path).map_err(|e| format!("read {}: {e}", path.display()).into())
}

// A full checkout also contains bat's themes, examples and repository metadata.
// In the fresh result, in contrast, every file must be an expected definition.
fn inventory(root: &Path, dir: &str, staged: bool, names: &mut BTreeSet<String>) -> Result<()> {
    for item in fs::read_dir(root.join(dir))? {
        let item = item?;
        let name = item
            .file_name()
            .into_string()
            .map_err(|_| "non-UTF-8 grammar path")?;
        let path = if dir.is_empty() {
            name.clone()
        } else {
            format!("{dir}/{name}")
        };
        let ty = item.file_type()?;
        let suffix = name.to_ascii_lowercase();
        if ty.is_dir() {
            if staged || name != ".git" {
                inventory(root, &path, staged, names)?;
            }
        } else if !ty.is_file() {
            return Err(format!("unexpected link or special file: {path}").into());
        } else if staged
            || suffix.ends_with(".sublime-syntax")
            || (suffix.ends_with(".patch")
                && !(dir == "vendor/bat/assets/patches" && name.ends_with(".tmTheme.patch")))
        {
            names.insert(path);
        }
    }
    Ok(())
}

#[cfg(feature = "compiler")]
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Checkout {
    bat: String,
    modules: Vec<(String, String)>,
    inputs: Vec<(String, String, String)>,
}

impl Recipe {
    // Authoring derives image pairs, but strict staging must consume exactly
    // one reviewed pair per step after validation, including repeated targets.
    fn patch_steps(
        &mut self,
        draft: bool,
        mut apply_step: impl FnMut(&str, &str, Option<&(String, String)>) -> Result<(String, String)>,
    ) -> Result<()> {
        if draft {
            self.images.clear();
        }
        for (i, (patch, target)) in self.patches.iter().enumerate() {
            let expected = if draft { None } else { Some(&self.images[i]) };
            let images = apply_step(patch, target, expected)?;
            if draft {
                self.images.push(images);
            }
        }
        Ok(())
    }

    pub(crate) fn load(root: &Path) -> Result<Self> {
        if !fs::symlink_metadata(root)?.is_dir() {
            return Err(format!("expected a real project directory: {}", root.display()).into());
        }
        Ok(serde_json::from_slice(&read(
            root,
            &source_path("recipe.json"),
        )?)?)
    }

    #[cfg(feature = "compiler")]
    pub(crate) fn check_output(&self, actual: &Output) -> Result<()> {
        if self.output != *actual {
            return Err(format!("reviewed grammar output mismatch: expected {}, got {}; restore the reviewed inputs or inspect a new draft", serde_json::to_string(&self.output)?, serde_json::to_string(actual)?).into());
        }
        Ok(())
    }

    #[cfg(feature = "compiler")]
    pub(crate) fn refresh(&mut self, checkout: Checkout) -> Result<()> {
        // Only local patch records are disposable at the current upstream pin.
        let fixed = |row: &&(String, String, String)| !row.0.starts_with("patches/");
        if self.bat != checkout.bat
            || self.modules != checkout.modules
            || self
                .inputs
                .iter()
                .filter(fixed)
                .ne(checkout.inputs.iter().filter(fixed))
        {
            return Err("upstream or compatibility inputs differ; restore the reviewed pin, notices and compatibility material".into());
        }
        self.inputs = checkout.inputs;
        Ok(())
    }

    #[cfg(feature = "compiler")]
    pub(crate) fn seal(&mut self, output: Output) -> Result<()> {
        self.output = output;
        self.sha256 = digest(&serde_json::to_vec(self)?);
        self.validate()
    }

    #[cfg(feature = "compiler")]
    pub(crate) fn document(&self) -> Result<String> {
        // Keep one tuple per line so a one-patch review doesn't reflow the inventory.
        let record = serde_json::to_value(self)?;
        let mut text = String::from("{\n");
        for key in [
            "schema", "bat", "patches", "modules", "inputs", "images", "output",
        ] {
            text.push_str(&format!("  \"{key}\": "));
            if let Some(rows) = record[key].as_array() {
                text.push_str("[\n");
                for (i, row) in rows.iter().enumerate() {
                    if i != 0 {
                        text.push_str(",\n");
                    }
                    let fields = row.as_array().ok_or("expected a recipe row")?;
                    text.push_str(&format!(
                        "    [{}]",
                        fields
                            .iter()
                            .map(ToString::to_string)
                            .collect::<Vec<_>>()
                            .join(", ")
                    ));
                }
                text.push_str("\n  ]");
            } else if key == "output" {
                text.push_str(&serde_json::to_string(&self.output)?);
            } else {
                text.push_str(&record[key].to_string());
            }
            text.push_str(",\n");
        }
        text.push_str(&format!("  \"sha256\": \"{}\"\n}}\n", self.sha256));
        Ok(text)
    }

    #[cfg(feature = "compiler")]
    pub(crate) fn report(&self) -> Result<()> {
        println!(
            "bat {}, recipe SHA-256 {}, {} submodules, {} inputs in load order",
            self.bat,
            self.sha256,
            self.modules.len(),
            self.inputs.len()
        );
        println!("linked output: {}", serde_json::to_string(&self.output)?);
        for (patch, target) in &self.patches {
            println!("{patch} -> {target}");
        }
        Ok(())
    }

    fn validate_order(&self) -> Result<()> {
        if self.schema != 1 || self.inputs.is_empty() || self.modules.is_empty() {
            return Err("unsupported or empty grammar recipe".into());
        }
        let mut names = BTreeSet::new();
        let mut previous: Option<&str> = None;
        let mut definitions = BTreeSet::new();
        let mut patches = Vec::new();
        for (name, _, _) in &self.inputs {
            safe_name(name)?;
            if !names.insert(name.to_lowercase()) {
                return Err(format!("duplicate grammar input: {name}").into());
            }
            // Syntect's directory walk sorts by component; '/' is not a byte
            // in a component. Keep the recipe order portable across platforms.
            if previous.is_some_and(|p| p.split('/').cmp(name.split('/')).is_ge()) {
                return Err(format!("wrong grammar input order at {name}").into());
            }
            previous = Some(name);
            if name.ends_with(".patch") || name.starts_with("patches/") {
                let bat = name.starts_with("bat/assets/patches/")
                    && name.ends_with(".sublime-syntax.patch");
                let local = name
                    .strip_prefix("patches/")
                    .and_then(|file| file.strip_suffix(".patch"))
                    .is_some_and(|stem| !stem.is_empty() && !stem.contains('/'));
                if name != COMPAT && !bat && !local {
                    return Err(format!("unexpected patch: {name}").into());
                }
                patches.push(name.as_str());
            } else if name.ends_with(".sublime-syntax") {
                let Some(relative) = name
                    .strip_prefix(ASSETS)
                    .filter(|s| s.starts_with("syntaxes/"))
                else {
                    return Err(format!("unexpected definition: {name}").into());
                };
                definitions.insert(relative);
            }
        }
        // Component order puts bat/ before compat/ before patches/. Local steps
        // may revisit any definition: prepare checks each exact staged preimage.
        let mut targets = BTreeSet::new();
        for (i, (patch, target)) in self.patches.iter().enumerate() {
            if patches.get(i).copied() != Some(patch.as_str()) {
                return Err(format!(
                    "wrong patch sequence at {patch}; expected {}; check the ordered declarations and review a new draft after intentional edits",
                    patches.get(i).copied().unwrap_or("no more input patches")
                )
                .into());
            }
            let first = targets.insert(target);
            if !definitions.contains(target.as_str()) {
                return Err(format!("unknown patch target: {target}").into());
            }
            if (patch == COMPAT && (first || target != MARKDOWN))
                || (patch.starts_with("bat/") && !first)
            {
                return Err(format!("invalid patch chain: {patch} -> {target}").into());
            }
        }
        if patches.len() != self.patches.len() || !patches.contains(&COMPAT) {
            return Err(format!("incomplete patch sequence: expected bat patches, {COMPAT}, then any local patches; restore the reviewed declarations or inspect a fresh draft").into());
        }
        Ok(())
    }

    fn validate(&self) -> Result<()> {
        self.validate_order()?;
        if self.images.len() != self.patches.len() {
            return Err("expected one image pair per patch; check the patch declarations and review a new draft after intentional edits".into());
        }
        if self.output == Output::default() {
            return Err(
                "missing reviewed output; draft and review the complete grammar recipe".into(),
            );
        }
        if digest(&serde_json::to_vec(self)?) != self.sha256 {
            return Err("grammar recipe identity changed; verify the pinned checkout and review a new draft after intentional edits".into());
        }
        Ok(())
    }
}

// `--no-index` alone does not stop Git from discovering a parent worktree.
// In an OUT_DIR below that worktree Git can skip every patch and return zero.
fn git_apply(stage: &Path, patch: &[u8], options: &[&str]) -> Result<Vec<u8>> {
    let mut git = Command::new("git");
    for (key, _) in env::vars_os() {
        if key
            .to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("GIT_")
        {
            git.env_remove(key);
        }
    }
    let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
    let parent = stage
        .parent()
        .ok_or("expected a staging directory below the build root")?;
    let mut child = git
        .current_dir(stage)
        .env("GIT_CEILING_DIRECTORIES", env::join_paths([parent])?)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", null)
        .env("GIT_ATTR_NOSYSTEM", "1")
        .env("GIT_ALLOW_PROTOCOL", "")
        .args([
            "-c",
            "core.autocrlf=false",
            "apply",
            "--no-index",
            "-p0",
            "--whitespace=nowarn",
        ])
        .args(options)
        .arg("-")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("run git apply with the declared Git executable: {e}"))?;
    let write = child.stdin.take().unwrap().write_all(patch);
    let result = child.wait_with_output()?;
    if !result.status.success() {
        return Err(format!(
            "git apply failed: {}",
            String::from_utf8_lossy(&result.stderr)
        )
        .into());
    }
    write?;
    Ok(result.stdout)
}

fn apply(stage: &Path, patch: &[u8], target: &str) -> Result<()> {
    // Let Git parse the complete diff, including filenames with spaces. Require
    // a single existing target and matching headers, never a rename or creation.
    let stat = git_apply(stage, patch, &["--numstat", "-z"])?;
    let headers = std::str::from_utf8(patch)?
        .lines()
        .filter(|line| line.starts_with("--- ") || line.starts_with("+++ "))
        .map(|line| line.trim_end_matches('\t'));
    let expected = [format!("--- {target}"), format!("+++ {target}")];
    if headers.ne(expected.iter().map(String::as_str))
        || stat.splitn(3, |b| *b == b'\t').nth(2) != Some(format!("{target}\0").as_bytes())
    {
        return Err(format!("expected one patch target: {target}").into());
    }
    git_apply(stage, patch, &[])?;
    Ok(())
}

/// Prepare from a project root, not a crate directory. A fresh build output
/// under target/ is fine, but never write into either input tree. Return the
/// staged paths in load order. Never reuse a failed or earlier staging tree.
pub fn prepare(root: &Path, stage: &Path) -> Result<Vec<String>> {
    let mut recipe = Recipe::load(root)?;
    staged(root, stage, &mut recipe, false, |_, paths, _| {
        Ok(paths.to_vec())
    })
}

// The compatibility patch ends the upstream layer. Visit the verified stock
// first and, only when local patches exist, their result in the same tree.
pub(crate) fn staged<T>(
    root: &Path,
    stage: &Path,
    recipe: &mut Recipe,
    draft: bool,
    mut visit: impl FnMut(&Path, &[String], bool) -> Result<T>,
) -> Result<T> {
    if draft {
        recipe.validate_order()?;
    } else {
        recipe.validate()?;
    }
    let parent = stage
        .parent()
        .ok_or("missing output parent")?
        .canonicalize()?;
    if parent.starts_with(root.join(GRAMMARS).canonicalize()?)
        || parent.starts_with(checked_path(root, BAT)?.canonicalize()?)
    {
        return Err("stage grammar files outside the source inputs".into());
    }
    fs::create_dir(stage)
        .map_err(|e| format!("create fresh staging directory {}: {e}", stage.display()))?;
    let stage = stage.canonicalize()?;
    let mut names = BTreeSet::new();
    let mut definitions = Vec::new();
    let mut patches = BTreeMap::new();
    let mut expected = BTreeMap::new();
    for (name, _, hash) in &recipe.inputs {
        let path = source_path(name);
        let data = read(root, &path)?;
        if digest(&data) != *hash {
            return Err(format!("changed grammar input: {name}; restore the pinned bytes").into());
        }
        if name.ends_with(".sublime-syntax") {
            let relative = name.strip_prefix(ASSETS).unwrap();
            let output = stage.join(relative);
            fs::create_dir_all(output.parent().unwrap())?;
            fs::write(output, data)?;
            names.insert(path);
            definitions.push(relative.to_owned());
            expected.insert(relative.to_owned(), hash.clone());
        } else if name.ends_with(".patch") {
            names.insert(path);
            patches.insert(name.clone(), data);
        }
    }
    let mut found = BTreeSet::new();
    for dir in INPUT_DIRS {
        checked_path(root, dir)?;
        inventory(root, dir, false, &mut found)?;
    }
    if let Some(name) = names.symmetric_difference(&found).next() {
        return Err(format!("grammar input inventory mismatch: {name}").into());
    }
    let mut upstream = true;
    recipe.patch_steps(draft, |patch, target, image| {
        if upstream && patch.starts_with("patches/") {
            verify_stage(&stage, &expected)?;
            visit(&stage, &definitions, true)?;
            upstream = false;
        }
        let before = digest(&read(&stage, target)?);
        if image.is_some_and(|(expected, _)| *expected != before) {
            return Err(format!(
                "wrong preimage for {patch} at {target}; check the source and preceding patches"
            )
            .into());
        }
        apply(&stage, &patches[patch], target).map_err(|e| format!("{patch}: {e}"))?;
        let after = digest(&read(&stage, target)?);
        if before == after || image.is_some_and(|(_, expected)| *expected != after) {
            return Err(format!(
                "wrong postimage for {patch} at {target}; check Git and the reviewed patch result"
            )
            .into());
        }
        expected.insert(target.to_owned(), after.clone());
        Ok((before, after))
    })?;
    verify_stage(&stage, &expected)?;
    visit(&stage, &definitions, upstream)
}

fn verify_stage(stage: &Path, expected: &BTreeMap<String, String>) -> Result<()> {
    let mut result = BTreeSet::new();
    inventory(stage, "", true, &mut result)?;
    if result.len() != expected.len() {
        return Err("unexpected staged grammar inventory".into());
    }
    for (path, hash) in expected {
        if digest(&read(stage, path)?) != *hash {
            return Err(format!("unexpected staged grammar content: {path}").into());
        }
    }
    Ok(())
}

#[cfg(all(test, feature = "compiler"))]
#[path = "regression.rs"]
mod regression;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn independent_patches_cannot_be_swapped_even_with_updated_digests() -> Result<()> {
        let mut recipe: Recipe = serde_json::from_slice(include_bytes!("recipe.json"))?;
        recipe.validate()?;
        assert_ne!(recipe.patches[0].1, recipe.patches[1].1);
        recipe.patches.swap(0, 1);
        recipe.images.swap(0, 1);
        recipe.sha256 = digest(&serde_json::to_vec(&recipe)?);
        let error = recipe.validate().unwrap_err();
        assert!(
            error.to_string().contains("wrong patch sequence"),
            "{error}"
        );
        Ok(())
    }
}
