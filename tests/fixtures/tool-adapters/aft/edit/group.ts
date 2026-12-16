import { captures, detailsFor } from './inputs.ts';

// Synthetic controls for presentation boundaries, never evidence of real AFT output.

export function applied(requested_path: string, role: string, remove_file: boolean) {
  return { requested_path, role, classification: 'applied', mutation_state: 'applied', remove_file };
}

export type GroupFile = { path: string; sourcePath?: string; diff: string; additions: number; deletions: number };

export function groupDetails(files: GroupFile[], deleted: (path: string) => boolean) {
  return {
    complete: true, partial: false, files: structuredClone(files),
    classifications: files.flatMap(({ path, sourcePath }) => sourcePath
      ? [applied(path, 'mv_destination', false), applied(sourcePath, 'mv_source', true)]
      : [applied(`${captures.cwd}/${path}`, 'primary', deleted(path))]),
    diff: files.map(({ path, sourcePath, additions, deletions, diff }) =>
      `${sourcePath ? `${sourcePath} → ` : ''}${path} (+${additions}/-${deletions})\n${diff}`).join('\n'),
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
  };
}

// These paths describe the distinct POSIX filesystem names, independent of either producer response.
export const literalPaths = {
  'a22:single': ['single/lone\\f.txt'],
  'a22:pair': ['pair/u\\e.txt', 'pair/u/e.txt'],
  'a22:reverse': ['reverse/v/e.txt', 'reverse/v\\e.txt'],
  'a22:delete': ['delete/y\\d.txt', 'delete/y/d.txt'],
  'a22:mixed': ['mixed/y\\d.txt', 'mixed/y/d.txt'],
} as const;

// Reproduce the old saved path ambiguity without changing the classification evidence.
export function foldedUnixPathDetails(id: keyof typeof literalPaths) {
  const details = detailsFor(id);
  const files = (details.files as GroupFile[]).map(file => ({ ...file, path: file.path.replaceAll('\\', '/') }));
  const diff = files.length === 1 ? files[0]!.diff : files.map(file =>
    `${file.path} (+${file.additions}/-${file.deletions})\n${file.diff}`).join('\n');
  return { ...details, files, diff };
}
