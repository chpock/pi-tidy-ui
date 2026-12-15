import type { TerminalColorMode } from '@earendil-works/pi-tui';
import type { BashService } from '../rendering/card-values.ts';
import type { FileCardInput, FileChangeClass, FileDiagnosticsObservation, FileEditGroup, FileGeometryFacts, FileServiceMetadata, PreparedFileCard } from './file-model.ts';
import type { FilePreviewMode } from './file-preview-mode.ts';

export interface ReaderEstimateContext {
  readonly mode?: FilePreviewMode;
  readonly cwd?: string;
  readonly directory?: string;
  readonly language?: string;
}

export interface FileDisplayReader extends FileServiceMetadata {
  readonly kind: FileCardInput['kind'];
  readonly call: { readonly partial: boolean };
  readonly failed: boolean;
  readonly succeeded: boolean;
  readonly editGroup?: FileEditGroup;
  language(path?: string): string | undefined;
  estimateBytes(context: ReaderEstimateContext): number;
  prepareFile(mode: FilePreviewMode, logicalOnly?: boolean, knownChange?: FileChangeClass, knownGeometry?: FileGeometryFacts): PreparedFileCard | undefined;
}

export interface BashDisplayReader {
  readonly call: { readonly expanded: boolean };
  language(): string;
  estimateBytes(context: ReaderEstimateContext): number;
  command(): string | undefined;
  prepareService(directory: string | undefined): BashService;
}

export type CardSourceInput = { palette: number } & (
  { kind: 'file'; reader: FileDisplayReader; diagnostics: FileDiagnosticsObservation; viewMode?: FilePreviewMode; knownChange?: FileChangeClass | null;
    knownGeometry?: FileGeometryFacts; previewHasDiagnostics?: boolean; previewSize?: { readonly width: number; readonly padding: number } } |
  { kind: 'bash'; reader: BashDisplayReader; complete: boolean }
);
export type CardDisplayInput = CardSourceInput & {
  revision: number; sourceRevision: number; serviceRevision: number; mode: TerminalColorMode;
  cwd?: string; directory?: string;
};
