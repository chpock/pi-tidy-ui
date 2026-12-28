# Building and maintaining the grammar set

[Occipital](README.md) · [Assets and identities](assets.md) · [Native test inputs](../testing/inputs.md)

These instructions are for a **Git checkout**, not an installed extension.
The released helper contains its own grammars.
Running it does not require a checkout of bat, Git or a network connection for grammar files.

`crates/grammars/` and `crates/occipital/` are independent Cargo projects.
The first produces two files in `build/grammars/`. The second uses the same files locally and in CI:

| File | Used by |
|---|---|
| `grammars.dump` | The Occipital build checks and embeds this Syntect set and derives its vocabulary from it. |
| `NOTICE` | Native package staging combines this document with Occipital's own dependency notices. |

Generate both locally with `make grammars` after [provisioning](#provision-and-check-a-checkout) and
[preparing the toolchain](#prepare-the-maintenance-tools). Run `make test-grammars` to test the compiler and set independently.
For an ordinary local application build, [Make](../testing/make.md#build-install-or-inspect-the-development-helper)
handles the grammar prerequisite. Occipital itself never tries to regenerate missing files.

## Why build from bat sources?

The old two-face package supplied a set that Syntect had already linked.
That was enough to parse code, but not to change how a grammar identifies a field or embeds another language.
Using bat directly gives us the definitions and bat's own corrections before linking.
We do not build the bat application, extract a compiled set or insert anything back into two-face.

Only the machine preparing grammars needs the larger checkout.
One bat revision pins the nested repositories, so we do not maintain those repositories' URLs ourselves.
After provisioning, a clean build can regenerate the set offline.
Committing a generated binary would give reviewers a second representation of the same inputs without showing which rule changed.
Keep the patches and expected digests in Git and the generated files in the ignored `build/grammars/` directory.

The initial pin is **bat 0.26.1**, the version behind `two-face 0.5.2+bat-0.26.1`.
The goal is to change the build without changing highlighting.
An upgrade is a separate decision: for example, bat 0.27.0 also changes the scopes for Rust `async` and quoted CSV fields.
Review those changes as parser behavior, not a side effect of replacing a build dependency.

## Provision and check a checkout

Use a filesystem that can represent the upstream filenames when preparing a set from source.
For example, the pinned Jinja2 repository includes `Preferences/Symbol List: Blocks.tmPreferences`.
Windows cannot create that name, even though the compiler never reads the file.
CI therefore checks out the upstream sources only on Linux. Windows builds the native helper from
the [same prepared files](../testing/ci.md#producers-artifacts-and-caches) as Linux and macOS.

From the project root, use Git and [the supported Node version](../testing/prepare.md#requirements-and-commands).
Of the two commands below, only `provision` needs network access for missing repositories.
For local checks, follow the [test limits](../testing/containment.md) for your environment.
Run each command block separately. If it fails, stop before running the next block.

```sh
node crates/grammars/cli.mjs provision &&
  node crates/grammars/cli.mjs check
```

`provision` initializes the pinned `vendor/bat` submodule and the syntax submodules listed by that revision of bat.
It does not fetch the theme submodules.
Do not use a recursive checkout of every submodule: it fetches unrelated dependencies and can convert line endings before verification.
The command disables Git's automatic line-ending conversion for its own checkouts without changing your global settings.
The parent project's `.gitattributes` cannot control a submodule's working files.

The checkout CLI ignores system and global Git configuration but still reads the repository's own settings.
Use `/dev/null` for Git's `GIT_CONFIG_GLOBAL` even on Windows.
Git for Windows recognizes that spelling, but can reject Node's `\\.\nul` before it reads `.gitmodules`.

`check` verifies an existing checkout without initializing missing repositories or rewriting the recipe.
The project's `.gitmodules` must give `vendor/bat` one path and one URL, `https://github.com/sharkdp/bat.git`.
No other submodule may claim that path.
Git preserves spaces inside quoted values, so `" vendor/bat"` does not name `vendor/bat`.
The command also checks the commit in the project index, upstream revisions, selected file names, Git blob IDs and byte digests.
A successful source check does not prove that a patch applies, that linking succeeded or that parsing is unchanged.

You may reach the whole checkout through a symbolic link.
The command rejects links inside the grammar paths so that it cannot check a different checkout from the one you intend to build.
For malformed input and submodule records, the error identifies the field or row.
Restore the reviewed recipe before retrying; `provision` is not a recipe generator.

For bat 0.26.1 with the five local grammar patches, both commands finish with:

```text
bat 979ba22628bc9d8171f2cffca2bd5c90c9fc0a9e: 77 syntax submodules, 309 source inputs verified
```

If a submodule has not been initialized, run `provision` from the project checkout.
If `.gitmodules` itself is missing, restore it from the reviewed revision of the repository that owns it.
Provisioning needs those declarations. It cannot recreate them from a native build snapshot.
For a different revision, unexpected patch or changed bytes, first inspect the project and the affected submodule:

```sh
git ls-files --stage -- vendor/bat &&
  git -C vendor/bat status --short --ignore-submodules=none &&
  git -C vendor/bat submodule status -- assets/syntaxes
```

The first command must show mode `160000` and the expected bat commit.
A leading `-` in the nested status means a missing checkout; `+` means the checkout differs from the recorded commit.
Preserve local work before correcting a checkout.
If an earlier clone converted the files, use a fresh project clone at the same revision and run `provision` there.
Do not normalize every file to LF: some upstream content already uses CRLF.
Do not update a digest to silence a failure.

## What belongs where

`vendor/` is reserved for external dependencies.
The project tracks one commit reference at `vendor/bat`, not a copy of bat's files or its generated syntax set.
The root `.ignore` excludes `/vendor/` from Deslop and other tools that honor it.
This is not a `.gitignore` rule and does not exempt any build input from validation.
Keep our own code and patches outside `vendor/` so they remain subject to normal review and checks.

`crates/grammars/` owns the preparation code, `recipe.json` and the patches we maintain.
The recipe uses logical source names: `bat/…` refers to `vendor/bat/…` at the project root.
`compat/…` and `patches/…` are relative to `crates/grammars/`.
The Git submodule trees supply the repository URLs and revision relationships.
The recipe records the reviewed inputs, their order and the expected bytes before and after each patch.
It is not another list of URLs to maintain by hand.

The top-level `sha256` identifies the recipe, not the compiled file.
It covers the compact UTF-8 JSON of the other fields in the order the draft writes them, with no trailing newline.
It includes `output` and that object's own `sha256` for the linked file.
The `inventory` digest covers the ordered JSON rows `[name, scope, extensions, hidden, firstLineMatch]`.
Changing a file extension can affect language selection without adding or removing a single scope name.

At this pin, the build needs **301 files from bat**:

| Files | Purpose |
|---:|---|
| 219 | Source definitions, including definitions from nested submodules |
| 13 | Upstream syntax patches |
| 66 | Existing syntax notice texts |
| 3 | bat's `NOTICE`, `LICENSE-MIT` and `LICENSE-APACHE` |

The parent repository supplies eight more inputs: the compatibility patch, its two upstream license texts
and five local patches for JavaScript, Python, Rust and Markdown.
`compat/ORIGIN.md` records the exact source and removal condition of the patch.

The [release inventory](../releases.md#notice-inventory-and-authority) also includes 12 historical theme notices.
These texts contribute to `NOTICE`, not to the Syntect set.
`scripts/release/notices/two-face-themes.json` preserves the original paths and texts
from the theme vector in `generated/acknowledgements_full.bin` in `two-face 0.5.2+bat-0.26.1`.
Restore a missing JSON file from version control. Provisioning bat cannot replace it.
Neither the compiler nor the installed helper needs the old crate or theme definitions.

## Why the build copies selected files

Git lists a submodule as one commit reference.
Copying only ordinary files listed by the parent repository would lose every grammar.
Copying the whole dependency would include Git metadata, benchmark files, themes and precompiled assets.

The checkout command lives in `cli.mjs`.
Importing `sources.mjs` does not initialize repositories or start a checkout command.
It maps the recipe's logical names to project-relative paths and checks the input directories **before** copying.
Otherwise, an unlisted patch could disappear from the copy and make an incomplete build look valid.

Selecting paths alone does not check their contents. Local Make uses `verifiedSources` to check both
the Git blob ID and the SHA-256 of each declared input, including the local and compatibility patches.
This happens **before** Make decides whether to reuse an existing build.

For valid inputs, Make compares the names and contents of the production files with those used in the last
successful build. It does not rely on file modification times.
These inputs include the compiler and production scripts, the grammar manifest and lockfile,
the pinned toolchain and build settings, the recipe, selected bat files, patches and notice sources.
Both builds use the [vocabulary extractor](assets.md#extracting-all-static-grammar-scopes) in `crates/vocabulary_build.rs`,
so each must include it in its snapshot and fingerprint.
Editing only Occipital, a test-only file, documentation or an unrelated bat benchmark does not rebuild the set.
An inline test in a compiler source file counts as a change to that file.

For example, adding a newline to `Rust.sublime-syntax` fails source verification even if the timestamp stays the same.
Restore the pinned file or follow the [patch procedure](#add-edit-or-remove-a-local-patch).
Editing the compiler itself with the same timestamp, on the other hand, changes the fingerprint and triggers a build.
An undeclared patch or missing input stops the build even if an old dump still exists.

If either output or the local record is missing, run `make grammars` to produce the files again.
If the inputs are unchanged but the dump differs from the recipe, Make reports the mismatch instead of overwriting it.
Keep the suspect file for diagnosis, move it out of `build/grammars/` and rerun `make grammars`.
Do not change the reviewed digest to match an unexplained file.

`build/grammars/.inputs.sha256` records the input fingerprint, not the hash of the dump or the installed helper.
Make removes the old record before replacing either file and writes the new record last.
If replacement stops halfway through, run `make grammars` again. Without a record, it rebuilds both files.
The [development check](../testing/make.md#build-install-or-inspect-the-development-helper) never updates it.
The isolated Rust build receives the dump. Packaging uses `NOTICE` separately.
Removing a temporary build tree does not discard either local file.

Do not use an incremental `cargo build` in place of Make to check a replacement set.
Cargo uses modification times to decide whether to rerun the application build script.
If you replace the dump and recipe in place and preserve their old timestamps,
Cargo can report success without checking the new bytes or embedding them.
Use [the application build check](#check-the-application-build) with a fresh output directory when comparing sets.

The [CI source cache](../testing/ci.md#producers-artifacts-and-caches) supplies raw files only to `compile-grammars`.
On an exact hit, this job checks the project's submodule registration and commit, then checks the complete file list and its contents against the recipe.
The payload is not a Git checkout. It lacks the repository trees needed to prepare a new recipe.
Use `provision` in a fresh project checkout for maintenance, not a copy of the cache.

Platform jobs receive only `grammars.dump` and `NOTICE` in the `compiled-grammars` artifact, not the source cache.
Pi-only tests need neither file.

Jobs that test a staged Occipital executable without Rust can leave `vendor/bat` uninitialized.
The separate **native** artifact's `build-info.json` identifies a commit, not a copy of the producer's sources.
The consumer checks for local changes in the original checkout, including the commit recorded for `vendor/bat`.
It cannot recover that information from a file digest in a Git-free test tree.
Keep this check when reusing or refreshing a prepared binary.
If the submodule is populated, changes there can make Git report a dirty checkout even for files outside the build fingerprint.

## Why patches precede linking

A grammar can refer to contexts in another grammar.
For example, a fenced Rust block in Markdown enters Rust contexts.
Syntect resolves these references while linking the whole set.
Inserting a context into an already linked grammar can change the meaning of a numeric reference in another language, even when both files still load.
Apply changes to source definitions and link them together instead.
Check standalone Rust and the fenced block: a vocabulary comparison alone cannot detect a jump to a different context with the same scope names.

The compiler regression inserts one named test context before Rust's entry context in Syntect's sort order.
On the initial pin, Rust's `main` moves from slot 106 to 107.
Slot 106 now holds `macro-terminator`.
The Markdown fence must still enter `main`, not whatever happens to occupy the old slot.
The test checks the actual scopes of a marker directly and inside the fence after reloading the generated set.
It also checks an ordinary Rust constant and text outside the fence.
The numbers explain the failure; they are not stable identifiers for a test or a patch.

For a concrete example, consider the Rust rule that matches `let`, `const` or `static`.
Changing `let` to `lxt` in that expression leaves the scope name `storage.type.rust` in the grammar.
It also leaves the ordered vocabulary intact.
But `let word = 1;` loses that scope both in a `.rs` file and inside a fenced Rust block in Markdown.
Check the stack at `let` in **both** inputs, not just the presence of a Rust scope somewhere in the document.
Keep an example outside the fence as a control.

The same distinction applies to verification:

- The source check compares the selected files to their pinned origins.
- The compiler checks the linked result **before local changes** against the independently reviewed upstream reference.
  At bat 0.26.1 this includes the Markdown compatibility patch.
  If there are no local patches, the build uses that result directly.
- A local change requires its own review of the final bytes and actual parsing behavior.
  A new checksum describes the change; it cannot establish that the change was intended.

### Review references between rules

`include` tells Syntect to try the rules of another context here.
If the target is missing, Syntect 5.3.0 skips that include and continues with the next pattern.
Its `find_unlinked_contexts()` checks `push` and `set` operations, not `include`.
An `embed` with an escape rule is different: Syntect can link a missing language to Plain Text.
Neither a successful link nor an empty result from `find_unlinked_contexts()` proves that the intended rules run.

The original bat 0.26.1 set with the compatibility patch already has 33 unresolved include sites in 12 definitions.
For example, Fortran (Modern) includes a file named `OpenMP.sublime-syntax`.
Syntect looks for a grammar named `OpenMP`, but the definition names itself `OpenMP (Fortran)`.
The file is present. Downloading it again will not change that lookup.
These counts describe the initial set; they are not a list of allowed exceptions or a count of visible defects.

Compare the targets and number of occurrences for each grammar before and after the local patches.
Replacing one missing target with another keeps the total unchanged.
Conversely, inserting a rule can renumber anonymous contexts without changing any target.
For each difference, inspect the actual rule, then parse an example that must enter it and one that must not.
If a patch repairs an old reference, show which text now receives the intended scopes.
An omitted include or a reference to a different but valid target can leave the list of unresolved targets unchanged.

`draft` and `reproduce` show the original count followed by the differences.
For example, `+1 ["Rust","source.rust",{"Named":"00-local-proeb"}]` means one more reference to a missing context with that name.
A negative number means fewer occurrences. An empty difference does not establish that parsing is unchanged.

## Applying the patch layers

`prepare.rs` stages fresh copies of the definitions.
It applies bat's syntax patches, then the Markdown compatibility patch, then any declared local patches.
It uses Git as a patch tool, not as a source of files or history.
`git apply --no-index` can still discover a parent worktree.
For example, under the repository's `target/` it can skip a patch whose paths appear to be outside the current directory and report success.
The preparer limits Git's search for a repository to the staging directory.
It checks the target and its before/after digests, not just the exit status.

At this pin two Markdown hunks apply 30 lines away from the original positions after bat's own changes.
The expected result is byte-exact.
The extra patch removes comments from regular expressions to preserve the previous two-face input, not to fix a demonstrated parsing error.
Do not drop it on the strength of a successful compile or an unchanged list of scope names.
Review the resulting grammar identity and compare standalone and embedded Markdown behavior first.

## Local patch order and file format

The recipe applies 13 bat patches, one compatibility patch and five local patches.
The first three local patches distinguish JavaScript property access, Rust fields and receivers, and Python calls outside patterns.
See [how the extension uses those scopes](../syntax/follow-pi.md#programming-languages-and-source-diff-syntax).

The last two patches change [Markdown code fences](source-engine.md#grammar-and-classified-line-limits).
`040-markdown-yaml.patch` selects the YAML grammar before the generic code fallback.
`050-markdown-indented-fences.patch` lets indented openers reach the existing fence rules for all languages.
Check both the body and the next heading: recognizing the language does not prove that Markdown resumes after the block.

For a local change, put a single-file unified diff directly in `crates/grammars/patches/`.
Use names such as `010-rust-field.patch` and `020-rust-follow-up.patch`.
The filenames determine order within that layer, so use fixed-width numbers.
Do not add a language-specific branch to the preparer.

Keep a short note next to each patch, with the same base name and the `.md` extension.
For example, `patches/010-rust-field.md` explains `patches/010-rust-field.patch`.
Review the pair together:

- Identify where the change came from and link the upstream report or patch if there is one.
- Show the source text and scopes before and after the change. Explain which distinction a reader gains.
- Give a counterexample that must not receive the new scope and link the regression tests, including an embedding when applicable.
- State when to remove the patch and which tests to repeat after removal.

For example, a dot before a name can mark a field access or a method call.
Seeing the dot does not identify what the name refers to at runtime.
Test both forms, including whitespace and comments that the grammar must handle.
Do not change a renderer or palette to guess which case the parser saw.

Both file headers must name the same existing definition, relative to bat's `assets/` directory.
For example, a patch to Rust starts with these paths, without Git's usual `a/` and `b/` prefixes:

```diff
--- syntaxes/01_Packages/Rust/Rust.sublime-syntax
+++ syntaxes/01_Packages/Rust/Rust.sublime-syntax
```

Prepare the diff against the result of the previous step, not necessarily the file in `vendor/bat/`.
At this pin bat already changes Rust.
The first local Rust patch must start from that result; a second one must start from the first local result.
For Markdown the first local patch must also include the effect of the compatibility patch.
The recipe records the digest before and after each step so that a change to an earlier patch cannot silently alter a later one.
When removing a patch, check later changes to that definition as well.

An undeclared patch is an error, not an instruction to apply it.
An absent file, swapped steps or an unexpected result must fail verification.
The parent project's `.gitattributes` preserves patch bytes even in a checkout that converts ordinary text to CRLF.
The 301 upstream inputs stay the same when a project patch is added or removed.

## Prepare the maintenance tools

Use the [pinned Rust tools and isolated Cargo home](../testing/inputs.md#rust-and-the-shared-host).
Start in the project root with `RUST_ROOT` set to the prepared sysroot and `CARGO_HOME` set to the owned dependency store.
The following setup uses a POSIX shell. Keep these settings for the examples below.

```sh
export PATH="${RUST_ROOT:?}/bin:$PATH" RUSTC="$RUST_ROOT/bin/rustc" &&
  cargo --version &&
  rustc --version &&
  git --version &&
  node --version
```

Record those versions with the result. Check Cargo and rustc against `rust-toolchain.toml`.
Each project pins its own Rust dependencies. During network-enabled setup, fetch only the graph you need:

```sh
cargo fetch --locked --manifest-path crates/grammars/Cargo.toml
```

To build the application too, repeat the fetch with `crates/occipital/Cargo.toml` before going offline.
Only the first graph needs the YAML loader. The two projects must use compatible Syntect versions and regex backends.

Direct Cargo commands normally write into `crates/grammars/target/`.
The source check skips that output directory, not every directory named `target`.
For a custom `CARGO_TARGET_DIR`, choose a location outside `crates/grammars/` and `vendor/bat/`.
The next commands use separate fresh directories for the staged definitions, recipe and linked bytes you inspect.

## Reproduce a reviewed result

Run these commands at the root of a provisioned project in a POSIX shell.
Use the [prepared maintenance tools](#prepare-the-maintenance-tools) with Git and the native compiler on `PATH`.
`--frozen` tells Cargo to run offline and not change the lockfile.
Use a fresh output directory for each command, outside the checkout. Its parent must already exist.
If `TMPDIR` points inside the checkout, set it to an existing external directory before using `mktemp` or running the compiler tests.

```sh
G=crates/grammars
reproduce() {
  root=$(pwd -P) &&
    cargo run --frozen --manifest-path "$G/Cargo.toml" --bin grammar-maintain -- \
      reproduce "$root" "$@"
}
WORK=$(mktemp -d) &&
  reproduce "$WORK/original" &&
  reproduce "$WORK/repeat" "$WORK/original/grammars.dump"
```

`pwd -P` gives the command the physical root even if you entered the checkout through a symbolic link.
The second call compiles the sources again and compares the result to the supplied file.
Use the [application build check](#check-the-application-build) below to compare the file Occipital embeds.
Supply an existing regular file, not a symbolic link, pipe or directory.
The command reads it before creating the new output. It never uses that file to generate the expected result.
You can also reproduce from an isolated copy that includes the compiler and all its inputs.
The smaller application build tree alone is not enough.
Reproduction needs Git for `git apply`, but neither repository metadata nor Node.

Before local patches, the upstream reference has 220 entries including Plain Text, 18,711 vocabulary names and 983,684 linked bytes.
The linked SHA-256 is `7b567f54cf1b4b33abb7b64258647c256f99043c4bee6804b38f9ef612d0110a`.
The independent reference comes from the `extra_newlines` payload in the locked `two-face 0.5.2+bat-0.26.1` crate.
The corresponding Git LFS pointer is only 131 bytes. Its object ID and size describe the payload, not the pointer itself.
Neither the crate nor its generated file is a build input.

Reproduction compares the compiled upstream set with that reference, then the final output with the reviewed `output` fields.
With the five local patches, expect 220 entries, 18,723 names and 984,671 linked bytes.
The reported facts must match both the reviewed recipe and the new compilation.
If you also supply a file, check for `Actual dump matches every reproduced byte` and a successful exit.
The source-only `check` command does not make either of these comparisons.

## Check the application build

Use the same shell and `WORK` directory as in [Reproduce a reviewed result](#reproduce-a-reviewed-result).
Use a fresh Cargo output directory for the check and the prepared dependencies for both projects.
This builds a local test binary, not an installation. The comparison reads the bytes from that executable.

```sh
make native-build CARGO_TARGET_DIR="${WORK:?}/target" &&
  reproduce "$WORK/build-check" build/grammars/grammars.dump &&
  node --input-type=module - "$WORK/target/release/occipital" <<'JS'
import { readFileSync } from 'node:fs';
const dump = readFileSync('build/grammars/grammars.dump');
const binary = readFileSync(process.argv[2]);
const start = binary.indexOf(dump);
if (!dump.length || start < 0 || start !== binary.lastIndexOf(dump)) {
  throw new Error('Expected one copy of the prepared set in the executable');
}
JS
```

Require `Actual dump matches every reproduced byte` and a successful exit from the whole block.
The example assumes the default POSIX host target and an unset `RUST_TARGET`.
For an explicit target triple, use the executable in that target's `release` directory instead.

The grammar build validates sources. Occipital validates the resulting dump and consumes it without applying patches.
Do not substitute a stale executable or assume that an unchanged vocabulary proves unchanged parsing.
If a comparison fails, keep the failing bytes for diagnosis before building again in a fresh output directory.

## Add, edit or remove a local patch

Use a disposable full checkout for this exercise. Keep the reviewed local patches in place.
Run the [reproduction commands](#reproduce-a-reviewed-result) first and keep the same shell.
The example adds the marker used by the compiler regression. Never ship the marker.

```sh
mkdir -p "${G:?}/patches" &&
  cat > "$G/patches/001-probe.patch" <<'PATCH'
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
PATCH
```

Insert this pair in `patches` in `recipe.json`, between the compatibility patch and the first local patch.
Add a comma after the new pair.

```json
["patches/001-probe.patch", "syntaxes/01_Packages/Rust/Rust.sublime-syntax"]
```

For a real change, write the [companion note](#local-patch-order-and-file-format) and regression tests too.
Do not edit the calculated input records, patch images or checksums.
Strict reproduction must now fail: the old recipe no longer describes the inputs.
Create a draft and inspect the difference:

```sh
node "$G/cli.mjs" draft "${WORK:?}/added" &&
  { diff -u "$G/recipe.json" "$WORK/added/recipe.json" || test "$?" -eq 1; }
```

The block accepts status 1 from `diff` (files differ), not from `draft`.
Check that the expected changes appear. A missing difference is also a reason to stop this exercise.
The draft command reads the declared patches and the pinned Git checkout offline.
It does not initialize missing submodules, edit the reviewed recipe or replace the independent upstream reference.
Review the changed input, target, before and after digests, final result, vocabulary and any changes to unresolved includes.
Expect one additional input and one additional patch step, not a change to any bat source.
The marker adds two names to the vocabulary: `variable.other.probe-a` and `variable.other.probe-a.rust`.

Only after review, try the candidate in the disposable checkout:

```sh
cp "${WORK:?}/added/recipe.json" "${G:?}/recipe.json" &&
  node "$G/cli.mjs" check &&
  reproduce "$WORK/checked" "$WORK/added/grammars.dump"
```

To **edit** a patch without changing its path or target, change the patch itself and repeat the draft, review and verification steps with new output paths.
For example, replacing the last `1` in `PRIVATE_MARKER_1` with `2` changes what matches without changing the list of names.
For a real parser change, review the [asset revision](assets.md#prefixes-ordering-and-build-fingerprints) even if the vocabulary appears unchanged.
Generating a draft does not make that decision.

To **remove** the marker, remove its file and the corresponding pair from `patches`.
For a real patch, update the companion note, any dependent patches and the tests as well.
Generate another draft. Verify the return to the original recipe and bytes before using it:

```sh
node "$G/cli.mjs" draft "${WORK:?}/removed" &&
  cmp "$WORK/removed/recipe.json" "$WORK/original/recipe.json" &&
  cmp "$WORK/removed/grammars.dump" "$WORK/original/grammars.dump" &&
  cp "$WORK/removed/recipe.json" "${G:?}/recipe.json" &&
  node "$G/cli.mjs" check &&
  reproduce "$WORK/restored" "$WORK/original/grammars.dump"
```

Never use output from a failed command. Check the first reported mismatch and keep the previous reviewed result.
For a changed upstream input, restore the pinned source. Provisioning cannot restore a missing project patch.
Restore the declared file from the project, or review its removal and regenerate the recipe as above.
For a patch failure, compare the target with the result of the preceding step.
For an unexpected build output, reproduce the reviewed recipe in a fresh directory before rebuilding with a clean Cargo target directory.
Do not generate new expectations to match an unexplained result.

## Review a different bat revision

An upstream update changes what counts as the original, unmodified set.
Do not use a local patch draft to approve a new upstream reference.
Separate the update from any new language fixes so reviewers can attribute a change in the parsed scopes.

1. Record the previous result with [reproduce](#reproduce-a-reviewed-result).
   Identify the new commit from the reviewed bat release. Inspect its nested sources and patches before fetching them.
   Use a fresh disposable project clone with `vendor/bat` **uninitialized**.
   Provisioning will not move a populated checkout to another revision.
2. Set `BAT_REV` to the full reviewed commit ID, `G=crates/grammars` and `WORK` to a fresh directory outside the clone.
   Update the Git entry in that clone and the `bat` value in its recipe to the same commit.
   Check that `git ls-files` shows mode `160000` and that exact ID:

   ```sh
   git update-index --cacheinfo "160000,${BAT_REV:?},vendor/bat" &&
     git ls-files --stage -- vendor/bat
   ```

3. Review the notice paths and patch targets.
   The following **explicit provisioning** step uses the existing syntax notice selection and local patch declarations.
   Adjust the selection for any renamed, added or removed notice files in the new revision before accepting the result.
   The collector obtains the source records from Git. It does not infer which notices or patches should ship.

   ```sh
   node --input-type=module - "$WORK/sources.json" <<'JS'
   import { readFileSync, writeFileSync } from 'node:fs';
   import { checkoutRecords } from './crates/grammars/sources.mjs';
   const recipe = JSON.parse(readFileSync('crates/grammars/recipe.json', 'utf8'));
   const notices = recipe.inputs.map(([path]) => path).filter(path =>
     path.startsWith('bat/assets/syntaxes/') && !path.endsWith('.sublime-syntax'));
   const local = recipe.patches.map(([path]) => path).filter(path => path.startsWith('patches/'));
   const records = checkoutRecords(process.cwd(), [...notices, ...local], true, recipe.bat);
   writeFileSync(process.argv[2], JSON.stringify({ ...recipe, ...records }, null, 2) + '\n', { flag: 'wx' });
   JS
   ```

4. Inspect `sources.json` outside the checkout. Its `modules` and `inputs` are new. Its calculated results are still old.
   Compare each entry in `patches` with the new diff headers and the verified source paths, in order.
   Update the pairs for changes in bat and review the compatibility patch and any local patches against their new preimages.
   If the patch format changed, stop and investigate. Do not make every patch accept less context.
   If you change the compatibility files, notice selection or patch files, repeat step 3 with a fresh `WORK` directory.
   The collector reads the clone's recipe and will not overwrite `sources.json`.
   Carry the reviewed patch pairs into the new provisional file and check the updated records before continuing.
   A local draft cannot refresh stale compatibility or upstream records.
5. Establish the new pre-local length and SHA-256 independently, for example from an independently verified release built from the same sources, settings and compatibility patch.
   Review the provenance, compiler settings and expected changes before updating the stock reference in `compiler.rs`.
   A digest printed by the failing check is not independent evidence.
   If you cannot establish the reference, keep the old pin.
6. In the disposable clone only, use the reviewed provisional `sources.json` as `$G/recipe.json` and run `node "$G/cli.mjs" draft "$WORK/upstream"` offline.
   Compare the proposed recipe with the previous reviewed version. Check the ordered language list, aliases, extensions, first-line matches, includes, scope names, actual parsing and [semantic revision](assets.md#prefixes-ordering-and-build-fingerprints).
   Review the [notice inventory](../releases.md#notice-inventory-and-authority) before changing the independent pins
   in the grammar notice generator. Update the bat revision even if no notice bytes changed.
   Check each retained notice against its source and the [actual packages](../testing/delivery.md#verify-native-notice-delivery).
   Repeat `check`, strict reproduction and the native tests from clean inputs with the reviewed draft.

Keep the gitlink, source declarations, reviewed recipe, regression cases, provenance and manual changes together.
Do not commit `sources.json`, a staging tree, downloaded grammar files or a compiled set.

## Test the compiler separately

Use the [pinned Rust tools and isolated Cargo home](../testing/inputs.md#rust-and-the-shared-host).
With the sources provisioned, run from the repository root:

```sh
make grammars && make test-grammars
```

`make test-grammars` checks formatting, runs the Rust tests and applies strict Clippy checks to the grammar project.
The test reproductions use temporary directories. They do not replace the files in `build/grammars/`.
Neither target builds Occipital. The maintenance command can draft a new recipe without first building
an application that would reject the stale one. Run the [native checks](../testing/native.md#native-suites-and-inputs)
separately to verify the resulting set in the real consumer.

To isolate the Rust tests from the Make and notice steps, use the grammar manifest directly:

```sh
cargo test --frozen --manifest-path crates/grammars/Cargo.toml
```

No Cargo feature flag is needed. Add `--test reproduce` to select the integration tests for the supplied artifact
and the independent Cargo project. This filter omits the library tests for patch order and embedded Rust.
For a Deslop check of the compiler, run `deslop-please --json` from `crates/grammars/`.
The repository root is not a Cargo workspace.

The compiler test checks a temporary rule, not a change to the shipped Rust grammar.
For a real patch, add an example that needs the change and a similar example that must stay unchanged.
If another grammar can embed the affected language, check the same input there and verify that its scopes stop at the closing delimiter.
An example that checks only for the new scope name in the vocabulary can pass even if no rule ever reaches it.
