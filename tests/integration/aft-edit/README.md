# AFT edit compatibility checks

The SDK suites read [local inputs](../../../tests/fixtures/tool-adapters/aft/edit/inputs.ts).
They do not invoke AFT, need a daemon, or wait for this check.
One response supplies several widths, states and actions.
The UI assertions specify the expected screen independently of what the producer reported.

This runner instead checks whether the selected AFT and Pi still produce the [catalogue](../../../tests/fixtures/tool-adapters/aft/edit/index.json).
It does not import the extension, paint a card or use live Pi settings.
A matching response does not replace a real Pi terminal and session replay when validating a renderer change.

## Independent execution

Use the [local containment procedure](../../../docs/testing/containment.md) and an unprivileged Linux user.
Prepare the following inputs outside the run:

- Node 22.19.0 or a compatible version with TypeScript stripping.
- An AFT executable and the matching extracted `@cortexkit/aft-pi` package including `package.json` and `dist/index.js`.
- A separate `node_modules` with the selected Pi packages, including matching `@earendil-works/pi-ai` and `@earendil-works/pi-coding-agent`.
- Bubblewrap with permitted network and PID namespace isolation. Use a self-contained dependency tree without links to outside files.

Run these commands in the resource scope from the checkout.
The second command mounts only system runtime paths and read-only inputs, denies network access and creates disposable storage.
It places the projects outside `/tmp` and `/var/tmp`, where AFT can skip backups.
Use a filesystem that enforces ordinary file and directory permissions and supports hard links.
In A18, `setup.hardLink` names a source followed by an alias with identical seed bytes.
Writing through the first name changes what AFT reads through the second name after planning.
This exercises the file-state check without timing an external edit against the running tool.

```sh
node --experimental-strip-types tests/integration/aft-edit/checks.mjs
bash tests/integration/aft-edit/isolated.sh "$(command -v node)" "$AFT_BINARY" "$AFT_PI_PACKAGE" "$PI_MODULES"
```

The first command tests inventory and comparison failures without AFT.
The second reports actual versions and bundle and binary SHA-256 hashes, per-session counts and a final summary.
A nonzero exit or missing summary is not a pass.
The runner exposes two private functions in a disposable copy of the bundle to register the real tool and configure the bridge.
An upstream bundle or protocol change may require a harness update rather than an adapter change.
The runner uses Pi schema validation and the registered tool's `execute` method, not the native Pi renderers.
File checks cover names, existence and content after each case and across the session, not permissions or empty directories.
The schema stage is a Pi check; a rejected request never executes the AFT edit.

For a future nightly run, resolve latest versions once during preparation and retain the selected versions and hashes in the log.
Run independently of SDK rendering tests, against the same reviewed inputs as the baseline pair.
If it fails, repeat with only Pi or only AFT changed to separate schema, producer and harness drift.
Never update snapshots from the check, including when a new field looks harmless.

For [AFT #1953](https://github.com/cortexkit/aft/issues/1953), compare the five `a22` results, including file names and aggregate diff headings, against the files on disk.
When a release preserves literal Unix backslashes, review the changed contracts rather than accepting either spelling in the runner.
Keep [both UI inputs](../../fixtures/tool-adapters/aft/edit/group.ts) for each case: old sessions can still contain mismatched paths after an upgrade.
The UI checks must exercise both outcomes on every run, regardless of which spelling is in the catalogue.

## Adding a case

1. Look up a matching request, setup and result first. Reuse that ID across views.
   Add a new `kind: contract` record to a named JSON batch only for a distinct producer scenario.
   Record its unique ID, local folder, edit mode, seed files and setup, arguments, expected stage and complete persisted result or thrown message.
   Record SHA-256 for every surviving regular file relative to the case directory, including empty files. Omit deleted files.
   For example, HC2 and HR1 have the same diff but different `remove_file` flags and different disk outcomes.
2. Keep register dependencies in order within one batch and mode. Declare `setup.requires` when an earlier call supplies state.
   Use a fresh folder for each case. The index lists the expected count per batch.
   `label` is an independent UI expectation. `groups` can reference multiple decisions without duplicating the response.
3. Normalize only the reserved project root to `/project/`, generated numeric `backup_id` values and generated `op_id` lines in report text.
   Keep types, array order, relative paths, absent versus null fields, diff text, counters, outcome flags and errors.
   Compare the actual JSON after serialization; JS-only prototypes and undefined object properties are not saved fields.
4. Model presentation-only extremes, streaming fragments, corrupt data and diagnostic overlays locally.
   Label those builders or mutations as synthetic. Saved non-contract controls belong in `synthetic.json` with `kind: synthetic` and a reason.
   They cannot establish support for a real producer response. Do not reclassify a failing contract to silence drift.
5. Verify inventory, replay every contract, run the affected SDK suites and compare failure causes as well as totals.
   Review changes to the expected data against actual files and approved behavior before accepting them.
