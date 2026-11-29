import type { TerminalColorMode } from '@earendil-works/pi-tui';
import type { BashToolReader, FileToolReader, ToolDiagnosticsIdentity } from '../tool-adapters/contracts.ts';
import type { FileChangeClass, FileGeometryFacts } from './file-model.ts';

export type CardSourceInput = { palette: number } & (
  { kind: 'file'; reader: FileToolReader; diagnostics: ToolDiagnosticsIdentity; viewMode?: 'preview' | 'full'; knownChange?: FileChangeClass | null;
    knownGeometry?: FileGeometryFacts; previewHasDiagnostics?: boolean; previewSize?: { readonly width: number; readonly padding: number } } |
  { kind: 'bash'; reader: BashToolReader; complete: boolean }
);
export type CardDisplayInput = CardSourceInput & {
  revision: number; sourceRevision: number; serviceRevision: number; mode: TerminalColorMode;
  cwd?: string; directory?: string;
};
