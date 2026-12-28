# Occipital changelog

Changes to the Occipital helper are recorded independently of
[pi-tidy-ui](https://github.com/chpock/pi-tidy-ui/blob/main/CHANGELOG.md).
Release notes before the published 0.2.0 baseline have not been reconstructed.

## [Unreleased]

### Changed

- The grammar compiler and Occipital now build separately.
  To build both from source, run `node crates/grammars/cli.mjs provision` once before using Make.
  Editing only Occipital no longer recompiles the grammars.
  Installed binaries need no extra files or setup.
- The JavaScript (Babel) grammar distinguishes property access from spread and recognizes optional calls such as `obj.method?.()`.
  Rust distinguishes `self` and named fields in member access. Python distinguishes dotted calls from class patterns in `case` clauses.
  Clients should use the new asset and vocabulary fingerprints when caching results.

### Fixed

- Markdown now uses the YAML grammar inside fences labelled `yaml` or `yml`, regardless of case.
  At the start of a document or after a blank line, the parser recognizes opening fences
  indented by one to three spaces for all languages, including blocks without a language label.
- Windows CI builds Occipital from the prepared grammar set without checking out upstream files
  whose names Windows cannot create. Git configuration isolation no longer uses the unsupported device path `\\.\nul`.

## [0.4.1] - 2026-12-12

### Changed

- Reuse the initial routing check for each request in both stdio and shared mode.
  Full request validation still runs before execution.
- Look up the lease record directly when advancing or finishing a stream.
  The `syntax-highlight/v4` protocol and Rust request decoder paths are unchanged.

## [0.4.0] - 2026-11-26

### Breaking changes

- Reorganize the Rust library's SOURCE interface under `occipital::source`,
  with shared configuration in `limits::Limits`, failures in `fault::Fault` and
  admission metadata in `protocol::Admission`. Rust callers must update imports,
  use `source::request::decode` instead of `SourceRequest::decode`, and pass a
  validated `SourceOperation` to `Service::start` instead of the request envelope.
  STYLE values and work now use `occipital::style`, with context admission,
  rules, matching and the request adapter under `style::contexts`, `style::rules`,
  `style::resolver` and `style::request`. Replace the mixed `semantic::Error`
  with context-only `style::contexts::Error` or value-only `style::StyleError`.
  Protocol identity, operations, descriptors and generic reply envelopes now use
  `protocol`; pool/resource observations use `stats::{PoolStats, Snapshot}`.
  Replace `Reply::encode_with_credit` with `runtime::encoding::encode`; SOURCE
  and STYLE bodies serialize directly without `DataBody`.
  Worker/route/admission/delivery types now use `runtime::{ActorPool, PoolHandle,
  Route, Authority, Scheduler, Ticket, Delivery, Incoming, Rejection, Control,
  ControlDelivery}`; carrier entry points use `transport::{stdio, shared, frame}`.
  Runtime implementation modules and the CONTROL reservation constant are internal.
  Old Rust paths and signatures are not retained. The executable interface,
  `syntax-highlight/v4` JSON/RPC format, resolver revision 3 and advertised
  resource limits are unchanged.

### Fixed

- Report possible execution when a queued worker's reply is lost instead of
  claiming the request definitely did not start. This requires the updated helper;
  older protocol-compatible helpers retain their previous execution evidence.

## [0.3.0] - 2026-11-03

### Breaking changes

- Replace `syntax-highlight/v3` with `syntax-highlight/v4` and resolver revision 3.
  Clients and helpers must implement the same contract; published v3 releases
  remain immutable and are not compatible with v4 clients.
- Remove the native theme catalogue, `.tmTheme` loading, native palettes and
  theme-specific profile definitions. Clients now own their palettes and submit
  generic style rules.

### Added

- Context-qualified generic STYLE rules with nearest-owner matching. Equal-score
  matches use the first applicable declaration independently for foreground,
  background and each font attribute.
- v4 conformance vectors and explicit rule limits: 512 selectors, 4096 paths,
  4096 atoms and 256 KiB of rule-name bytes.

### Changed

- Move theme selection and final palette application to clients and remove the
  unused theme-loading dependencies. SOURCE parsing remains theme-independent.
- Generate release descriptions from this product's versioned changelog instead
  of using a generic asset-packaging description.

## [0.2.0] - 2026-10-25

### Compatibility

- Published `syntax-highlight/v3` baseline with resolver revision 2. Original
  binaries and metadata remain available in
  [Occipital 0.2.0](https://github.com/chpock/pi-tidy-ui/releases/tag/occipital-v0.2.0).
