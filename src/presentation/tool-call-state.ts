import type { FileChangeClass, FileGeometryFacts, FileLimitNotice } from '../cards/file-model.ts';
import type { FilePreviewMode } from '../cards/file-preview-mode.ts';
import type { EditRequestProgress, EditResultFacts, ToolCallSnapshot, ToolReader, ToolCardKind } from '../tool-adapters/contracts.ts';
import type { DataCleanupReceipt } from '../resources/data-budget.ts';

export interface FilePreviewCandidate<Owner extends object> {
  owner: Owner;
  toolCallId: string;
  order: number;
}

export type ToolCallState = {
  input?: { name: string; args: ToolCallSnapshot['args']; valid: boolean; kind?: ToolCardKind };
  snapshot?: ToolCallSnapshot;
  editResultFailed?: boolean;
  editEffects?: { cwd: string | undefined; facts?: EditResultFacts; receipt?: DataCleanupReceipt };
  readEffects?: { key: readonly unknown[]; limitation?: FileLimitNotice; receipt?: DataCleanupReceipt };
  reader?: ToolReader | null;
  editRequest?: EditRequestProgress;
  editInput?: { args: ToolCallSnapshot['args']; patch: string | undefined; final: boolean };
  requestLabel?: { cwd: string | undefined; text: string | undefined };
  hasImage?: boolean;
  fileChange?: { key: readonly unknown[]; value: FileChangeClass | null };
  fileGeometry?: { key: readonly unknown[]; value: FileGeometryFacts };
  manualView?: FilePreviewMode;
  currentTurn?: object;
  nativeUpdateDepth?: number;
  nativeInputsDirty?: boolean;
};

type OwnerRecord<Owner extends object> = {
  reference: WeakRef<Owner>;
  toolCallId: string;
  order: number;
};
type RecordEntry<Owner extends object> = { membership: OwnerRecord<Owner>; state: ToolCallState };

export class ToolCallStates<Owner extends object> {
  private records = new WeakMap<Owner, RecordEntry<Owner>>();
  private readonly receipts = new Set<DataCleanupReceipt>();
  private readonly collected = new FinalizationRegistry<DataCleanupReceipt>(receipt => {
    if (this.receipts.delete(receipt)) receipt.release();
  });
  // The rolling window tracks owners, never their observations or resources.
  private automatic: OwnerRecord<Owner>[] = [];
  private current: OwnerRecord<Owner>[] = [];
  private pending = new Set<string>();
  private awaitingCompletion = new Map<string, OwnerRecord<Owner>>();
  private turn: object | undefined;
  private nextOrder = 0;

  observe(owner: Owner, toolCallId: string): ToolCallState {
    const existing = this.records.get(owner);
    if (existing?.membership.toolCallId === toolCallId) return existing.state;
    if (existing) this.detach(owner);
    const membership = { reference: new WeakRef(owner), toolCallId, order: this.nextOrder++ };
    const state: ToolCallState = {};
    this.records.set(owner, { membership, state });
    return state;
  }

  peek(owner: Owner): ToolCallState | undefined { return this.records.get(owner)?.state; }

  private replaceReceipt(old: DataCleanupReceipt | undefined, receipt: DataCleanupReceipt | undefined, owner: Owner): void {
    if (old) { this.collected.unregister(old); this.receipts.delete(old); old.release(); }
    if (receipt) {
      this.receipts.add(receipt);
      this.collected.register(owner, receipt, receipt);
    }
  }

  replaceEditEffects(owner: Owner, value?: ToolCallState['editEffects']): void {
    const state = this.peek(owner);
    if (!state) { value?.receipt?.release(); return; }
    this.replaceReceipt(state.editEffects?.receipt, value?.receipt, owner);
    state.editEffects = value;
  }

  replaceReadEffects(owner: Owner, value?: ToolCallState['readEffects']): void {
    const state = this.peek(owner);
    if (!state) { value?.receipt?.release(); return; }
    this.replaceReceipt(state.readEffects?.receipt, value?.receipt, owner);
    state.readEffects = value;
  }

  beginTurn(): void {
    this.clearCurrentTurn();
    this.turn = {};
  }

  completed(toolCallId: string): Owner | undefined {
    if (!this.turn) return;
    this.pending.add(toolCallId);
    const waiting = this.awaitingCompletion.get(toolCallId);
    this.awaitingCompletion.delete(toolCallId);
    const owner = waiting?.reference.deref();
    if (owner && this.records.get(owner)?.membership === waiting) return owner;
  }

  finalize(owner: Owner, toolCallId: string): boolean {
    const record = this.records.get(owner);
    if (!this.turn || !record || record.membership.toolCallId !== toolCallId || record.state.currentTurn === this.turn) return false;
    if (!this.pending.delete(toolCallId)) {
      this.awaitingCompletion.set(toolCallId, record.membership);
      return false;
    }
    this.awaitingCompletion.delete(toolCallId);
    record.state.currentTurn = this.turn;
    this.current.push(record.membership);
    return true;
  }

  isCurrentSuccess(owner: Owner, toolCallId: string): boolean {
    const record = this.records.get(owner);
    return !!this.turn && record?.membership.toolCallId === toolCallId && record.state.currentTurn === this.turn;
  }

  mode(owner: Owner, toolCallId: string, globallyExpanded: boolean): FilePreviewMode {
    if (globallyExpanded) return 'full';
    const record = this.records.get(owner);
    if (!record || record.membership.toolCallId !== toolCallId) return 'preview';
    return record.state.manualView ?? (this.isCurrentSuccess(owner, toolCallId) || this.automatic.includes(record.membership) ? 'full' : 'preview');
  }

  toggle(owner: Owner, toolCallId: string, globallyExpanded: boolean): FilePreviewMode {
    const next = this.mode(owner, toolCallId, globallyExpanded) === 'full' ? 'preview' : 'full';
    this.observe(owner, toolCallId).manualView = next;
    return next;
  }

  candidates(): FilePreviewCandidate<Owner>[] {
    const entries = new Map<Owner, OwnerRecord<Owner>>();
    for (const record of [...this.automatic, ...this.current]) {
      const owner = record.reference.deref();
      if (owner && this.records.get(owner)?.membership === record) entries.set(owner, record);
    }
    return [...entries].map(([owner, record]) => ({ owner, toolCallId: record.toolCallId, order: record.order }))
      .sort((a, b) => a.order - b.order);
  }

  finishTurn(attached: readonly FilePreviewCandidate<Owner>[]): void {
    if (!this.turn) return;
    const allowed = new Map(attached.map(({ owner, toolCallId }) => [owner, toolCallId]));
    const entries = new Map<Owner, OwnerRecord<Owner>>();
    for (const record of [...this.automatic, ...this.current]) {
      const owner = record.reference.deref();
      if (owner && this.records.get(owner)?.membership === record && allowed.get(owner) === record.toolCallId) entries.set(owner, record);
    }
    this.automatic = [...entries.values()].sort((a, b) => a.order - b.order).slice(-10);
    this.clearCurrentTurn();
    this.turn = undefined;
  }

  detach(owner: Owner): void {
    const record = this.records.get(owner)?.membership;
    if (!record) return;
    this.replaceEditEffects(owner);
    this.replaceReadEffects(owner);
    this.automatic = this.automatic.filter(entry => entry !== record);
    this.current = this.current.filter(entry => entry !== record);
    if (this.awaitingCompletion.get(record.toolCallId) === record) this.awaitingCompletion.delete(record.toolCallId);
    this.records.delete(owner);
  }

  reset(): void {
    for (const receipt of this.receipts) { this.collected.unregister(receipt); receipt.release(); }
    this.receipts.clear();
    this.automatic = [];
    this.current = [];
    this.records = new WeakMap();
    this.clearCurrentTurn();
    this.turn = undefined;
    this.nextOrder = 0;
  }

  private clearCurrentTurn(): void {
    this.current = [];
    this.pending.clear();
    this.awaitingCompletion.clear();
  }
}
