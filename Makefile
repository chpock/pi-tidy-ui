.DEFAULT_GOAL := help
SHELL := sh

NODE ?= node
NPM ?= npm
INPUTS ?=
FEATURES ?=
JOBS ?=
PI_VERSION ?= 1.0.1
PREPARE_OUTPUT ?= $(CURDIR)/.test-artifacts/harness/$(PI_VERSION)
RUST_ROOT ?=
CARGO_HOME ?=
CARGO_TARGET_DIR ?= $(CURDIR)/target
RUST_TARGET ?=
EXE := $(if $(filter Windows_NT,$(OS)),.exe,)
CARGO = $(RUST_ROOT)/bin/cargo$(EXE)
RUSTC = $(RUST_ROOT)/bin/rustc$(EXE)
export TEST_FILES TEST_PATTERN
RUN = "$(NODE)" scripts/test/run.mjs --inputs "$(INPUTS)"
FILE_JOBS = $(if $(strip $(JOBS)),--jobs "$(JOBS)",)
RUN_FILES = $(RUN) $(FILE_JOBS)
RUST_ENV = env -i PATH="$(RUST_ROOT)/bin:/usr/bin:/bin" HOME="$(CARGO_HOME)/test-home" CARGO_HOME="$(CARGO_HOME)" CARGO_TARGET_DIR="$(CARGO_TARGET_DIR)" CARGO_NET_OFFLINE=true RUSTC="$(RUSTC)" RUSTUP_TOOLCHAIN="$(RUST_ROOT)" RUSTUP_AUTO_INSTALL=0 TIDY_TEST_ROOT="$(CARGO_HOME)/test-root" TIDY_TEST_GETCONF=/usr/bin/getconf LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC

# Cargo also discovers ancestor .cargo/config independently of CARGO_HOME.
# Copy one verified native snapshot into a neutral external tree for every direct gate.
define NATIVE_RUN
$(RUST_ENV) "$(NODE)" --input-type=module -e ' \
  import {mkdirSync, mkdtempSync, rmSync} from "node:fs"; \
  import {join, resolve} from "node:path"; \
  import {spawnSync} from "node:child_process"; \
  import {materializeSource, snapshotIdentity} from "./scripts/test/prepare.mjs"; \
  import {verifyLinuxRuntime} from "./scripts/release/native-ci.mjs"; \
  import {rustLoaderEnvironment} from "./scripts/test/context.mjs"; \
  import {executable, installDevelopmentOccipital, nativeFiles} from "./scripts/dev-occipital.mjs"; \
  const [phase, target, cargo] = process.argv.slice(1), source = process.cwd(); \
  const output = resolve(process.env.CARGO_TARGET_DIR), binary = join(output, target, "release", executable); \
  const files = nativeFiles(source); \
  const expected = snapshotIdentity(source, files).nativeTree, work = mkdtempSync("/tmp/tt-native-"); \
  let status = 0; \
  try { \
    /* Grammar verification writes temporary output and rejects paths inside its input tree. */ \
    const project = join(work, "project"), testRoot = join(work, "test-root"), home = join(work, "home"); \
    if (materializeSource(source, project, files).nativeTree !== expected) throw new Error("Native source changed during materialization"); \
    mkdirSync(testRoot); mkdirSync(home); \
    const env = {...process.env, ...rustLoaderEnvironment(process.env.RUSTUP_TOOLCHAIN), CARGO_TARGET_DIR: output, HOME: home, TIDY_TEST_ROOT: testRoot, TMPDIR: testRoot, TMP: testRoot, TEMP: testRoot}; \
    const targets = target ? ["--target", target] : []; \
    const build = ["build", "--release", "--locked", "--offline", "-p", "occipital", ...targets]; \
    const compiler = ["-p", "occipital-grammars", "--features", "compiler"]; \
    const lint = selection => ["clippy", ...selection, "--all-targets", "--locked", "--offline", ...targets, "--", "-D", "warnings"]; \
    const lints = [lint(["--workspace"]), lint(compiler)]; \
    const phases = phase === "gnu" ? [ \
      ["fmt", "--all", "--check"], \
      ["test", "--workspace", "--locked", "--offline", ...targets], \
      ["test", ...compiler, "--locked", "--offline", ...targets], \
      ["test", "--locked", "--offline", "-p", "occipital", "--example", "engine_probe", ...targets, "allocator_diagnostic_tracks_the_actual_glibc_api"], \
      ...lints, build, \
    ] : phase === "lint" ? lints : [build]; \
    /* Do not certify leftover output if Cargo emits to another path. */ \
    if (phase === "install") rmSync(binary, {force:true}); \
    for (const args of phases) { const result = spawnSync(cargo, args, {cwd: project, env, stdio: "inherit"}); if (result.status !== 0) { status = result.status ?? 1; break; } } \
    if (status === 0 && phase === "gnu") await verifyLinuxRuntime(binary); \
    if (status === 0 && phase === "install") installDevelopmentOccipital(source, binary, expected); \
  } finally { rmSync(work, {recursive: true, force: true}); } \
  process.exitCode = status; \
' -- "$(1)" "$(strip $(RUST_TARGET))" "$(CARGO)"
endef

.PHONY: _fixed-jobs-check help deps build dev-check native-build native-toolchain inputs-check check check-native test test-gc test-focus test-feature test-product test-rust test-rust-harness test-native test-syntax test-terminal test-release test-installed test-published pack-check native-smoke _native-lint _gnu-native

help:
	@printf '%-22s %s\n' \
	  'deps' 'Prepare the exact PI_VERSION dependency graph (no implicit native build)' \
	  'build' 'Build and install local Occipital; requires pinned RUST_ROOT and owned CARGO_HOME' \
	  'dev-check' 'Check installed Occipital against current native sources without building' \
	  'check' 'Strict selected-host TypeScript check; requires absolute INPUTS' \
	  'check-native' 'Prepared offline Rust formatting and strict Clippy for the workspace and grammar compiler' \
	  'test' 'Required same-source unit/SDK/GC coverage from prepared INPUTS' \
	  'test-gc' 'Alias for the same mandatory GC-enabled unit suite' \
	  'test-focus' 'Comma-separated TEST_FILES basenames and optional TEST_PATTERN' \
	  'test-feature' 'Types + product baseline + FEATURES and actual CLI; optional JOBS file bound; refresh source' \
	  'test-product' 'Common product SDK/logic/GC without native/shared/profile inputs' \
	  'test-rust' 'Prepared offline workspace and grammar compiler tests and doctests' \
	  'test-rust-harness' 'All native-build controls; INPUTS must be from scripts/test/native-build/prepare-native.mjs' \
	  'test-native' 'Required same-source native helper controls' \
	  'test-syntax' 'Physical syntax CLI with required prepared real shared host' \
	  'test-terminal' 'Full physical CLI/replay with locked integration inputs' \
	  'test-release' 'Inert packaging/version/release regressions' \
	  'test-installed' 'Offline-fixture same-commit clean npm consumer' \
	  'test-published' 'External delivery verification ONLY for explicit pi-tidy-ui RELEASE_REF' \
	  'pack-check' 'Inspect development npm archive without publishing'

deps:
	"$(NODE)" scripts/test/prepare.mjs --pi-version "$(PI_VERSION)" --output "$(PREPARE_OUTPUT)"

inputs-check:
	@case "$(INPUTS)" in /*|[A-Za-z]:/*|[A-Za-z]:\\*) ;; *) printf 'Supply INPUTS=/absolute/path/inputs.json from explicit preparation.\n' >&2; exit 1 ;; esac
	@test -f "$(INPUTS)" || { printf 'Prepared INPUTS not found: %s\n' "$(INPUTS)" >&2; exit 1; }

build: native-toolchain
	$(call NATIVE_RUN,install)

dev-check:
	@"$(NODE)" scripts/dev-occipital.mjs

native-toolchain:
	@set -eu; \
	  case "$(RUST_ROOT):$(CARGO_HOME)" in /*:/*) ;; *) printf 'Supply absolute RUST_ROOT and owned CARGO_HOME.\n' >&2; exit 1 ;; esac; \
	  test -d "$(CARGO_HOME)"; test ! -f "$(CARGO_HOME)/config"; test ! -f "$(CARGO_HOME)/config.toml"; \
	  mkdir -p "$(CARGO_HOME)/test-home" "$(CARGO_HOME)/test-root"; \
	  expected="$$("$(NODE)" --input-type=module -e 'import {rustToolchain} from "./scripts/release/version.mjs"; console.log(await rustToolchain(process.cwd()));')"; \
	  for tool in "$(CARGO)" "$(RUSTC)"; do \
	    actual="$$( $(RUST_ENV) "$$tool" --version)"; \
	    case "$$actual" in *" $$expected "*) ;; *) printf 'Expected Rust %s; found %s.\n' "$$expected" "$$actual" >&2; exit 1 ;; esac; \
	  done

native-build: native-toolchain
	$(call NATIVE_RUN,build)

_fixed-jobs-check:
	@test -z "$(JOBS)" || { printf 'JOBS controls ordinary test files, not fixed type/Rust/consumer entries.\n' >&2; exit 1; }

check check-native test-rust test-rust-harness test-installed test-published: _fixed-jobs-check

check: inputs-check
	$(RUN) --suite check

check-native: inputs-check
	$(RUN) --suite rust-check

_native-lint: native-toolchain
	$(call NATIVE_RUN,lint)

test test-gc: inputs-check
	$(RUN_FILES) --suite unit

test-focus: inputs-check
	@test -n "$(TEST_FILES)" || { printf 'Set comma-separated TEST_FILES basenames; TEST_PATTERN is optional.\n' >&2; exit 1; }
	$(RUN_FILES) --suite unit --files "$$TEST_FILES" $(if $(strip $(TEST_PATTERN)),--pattern "$$TEST_PATTERN",)

test-feature: inputs-check
	"$(NODE)" scripts/test/feature.mjs --inputs "$(INPUTS)" --features "$(FEATURES)" --refresh $(FILE_JOBS)

test-product: inputs-check
	$(RUN_FILES) --suite product

test-rust: inputs-check
	$(RUN) --suite rust

test-rust-harness: inputs-check
	"$(NODE)" scripts/test/native-build/native-harness.mjs --inputs "$(INPUTS)"

test-native: inputs-check
	$(RUN_FILES) --suite native

test-syntax: inputs-check
	$(RUN_FILES) --suite syntax-terminal

test-terminal: inputs-check
	$(RUN_FILES) --suite terminal

test-release: inputs-check
	$(RUN_FILES) --suite native-release

test-installed: inputs-check
	$(RUN) --suite consumer

test-published: inputs-check
	$(RUN) --suite published-consumer --release-ref "$(RELEASE_REF)"

pack-check:
	"$(NPM)" pack --dry-run --ignore-scripts

native-smoke: inputs-check
	$(RUN_FILES) --suite native --files occipital-native.test.ts --pattern '^actual owned helper preserves compact UTF8 highlighting and incremental work counters$$'

# The GNU wrapper supplies pinned tool paths and owned stores inside network=none.
# Staging and prepared actual-helper smoke follow this gate in CI; no published input.
_gnu-native: native-toolchain
	$(call NATIVE_RUN,gnu)
