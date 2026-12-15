export type FileChangeClass = 'Edited' | 'Created' | 'Replaced' | 'Wrote';
export type FileGeometryFacts = { readonly digits: number; readonly mixed: boolean };
export type FilePreparationFacts = { readonly change?: FileChangeClass | null; readonly geometry?: FileGeometryFacts };
export type FileLimitNotice = {
  readonly status: string;
  readonly summaryStatus?: string;
  readonly explanation?: string;
  readonly noBody: boolean;
};
export interface FileDiagnosticPreview {
  readonly total: number;
  readonly candidates: readonly FileDiagnostic[];
}
export type FileDiagnosticsObservation = readonly unknown[] | boolean | FileDiagnosticPreview;
export interface FileDiagnostic {
  readonly line?: number;
  readonly message: string;
}
export interface FileServiceMetadata {
  readonly limitation?: FileLimitNotice;
  readonly editCounts?: FileLineCounts;
  diagnosticText(): readonly FileDiagnostic[];
  note(view: Pick<FileView, 'label' | 'mode'>): string | undefined;
}

export interface ToolResultSummary {
  readonly label?: string;
  readonly suffix: string;
}

export type EditResultSummary = ToolResultSummary;

export interface FileLineCounts {
  readonly additions: number;
  readonly deletions: number;
}
export type FileEditOperation =
  | { readonly action: 'edit'; readonly path: string; readonly diff?: string | false; readonly counts?: FileLineCounts }
  | { readonly action: 'delete' | 'unchanged'; readonly path: string }
  | { readonly action: 'move'; readonly path: string; readonly destination: string };
export type FileEditStop = {
  readonly action: 'edit' | 'write' | 'delete' | 'move';
  readonly path: string;
  readonly destination?: string;
  readonly reason: 'source-removal' | 'destination-write' | 'uncertain-write' | 'backup' | 'file-state' | 'unspecified';
};
export type FileEditGroup = { readonly operations: readonly FileEditOperation[]; readonly diffOmitted: boolean } & (
  | { readonly state: 'complete'; readonly unknownOperations: boolean }
  | { readonly state: 'stopped'; readonly stop?: FileEditStop }
);

export type FileCardInput = {
  readonly kind: 'read' | 'write' | 'edit';
  readonly path: string;
  readonly complete: boolean;
  readonly failed: boolean;
  readonly viewMode: 'full' | 'preview';
  readonly content?: unknown;
  readonly saved?: { readonly format: 'numbered' | 'unified' | 'detect'; readonly value: unknown };
  readonly establishedEdit?: true;
  readonly truncated?: boolean;
  readonly noOp?: boolean;
  readonly note?: string;
  readonly knownChange?: FileChangeClass;
  readonly knownGeometry?: FileGeometryFacts;
  readonly readRows?: readonly { readonly text: string; readonly line?: number; readonly sourceOnly?: true }[];
};
export type FileSide = 'old' | 'next';
export type FileDisplayLine = { kind: ' ' | '+' | '-'; text: string; old?: number; next?: number; hunk?: number } | { kind: 'gap' };
type FileCodeLine = Exclude<FileDisplayLine, { kind: 'gap' }>;
export type FilePreviewOrigin = { index: number; depth: number };
type FileContinuity = { continuesOld?: true; continuesNext?: true };
export type FilePreviewRow = (FileCodeLine & FileContinuity & { index?: number; origins?: Partial<Record<FileSide, FilePreviewOrigin>> }) | { kind: 'gap' };
export type FileLogicalLine = (FileCodeLine & FileContinuity & { logical: string; languageHint?: string; partial?: boolean;
  sourceOnly?: boolean; origins?: Partial<Record<FileSide, FilePreviewOrigin>>;
  unknownSources?: readonly FileSide[] }) | { kind: 'gap'; displayOnly?: boolean };
export type FileView = { label: FileChangeClass | 'Edit' | 'Write' | 'Read'; mode: 'inline' | 'diff' | 'code' | 'service';
  lines: readonly FileDisplayLine[]; note?: string; preview?: boolean; omitted?: boolean; diffUnavailable?: true };
export type SourceFileView = Omit<FileView, 'lines'> & { lines: FileLogicalLine[]; languageHints?: { old?: string; next?: string } };
export interface FileSource {
  readonly side: FileSide;
  readonly text: string;
  readonly languageHint?: string;
  /** Full prepared-view indices, not visible-context or wrapped row indices. */
  readonly rows: readonly number[];
}
export interface FilePreviewBody {
  readonly unified: readonly FilePreviewRow[];
  readonly split?: readonly FilePreviewRow[];
  readonly preceding?: () => Iterable<FileDisplayLine>;
  readonly digits: number;
  /** Unprojected rows when known. A bounded plain-text read may stop before EOF. */
  readonly sourceRows?: number;
  readonly moreUnified: boolean;
  readonly moreSplit: boolean;
  readonly oldLanguage?: string;
  readonly nextLanguage?: string;
}
export interface FileSyntaxRun {
  readonly ordinal: number;
  readonly side: FileSide;
  readonly first: number;
  last: number;
  terminated: boolean;
  mayClip?: true;
}
export interface FileSyntaxProjection {
  readonly runs: readonly FileSyntaxRun[];
  readonly scratchBytes: number;
}
export interface PreparedFileCard {
  readonly syntax?: FileSyntaxProjection;
  readonly previewBody?: FilePreviewBody;
  readonly previewNote?: string;
  readonly path: string;
  readonly view: SourceFileView;
  readonly sources: readonly FileSource[];
}
