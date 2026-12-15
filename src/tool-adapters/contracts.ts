import type { BashDisplayReader, FileDisplayReader } from '../cards/display-input.ts';
import type { EditResultSummary, ToolResultSummary, FileDiagnosticsObservation, FileEditGroup, FileLimitNotice } from '../cards/file-model.ts';
import type { FilePreviewMode } from '../cards/file-preview-mode.ts';

export interface SavedToolResult {
  readonly content?: readonly { readonly type: string; readonly text?: string }[];
  readonly isError?: boolean;
  readonly details?: unknown;
  readonly role?: unknown;
}

export interface ToolCallSnapshot {
  readonly name: string;
  readonly id: string;
  readonly args: Record<string, unknown>;
  readonly result?: SavedToolResult;
  readonly partial: boolean;
  readonly expanded: boolean;
  readonly executionStarted: boolean;
  readonly argsComplete: boolean;
  /** Effective presentation error; may also be a confirmed single-file edit rollback. */
  readonly resultFailed: boolean;
  readonly hasResult: boolean;
}

export interface HashlineWork {
  readonly parsed: number;
  readonly compared: number;
  readonly continued: 'parser' | 'prefix' | 'reset';
}

export interface EditRequestProgress {
  readonly recognized: boolean;
  update(patch: string, previous: string | undefined, generation: object | undefined, final: boolean,
    cwd: string | undefined, observe?: (work: HashlineWork) => void): EditRequestProgress;
  finish(): void;
  label(cwd: string | undefined, built?: () => void): string | undefined;
}

export type EditOutcome = FileEditGroup | { readonly state: 'unknown' | 'unavailable'; readonly operations: readonly []; readonly diffOmitted: false };
export type EditResultFacts = { readonly outcome: EditOutcome; readonly summary?: EditResultSummary } | { readonly denied: true };

export interface FileDetailSource {
  readonly prefix: string;
  readonly text: string;
}

export interface PendingFileDetail {
  readonly text: string;
  readonly omitted: boolean;
  readonly error: boolean;
  readonly pending: boolean;
}

export interface FileToolReader extends FileDisplayReader {
  readonly call: ToolCallSnapshot;
  readonly argsRef: Record<string, unknown>;
  readonly resultRef?: SavedToolResult;
  readonly editOutcome?: EditOutcome;
  readonly diffOmitted?: true;
  readonly compactResultSummary?: ToolResultSummary;
  path(): string | undefined;
  /** Edit/Write identify saved body inputs independently of the selected view. Read can select different inputs. */
  source(mode: FilePreviewMode): readonly unknown[];
  diagnostics(mode: FilePreviewMode): FileDiagnosticsObservation;
  compactNotice?(): string | undefined;
  service(cwd: string | undefined, mode: FilePreviewMode): readonly unknown[];
  summaryArgs(): Record<string, unknown>;
  changeIdentity?(): readonly unknown[];
  pendingDetail(mode: FilePreviewMode): PendingFileDetail;
  errorSources(): Iterable<FileDetailSource>;
}

export interface BashToolReader extends BashDisplayReader {
  readonly kind: 'bash';
  readonly call: ToolCallSnapshot;
  readonly argsRef: Record<string, unknown>;
  readonly resultRef?: SavedToolResult;
  readonly failed: boolean;
  readonly succeeded: boolean;
  path(): undefined;
  source(): readonly unknown[];
  service(directory: string | undefined): readonly unknown[];
  summaryArgs(): Record<string, unknown>;
  directory(cwd: string | undefined): string | undefined | null;
  hasCommand(): boolean;
  isComplete(live: boolean): boolean;
  failurePhase(): 'formation' | 'execution' | undefined;
}

export type ToolReader = FileToolReader | BashToolReader;
export type ToolCardKind = ToolReader['kind'];

export interface ToolAdapter {
  matches(call: ToolCallSnapshot): boolean;
  create(call: ToolCallSnapshot, verifiedReadLimit?: FileLimitNotice): ToolReader;
}
