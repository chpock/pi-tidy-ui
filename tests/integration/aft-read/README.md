# AFT read compatibility check

The SDK suites consume the fixed [AFT read catalogue](../../fixtures/tool-adapters/aft/read/index.json).
They do not invoke AFT, need a daemon, or wait for this producer check.

This runner checks whether the selected AFT and Pi still produce every saved response in that catalogue.
It does not import pi-tidy-ui, paint a card, read live configuration, or rewrite expected results.
A match does not replace the real Pi terminal and session-replay checks for a renderer change.

## Independent execution

Use the [AFT CI recipe](../../../docs/testing/ci.md#aft-read-and-edit-contracts) to prepare and verify both catalogues for the pinned pair or a fresh nightly pair.
For a standalone run, use the [verified scope](../../../docs/testing/containment.md#verify-the-scope) and an unprivileged Linux x64 user.
Provision Bubblewrap, Node 22.19.0 with TypeScript stripping and the reviewed producers from [the catalogue index](../../fixtures/tool-adapters/aft/read/index.json).
The runner needs the AFT executable, the matching `@cortexkit/aft-pi` manifest and bundle (`package.json` and `dist/index.js`), and the selected Pi `node_modules` graph containing `@earendil-works/pi-coding-agent` and `@earendil-works/pi-ai`.

The node_modules graph must have no links that resolve outside it.
The standalone runner refuses version or digest drift from the catalogue pair.
CI passes its selection explicitly through the cleared sandbox environment.
Compatibility mode admits only the selected versions and the digests prepared from the verified npm archives.
The sandbox uses separate network and PID namespaces, mounts selected inputs read-only, and creates disposable storage outside `/tmp` and `/var/tmp`.
Each mode gets a fresh project and each read case gets a fresh directory within it.
The runner hashes the source files before and after execution.

Run these commands in the project's verified resource scope:

```sh
bash tests/integration/aft-read/isolated.sh --checks "$NODE_22_19"
bash tests/integration/aft-read/isolated.sh \
  "$NODE_22_19" "$AFT_BINARY" "$AFT_PI_PACKAGE" "$PI_MODULES"
```

The first command checks inventory, paired contract data, exact comparison, path normalization and negative controls without AFT.
The second registers the actual AFT Pi `read` tool, applies its argument preparation, validates the arguments with the selected Pi SDK and calls the registered `execute` method against the actual AFT process.
Default and Hashline modes use separate fresh AFT processes and controlled projects.
Both use the same Pi surface (`hoistRead: true`, `hoistEdit: true`; write and grep are not hoisted).
The runner calls the pinned bundle's `piHashlineEffective(config, surface)` and checks the expected mode and registration of both `read` and `edit`.
It passes the derived mode to the adapter context and the bridge, and executes `read` only.
For ordinary Hashline results, the runner verifies the four-digit tag and exact terminated header in saved text and details.
For `H-empty-range` and `H-scan-before-range`, it instead requires an absent tag, the exact unavailable reason and the returned path.

A pass requires exit zero, a final JSON summary with no failures, and every catalogue ID exactly once in `executedIds`.
The catalogue currently contains 23 cases in each mode.
The runner compares all serialized result fields, including optional-field presence, error text, notices, line endings, counters, array order and `structuredContent`.
Only `details.requested_path` and the matching Hashline header in `details.content`, `details.text` and saved text are normalized from the isolated project root to `/project`.
Other source strings and paths are not rewritten.

For AFT 0.77.0, compare the visible Default page and the longer `details.content` separately in `D-many`.
Keep the Hashline line-limit notice in `H-many` and the empty intervals in both `scan-before-range` cases.
The [four previous results](../../fixtures/tool-adapters/aft/read-history-0740.json) exercise saved sessions only and never participate in the producer comparison.

## Capturing or changing a contract

The checked-in catalogue is immutable input to the comparison runner; it has no update mode.
To propose a new contract, prepare a fresh offline capture with the exact AFT, adapter bundle, Pi graph and Node versions recorded in `index.json`.
Seed a new controlled file for each mode, register and execute the actual Pi `read` tool, and retain the complete result or thrown error, arguments, stage, source bytes and binary/bundle identities.
Repeat the capture in a second fresh project and compare the complete normalized results before editing the fixture.
Review path/header consistency and every result field; the comparison runner must continue to pass without modifying the catalogue.
Keep malformed, conflicting, or presentation-only controls in `synthetic.json`, labelled with why they cannot be emitted by the real producer.

Do not normalize transport IDs, notice text, source whitespace, request paths, tags, counters, line endings, missing-versus-null fields or any other discrepancy to make a case pass.
For a failure, use the mode, case ID, phase and first differing field in the failure report.
Resolve mismatched versions or hashes before interpreting a contract comparison.
To investigate a producer change, use explicit compatibility selections that vary only Pi or only AFT and retain the prepared package identities.
Never accept a changed result merely because the new output is plausible.
