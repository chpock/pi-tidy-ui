import type { ToolCallSnapshot, ToolCardKind } from '../../tool-adapters/contracts.ts';
import type { EditResultSummary, ToolResultSummary } from '../../cards/file-model.ts';
import type { ToolProducerPresenter } from '../tool-producers.ts';
import type { ToolCallStates } from '../tool-call-state.ts';
import { selectToolPresentationIntent, type ToolPresentationIntent } from './tool-intents.ts';

export interface ToolPresentationFacts<Owner> {
  active(): boolean;
  expanded(owner: Owner): boolean;
  hidden(owner: Owner): boolean;
  attached(owner: Owner): boolean;
}

export interface ToolPresentationOverrides {
  cards: ReadonlySet<string>;
  compact: ReadonlySet<string>;
  native: ReadonlySet<string>;
}

const deniedEdit: EditResultSummary = { suffix: '[file details exceed the current geometry budget]' };

export class ToolPresentationPolicy<Owner extends object> {
  private readonly producer: ToolProducerPresenter<Owner>;
  private readonly fileViews: Pick<ToolCallStates<Owner>, 'mode'>;
  private readonly facts: ToolPresentationFacts<Owner>;
  private readonly overrides: ToolPresentationOverrides;

  constructor(producer: ToolProducerPresenter<Owner>, fileViews: Pick<ToolCallStates<Owner>, 'mode'>,
    facts: ToolPresentationFacts<Owner>, overrides: ToolPresentationOverrides) {
    this.producer = producer;
    this.fileViews = fileViews;
    this.facts = facts;
    this.overrides = overrides;
  }

  kind(owner: Owner): ToolCardKind | undefined {
    return this.producer.kind(owner);
  }

  fileTool(owner: Owner): boolean {
    const kind = this.kind(owner);
    return kind === 'edit' || kind === 'write';
  }

  filePresentationTool(owner: Owner): boolean {
    const kind = this.kind(owner);
    return kind === 'read' || kind === 'edit' || kind === 'write';
  }

  fileSucceeded(owner: Owner): boolean {
    const call = this.producer.capture(owner), kind = this.kind(owner);
    const fileKind = kind === 'read' || kind === 'edit' || kind === 'write';
    return fileKind && call.hasResult && !call.partial && !call.resultFailed;
  }

  observeEditResult(owner: Owner): boolean {
    return this.kind(owner) === 'edit' && this.facts.active() && !this.hasImage(owner);
  }

  observeReadResult(owner: Owner): boolean {
    if (this.kind(owner) !== 'read' || !this.facts.active() || this.facts.hidden(owner)) return false;
    const { name, hasResult, partial, resultFailed } = this.producer.capture(owner);
    return hasResult && !partial && !resultFailed && (this.overrides.compact.has(name) || !this.overrides.native.has(name)) && !this.hasImage(owner);
  }

  editSummary(owner: Owner): EditResultSummary | undefined {
    const facts = this.producer.editResult(owner);
    return facts && this.facts.active() && !this.facts.hidden(owner) && !this.overrides.compact.has('edit') && !this.overrides.native.has('edit')
      && !this.hasImage(owner) ? 'denied' in facts ? deniedEdit : facts.summary : undefined;
  }

  resultSummary(owner: Owner): ToolResultSummary | undefined {
    const edit = this.editSummary(owner);
    if (edit) return edit;
    const call = this.producer.capture(owner);
    if (this.kind(owner) !== 'read' || !call.hasResult || call.partial || call.resultFailed ||
        !this.facts.active() || this.facts.hidden(owner) ||
        !this.overrides.compact.has(call.name) && this.overrides.native.has(call.name)) return undefined;
    const reader = this.producer.reader(owner);
    return reader?.kind === 'read' ? reader.compactResultSummary : undefined;
  }

  automaticFile(owner: Owner): boolean {
    if (!this.fileTool(owner) || !this.fileSucceeded(owner) || this.hasImage(owner)) return false;
    const result = this.producer.editResult(owner);
    return !result || 'outcome' in result && !result.summary;
  }

  fileDiffOmitted(owner: Owner): boolean {
    const reader = this.producer.reader(owner);
    return reader?.kind === 'edit' && reader.diffOmitted === true;
  }

  fileServiceOnly(owner: Owner): boolean {
    const reader = this.producer.reader(owner);
    return reader?.kind !== 'bash' && (reader?.diffOmitted === true || reader?.limitation?.noBody === true && !this.hasImage(owner));
  }

  hasImage(owner: Owner): boolean {
    return this.producer.hasImage(owner);
  }

  filePresentationEligible(owner: Owner): boolean {
    const call = this.producer.capture(owner);
    return this.fileEligible(owner, call, this.kind(owner));
  }

  private fileEligible(owner: Owner, call: ToolCallSnapshot, kind: ToolCardKind | undefined): boolean {
    if (kind !== 'read' && kind !== 'edit' && kind !== 'write') return false;
    if (!this.facts.active() || this.facts.hidden(owner)) return false;
    if (kind === 'read' ? !this.overrides.compact.has(call.name) && this.overrides.native.has(call.name)
      : this.overrides.compact.has(call.name) || this.overrides.native.has(call.name)) return false;
    if (kind === 'edit') {
      const result = this.producer.editResult(owner);
      if (result) return 'outcome' in result && !result.summary && !this.hasImage(owner);
    }
    if (kind === 'read' && call.hasResult && !call.partial && !call.resultFailed) {
      const reader = this.producer.reader(owner);
      if (reader?.kind === 'read' && reader.compactResultSummary) return false;
    }
    if (call.hasResult && !call.partial && !call.resultFailed && !this.producer.reader(owner)?.path()) return false;
    return kind === 'read' || !this.hasImage(owner);
  }

  readPresentationMode(owner: Owner): 'full' | undefined {
    const call = this.producer.capture(owner);
    return this.kind(owner) === 'read' && this.fileEligible(owner, call, 'read') && this.facts.expanded(owner) ? 'full' : undefined;
  }

  filePreviewMode(owner: Owner): 'preview' | 'full' | undefined {
    const call = this.producer.capture(owner), kind = this.kind(owner);
    return kind === 'edit' || kind === 'write' ? this.fileModeFrom(owner, call, kind) : undefined;
  }

  fileMode(owner: Owner): 'preview' | 'full' | undefined {
    const call = this.producer.capture(owner);
    return this.fileModeFrom(owner, call, this.kind(owner));
  }

  private fileModeFrom(owner: Owner, call: ToolCallSnapshot, kind: ToolCardKind | undefined): 'preview' | 'full' | undefined {
    if (!this.fileEligible(owner, call, kind)) return undefined;
    if (kind === 'read') return this.facts.expanded(owner) ? 'full' : undefined;
    return this.fileViews.mode(owner, call.id, call.expanded);
  }

  eligible(owner: Owner): boolean {
    if (!this.facts.active() || this.facts.hidden(owner)) return false;
    if (this.resultSummary(owner)) return true;
    if (this.facts.expanded(owner)) return false;
    const { name, kind, valid } = this.producer.selection(owner);
    if (!valid) return false;
    const selected = kind === 'read'
      ? this.overrides.compact.has(name) || !this.overrides.native.has(name)
      : this.overrides.compact.has(name) || !this.overrides.cards.has(name) ||
        ((kind === 'edit' || kind === 'write') && !this.overrides.native.has(name) && !this.fileSucceeded(owner));
    return selected && (kind === 'read' || !this.hasImage(owner));
  }

  bashSourceSelected(owner: Owner): boolean {
    const { name } = this.producer.selection(owner);
    return !this.overrides.compact.has(name) && !this.overrides.native.has(name);
  }

  ownedBash(owner: Owner): boolean {
    if (!this.facts.active()) return false;
    const { name, kind } = this.producer.selection(owner);
    return kind === 'bash' && !this.facts.hidden(owner) && !this.overrides.compact.has(name) && !this.overrides.native.has(name) &&
      !this.hasImage(owner) && this.facts.attached(owner);
  }

  compactIntent(owner: Owner, width: number): boolean {
    if (!this.eligible(owner)) return false;
    return width < 1 || selectToolPresentationIntent(width, false, false, true) === 'compact';
  }

  bashIntent(owner: Owner, width: number): boolean {
    return this.ownedBash(owner) && selectToolPresentationIntent(width, false, true, false) === 'bash';
  }

  fileIntent(owner: Owner, width: number): ToolPresentationIntent {
    const call = this.producer.capture(owner), kind = this.kind(owner);
    const selected = this.fileEligible(owner, call, kind) && (kind !== 'read' || this.facts.expanded(owner) ||
      call.hasResult && !call.partial && !call.resultFailed && this.fileServiceOnly(owner));
    return selectToolPresentationIntent(width, selected, false, false);
  }
}
