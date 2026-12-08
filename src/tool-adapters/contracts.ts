import type { BashDisplayReader, FileDisplayReader } from '../cards/display-input.ts';
import type { FileDiagnosticsObservation } from '../cards/file-model.ts';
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
  readonly resultFailed: boolean;
  readonly hasResult: boolean;
}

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
  readonly diffOmitted?: true;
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
  create(call: ToolCallSnapshot): ToolReader;
}
