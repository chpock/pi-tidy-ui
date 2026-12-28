# AFT edit compatibility checks

The SDK suites read [local inputs](../../../tests/fixtures/tool-adapters/aft/edit/inputs.ts).
They do not invoke AFT, need a daemon, or wait for this check.
One response supplies several widths, states and actions.
The UI assertions specify the expected screen independently of what the producer reported.

This runner instead checks whether the selected AFT and Pi still produce the [catalogue](../../../tests/fixtures/tool-adapters/aft/edit/index.json).
It does not import the extension, paint a card or use live Pi settings.
A matching response does not replace a real Pi terminal and session replay when validating a renderer change.
For that boundary, run the separate [local AFT Edit terminal check](../../../docs/testing/ci.md#local-aft-edit-terminal-check)
with the pinned inputs. It loads the published adapter without adding private exports.

## Independent execution

Use the [AFT CI recipe](../../../docs/testing/ci.md#aft-read-and-edit-contracts) to prepare and verify both catalogues for the pinned pair or a fresh nightly pair.
For a standalone run, use the [verified scope](../../../docs/testing/containment.md#verify-the-scope) and an unprivileged Linux x64 user.
Provision Bubblewrap, Node 22.19.0 and the reviewed producers from the catalogue indexes.
The runner needs the AFT executable, the matching `@cortexkit/aft-pi` manifest and bundle (`package.json` and `dist/index.js`), and a self-contained Pi `node_modules` containing `@earendil-works/pi-ai` and `@earendil-works/pi-coding-agent`.
The standalone runner requires the baseline pair and the binary and bundle SHA-256 digests recorded by the [Read index](../../fixtures/tool-adapters/aft/read/index.json).
CI passes an explicit selection; nightly compatibility checks the actual versions and verified archive payload digests rather than substituting the baseline digests.

Run these commands in the resource scope from the checkout.
Both commands mount only system runtime paths and read-only inputs, deny network access and create disposable storage.
It places the projects outside `/tmp` and `/var/tmp`, where AFT can skip backups.
Use a filesystem that enforces ordinary file and directory permissions and supports hard links.
In A18, `setup.hardLink` names a source followed by an alias with identical seed bytes.
Writing through the first name changes what AFT reads through the second name after planning.
This exercises the file-state check without timing an external edit against the running tool.

```sh
bash tests/integration/aft-edit/isolated.sh --checks "$NODE_22_19"
bash tests/integration/aft-edit/isolated.sh "$NODE_22_19" "$AFT_BINARY" "$AFT_PI_PACKAGE" "$PI_MODULES"
```

The first command tests inventory and comparison failures without AFT.
The second reports actual versions and bundle and binary SHA-256 hashes, per-session counts and the actual attempted case IDs.
A pass requires exit zero, a final JSON summary, each catalogue ID exactly once and no failures.
Cases rejected during argument preparation or schema validation still count as attempts, not successful AFT calls.
The runner exposes two private functions in a disposable copy of the bundle to register the real tool and configure the bridge.
An upstream bundle or protocol change may require a harness update rather than an adapter change.
The runner uses Pi schema validation and the registered tool's `execute` method, not the native Pi renderers.
File checks cover names, existence and content after each case and across the session, not permissions or empty directories.
The schema stage is a Pi check; a rejected request never executes the AFT edit.

Nightly uses the same catalogue and comparisons as the baseline run, with versions selected once by the planner.
The gate does not alter the saved inputs or require AFT for SDK rendering tests.
If it fails, repeat with only Pi or only AFT changed to separate schema, producer and harness drift.
Never update snapshots from the check, including when a new field looks harmless.

The baseline requires the AFT 0.74.0 outcomes for [source-relative completed moves](https://github.com/cortexkit/aft/issues/1919), [occupied destinations](https://github.com/cortexkit/aft/issues/1898), [quoted spaces](https://github.com/cortexkit/aft/issues/1890) and [literal POSIX backslashes](https://github.com/cortexkit/aft/issues/1953).
HI10 moves to `HI10/x y` relative to the session root so that both the case and whole-session checks verify the file and hash.
The fresh-destination cases leave the target absent initially and use a non-writable directory to exercise real partial write failures rather than the earlier occupied-destination refusal.
The changed-move budget case keeps a real omitted ordinary edit alongside the recovered bodies in the small-edit controls.

The five `a22` contracts check literal paths, aggregate diff headings and files on disk.
The UI checks also [reproduce the previous ambiguous spelling](../../fixtures/tool-adapters/aft/edit/group.ts) without replacing the current producer response.
The [saved AFT 0.73.3 responses](../../fixtures/tool-adapters/aft/edit-history-0733.json) exercise UI replay only; they are not a second allowed result for any live contract.
They preserve overwritten destinations, partial results, and representative omitted previews from moves that no longer exhaust the budget.

The 0.77.0 baseline requires successful `noOp: true` replies for DF4, DS4, DR6 and DG10.
DG2 rejects `occurrence` on a glob without modifying the files. DB4 reports the overlapping ranges in producer order.
The [six previous Default replies](../../fixtures/tool-adapters/aft/edit-history-0740.json) are for replay only, not alternatives for live comparisons.

## Adding a case

1. Look up a matching request, setup and result first. Reuse that ID across views.
   Add a new `kind: contract` record to a named JSON batch only for a distinct producer scenario.
   Record its unique ID, local folder, edit mode, seed files and setup, arguments, expected stage and complete persisted result or thrown message.
   Record SHA-256 for every surviving regular file relative to the case directory, including empty files. Omit deleted files.
   For example, HC2 and HR1 have the same diff but different `remove_file` flags and different disk outcomes.
2. Keep register dependencies in order within one batch and mode. Declare `setup.requires` when an earlier call supplies state.
   Use a fresh folder for each case. The index lists the expected count per batch.
   `label` is an independent UI expectation. `groups` can reference multiple decisions without duplicating the response.
3. Use `/project/` for the session root only at the start of a Default target path or a Hashline target header path.
   The runner substitutes the actual root in those arguments and in the corresponding path positions in the expected result.
   These positions include `requested_path`, `sourcePath`, classification and tag lines, move source headings and the final path in supported diagnostics.
   Keep `/project/` literal in search strings, replacements, diff bodies, context and quoted user input in errors.
   For a new variable path position, add a focused check and a binding rule rather than replacing text across the response.

   Compare the actual JSON after serialization, normalizing only generated numeric `backup_id` values and generated `op_id` lines in report text.
   A literal `/project/` in the actual response cannot stand in for the concrete session root.
   Keep types, array order, relative paths, absent versus null fields, diff text, counters, outcome flags and errors.
   JS-only prototypes and undefined object properties are not saved fields.
4. Model presentation-only extremes, streaming fragments, corrupt data and diagnostic overlays locally.
   Label those builders or mutations as synthetic. Saved non-contract controls belong in `synthetic.json` with `kind: synthetic` and a reason.
   They cannot establish support for a real producer response. Do not reclassify a failing contract to silence drift.
5. Verify inventory, replay every contract, run the affected SDK suites and compare failure causes as well as totals.
   Review changes to the expected data against actual files and approved behavior before accepting them.
