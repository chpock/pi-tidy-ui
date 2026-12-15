import { cleanPathLabel, displayPath } from '../rendering/text/display-path.ts';

function headingPath(path: string, cwd: string | undefined): string {
  return cleanPathLabel(displayPath(path, cwd)).trim();
}
export function fileHeading(path: string, cwd: string | undefined, label: string, destination?: string): string {
  return `← ${label} ${headingPath(path, cwd)}${destination === undefined ? '' : ` → ${headingPath(destination, cwd)}`}`;
}

export function readHeading(path: string, cwd: string | undefined): string {
  return `→ Read ${headingPath(path, cwd)}`;
}
