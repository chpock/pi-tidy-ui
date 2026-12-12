import { cleanPathLabel, displayPath } from '../rendering/text/display-path.ts';
import type { FileView } from './file-model.ts';

function headingPath(path: string, cwd: string | undefined): string {
  return cleanPathLabel(displayPath(path, cwd)).trim();
}
export function fileHeading(path: string, cwd: string | undefined, label: FileView['label']): string {
  return `← ${label} ${headingPath(path, cwd)}`;
}

export function readHeading(path: string, cwd: string | undefined): string {
  return `→ Read ${headingPath(path, cwd)}`;
}
