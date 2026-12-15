import { captureToolCall, createToolReader, editRequestPatch, editResultObservation, effectiveEditCall, isToolArgs, observeEditRequest,
  readResultObservation, readWarningKey, toolCards } from '../tool-adapters/registry.ts';
import type { ToolCallObservation } from '../tool-adapters/registry.ts';
import type { FileChangeClass, FileGeometryFacts } from '../cards/file-model.ts';
import type { EditResultFacts, FileToolReader, HashlineWork, ToolCallSnapshot, ToolReader } from '../tool-adapters/contracts.ts';
import type { DataGrantFactory } from '../resources/data-budget.ts';
import type { ToolCallStates, ToolCallState } from './tool-call-state.ts';

export type ToolFieldAccessors<Owner> = {
  [Key in keyof ToolCallObservation]-?: (owner: Owner) => ToolCallObservation[Key];
};

interface EditArgumentsPort {
  continuation(args: Record<string, unknown>): object | undefined;
  work?(event: HashlineWork): void;
  layout?(phase: 'build' | 'wrap'): void;
}

function sameKey(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a === b || a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameReadEvidence(call: ToolCallSnapshot, key: readonly unknown[]): boolean {
  let i = 0;
  for (const value of readWarningKey(call)) if (i === key.length || !Object.is(key[i++], value)) return false;
  return i === key.length;
}

export class ToolProducerPresenter<Owner extends object> {
  private readonly fields: ToolFieldAccessors<Owner>;
  private readonly calls: ToolCallStates<Owner>;
  private readonly editArguments?: EditArgumentsPort;

  constructor(fields: ToolFieldAccessors<Owner>, calls: ToolCallStates<Owner>, editArguments?: EditArgumentsPort) {
    this.fields = fields;
    this.calls = calls;
    this.editArguments = editArguments;
  }

  private readInput(owner: Owner, previous?: ToolCallState['input']): NonNullable<ToolCallState['input']> {
    const name = this.fields.name(owner), args = this.fields.args(owner);
    if (previous?.name === name && previous.args === args) return previous;
    const valid = isToolArgs(args);
    return { name, args, valid, kind: valid ? toolCards.get(name)?.kind : undefined };
  }

  private read(owner: Owner, input: NonNullable<ToolCallState['input']>): ToolCallSnapshot {
    return captureToolCall({
      name: input.name,
      id: this.fields.id(owner),
      args: input.args,
      result: this.fields.result(owner),
      partial: this.fields.partial(owner),
      expanded: this.fields.expanded(owner),
      executionStarted: this.fields.executionStarted(owner),
      argsComplete: this.fields.argsComplete(owner),
    });
  }

  capture(owner: Owner): ToolCallSnapshot {
    const state = this.state(owner);
    return state.snapshot ??= this.read(owner, state.input ??= this.readInput(owner));
  }

  private state(owner: Owner): ToolCallState { return this.calls.observe(owner, this.fields.id(owner)); }

  updating(owner: Owner): boolean { return !!this.calls.peek(owner)?.nativeUpdateDepth; }

  hasUnobservedNativeInputs(owner: Owner): boolean { return this.calls.peek(owner)?.nativeInputsDirty === true; }

  noteDetachedUpdate(owner: Owner): void {
    const retained = this.calls.peek(owner);
    if (retained) retained.nativeInputsDirty = true;
  }

  nativeUpdate<T>(owner: Owner, inputsMayHaveChanged: boolean, apply: () => T): T {
    const state = this.state(owner);
    if (inputsMayHaveChanged) state.nativeInputsDirty = true;
    state.nativeUpdateDepth = (state.nativeUpdateDepth ?? 0) + 1;
    try { return apply(); }
    finally { state.nativeUpdateDepth--; }
  }

  refresh(owner: Owner, refreshInputs = false, editContext?: { cwd: string | undefined }): ToolCallSnapshot {
    const current = this.state(owner);
    const input = this.readInput(owner, current.input), observed = this.read(owner, input);
    const inputsMayHaveChanged = refreshInputs || current.nativeInputsDirty === true;
    current.nativeInputsDirty = false;
    if (current.input && current.input.name !== input.name) this.calls.detach(owner);
    const state = this.calls.observe(owner, observed.id), prior = state.snapshot;
    state.input = input;
    const fresh = inputsMayHaveChanged || !prior || prior.args !== observed.args || prior.result !== observed.result ||
      prior.name !== observed.name || prior.partial !== observed.partial ||
      (state.editResultFailed ?? prior.resultFailed) !== observed.resultFailed;
    let next = observed;
    if (editContext && input.valid && input.kind === 'edit') {
      if (fresh || state.editResultFailed === undefined) next = effectiveEditCall(observed);
      else if (prior?.resultFailed && !observed.resultFailed) next = { ...observed, resultFailed: true };
      state.editResultFailed = observed.resultFailed;
    }
    if (inputsMayHaveChanged || !prior || prior.args !== next.args || prior.result !== next.result || prior.name !== next.name ||
      prior.expanded !== next.expanded || prior.partial !== next.partial || prior.executionStarted !== next.executionStarted ||
      prior.argsComplete !== next.argsComplete || prior.resultFailed !== next.resultFailed) {
      const changedInput = inputsMayHaveChanged || !prior || prior.args !== next.args || prior.result !== next.result ||
        prior.name !== next.name || prior.partial !== next.partial || prior.resultFailed !== next.resultFailed;
      state.snapshot = next;
      // File readers interpret saved data and finality, not the UI's expansion flag.
      if (changedInput || input.kind === 'bash') state.reader = undefined;
      if (changedInput && state.editEffects) this.calls.replaceEditEffects(owner);
      if (changedInput && state.readEffects && (!input.valid || !sameReadEvidence(next, state.readEffects.key)))
        this.calls.replaceReadEffects(owner);
      if (inputsMayHaveChanged || prior?.result !== next.result) state.hasImage = undefined;
      if (changedInput && (state.fileChange || state.fileGeometry)) {
        const reader = this.reader(owner);
        const file = reader?.kind !== 'bash' && reader?.kind !== 'read' && reader?.succeeded ? reader : undefined;
        if (state.fileChange) {
          const key = file?.changeIdentity?.();
          if (!key || !sameKey(key, state.fileChange.key)) state.fileChange = undefined;
        }
        if (state.fileGeometry && (!file || !sameKey(file.source('full'), state.fileGeometry.key))) state.fileGeometry = undefined;
      }
    }
    return state.snapshot!;
  }

  editResult(owner: Owner): EditResultFacts | undefined { return this.calls.peek(owner)?.editEffects?.facts; }

  expireEditDirectory(owner: Owner, cwd: string | undefined): boolean {
    const state = this.calls.peek(owner);
    if (!state?.editEffects?.facts || state.editEffects.cwd === cwd) return false;
    this.calls.replaceEditEffects(owner, { cwd, facts: { denied: true } });
    state.reader = undefined;
    return true;
  }

  observeEditResult(owner: Owner, cwd: string | undefined, fund: DataGrantFactory, current: () => boolean, retry = false): boolean {
    const call = this.capture(owner);
    if (call.name !== 'edit' || !call.hasResult || call.partial || call.resultFailed) return false;
    const state = this.state(owner), prior = state.editEffects;
    if (prior && prior.cwd === cwd && !(retry && prior.facts && 'denied' in prior.facts)) return false;
    const prepare = editResultObservation(call, cwd);
    const scratch = prepare && fund(prepare.scratch);
    try {
      const result = scratch && prepare.read();
      if (!current() || this.calls.peek(owner) !== state || state.snapshot !== call || state.editEffects !== prior) return false;
      const facts = result ? { outcome: result.outcome, summary: result.summary } : prepare && !scratch ? { denied: true } as const : undefined;
      this.calls.replaceEditEffects(owner, { cwd, facts, receipt: scratch && result ? scratch.consume(result.bytes) : undefined });
      state.reader = undefined;
      return !!facts || !!prior?.facts;
    } finally { scratch?.close(); }
  }

  readWarning(owner: Owner): string | undefined { return this.calls.peek(owner)?.readEffects?.limitation?.summaryStatus; }

  observeReadResult(owner: Owner, fund: DataGrantFactory, current: () => boolean): boolean {
    const call = this.capture(owner), state = this.state(owner);
    if (state.readEffects) return false;
    const prepare = readResultObservation(call);
    const stillCurrent = () => current() && this.calls.peek(owner) === state && state.snapshot === call && !state.readEffects;
    if (!prepare || !stillCurrent()) return false;
    const scratch = fund(prepare.scratch);
    if (!scratch) return false;
    try {
      if (!stillCurrent()) return false;
      const key = [...readWarningKey(call)], limitation = prepare.read();
      if (!stillCurrent() || !sameReadEvidence(call, key)) return false;
      this.calls.replaceReadEffects(owner, { key, limitation, receipt: prepare.keyBytes ? scratch.consume(prepare.keyBytes) : undefined });
      if (limitation) state.reader = undefined;
      return limitation !== undefined;
    } finally { scratch.close(); }
  }

  observeRequest(owner: Owner, cwd: string | undefined): void {
    const call = this.capture(owner);
    if (call.name !== 'edit') return;
    const state = this.state(owner), prior = state.editInput;
    const final = call.argsComplete || call.hasResult && !call.partial;
    const patch = editRequestPatch(call);
    const sameObject = prior && prior.args === call.args;
    const unchanged = sameObject && prior.patch === patch;
    if (unchanged && prior.final === final) return;
    if (unchanged && final) {
      state.editRequest?.finish();
    } else {
      const stamp = isToolArgs(call.args) ? this.editArguments?.continuation(call.args) : undefined;
      state.editRequest = observeEditRequest(patch, state.editRequest, sameObject ? undefined : prior?.patch, stamp, final, cwd, this.editArguments?.work);
    }
    // Borrow only the current immutable value. Pi may mutate the object before delivering a new one.
    state.editInput = { args: call.args, patch, final };
    state.requestLabel = { cwd, text: state.editRequest?.label(cwd, () => this.editArguments?.layout?.('build')) };
  }

  requestLabel(owner: Owner, cwd: string | undefined): string | undefined {
    const state = this.calls.peek(owner);
    if (!state?.editRequest?.recognized) return undefined;
    if (state.requestLabel?.cwd !== cwd || !state.requestLabel)
      state.requestLabel = { cwd, text: state.editRequest.label(cwd, () => this.editArguments?.layout?.('build')) };
    return state.requestLabel.text;
  }

  wrapRequest(): void { this.editArguments?.layout?.('wrap'); }

  selection(owner: Owner): Readonly<Pick<NonNullable<ToolCallState['input']>, 'name' | 'valid' | 'kind'>> {
    const state = this.state(owner);
    return state.input ??= this.readInput(owner);
  }

  kind(owner: Owner) { return this.selection(owner).kind; }

  hasImage(owner: Owner): boolean {
    const result = this.capture(owner).result;
    if (!result) return false;
    const state = this.state(owner);
    return state.hasImage ??= result.content?.some(part => part.type === 'image') ?? false;
  }

  fileChange(owner: Owner): FileChangeClass | null | undefined { return this.state(owner).fileChange?.value; }

  acceptFileChange(owner: Owner, reader: FileToolReader, key: readonly unknown[], value: FileChangeClass | null): void {
    const state = this.calls.peek(owner);
    if (state?.reader === reader && reader.call.id === this.fields.id(owner)) state.fileChange = { key, value };
  }

  fileGeometry(owner: Owner, key: readonly unknown[]): FileGeometryFacts | undefined {
    const memo = this.state(owner).fileGeometry;
    return memo && sameKey(memo.key, key) ? memo.value : undefined;
  }

  acceptFileGeometry(owner: Owner, reader: FileToolReader, key: readonly unknown[], value: FileGeometryFacts): void {
    const state = this.calls.peek(owner);
    if (state?.reader === reader && reader.call.id === this.fields.id(owner)) state.fileGeometry = { key, value };
  }

  reader(owner: Owner): ToolReader | undefined {
    const call = this.capture(owner), state = this.state(owner);
    if (state.reader === undefined) state.reader = createToolReader(call, state.editEffects?.facts, state.readEffects?.limitation) ?? null;
    return state.reader ?? undefined;
  }
}
