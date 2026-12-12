import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';
import { visibleWidth } from '@earendil-works/pi-tui';
import { blockText } from './plain-text.ts';

type PathFlavor = typeof posix;
const nativeFlavor = process.platform === 'win32' ? win32 : posix;
const drive = /^[a-z]:/iu;
const device = /^[\\/]{2}[?.][\\/]/u;
const shellDriveAlias = /^\/(?:mnt\/|cygdrive\/)?[a-z](?:\/[^\\]*)?$/iu;

function hasWindowsVolume(value: string): boolean {
  return win32.isAbsolute(value) && win32.parse(value).root.length > 1;
}

function fullyQualified(value: string, paths: PathFlavor): boolean {
  return paths === win32 ? hasWindowsVolume(value) && !device.test(value) : posix.isAbsolute(value);
}

const localHome = (() => {
  try {
    const home = homedir();
    return fullyQualified(home, nativeFlavor) ? home : '';
  } catch { return ''; }
})();

function flavorOf(value: string): PathFlavor {
  return nativeFlavor === win32 || (!posix.isAbsolute(value) && hasWindowsVolume(value)) ? win32 : posix;
}

function equal(paths: PathFlavor, a: string, b: string): boolean {
  return paths === win32 ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function sameRoot(paths: PathFlavor, a: string, b: string): boolean {
  return equal(paths, paths.parse(a).root, paths.parse(b).root);
}

function climbs(relative: string, paths: PathFlavor): boolean {
  return relative === '..' || relative.startsWith('..' + paths.sep);
}

function firstDirectory(absolute: string, paths: PathFlavor): string {
  return absolute.slice(paths.parse(absolute).root.length).split(paths.sep, 1)[0]!;
}

function isHomeAlias(value: string, paths: PathFlavor): boolean {
  return value === '~' || value.startsWith('~/') || (paths === win32 && value.startsWith('~\\'));
}

export function cleanPathLabel(value: string): string {
  return blockText(value).replace(/\s+/gu, ' ');
}

/** Format a known filesystem label without resolving links, consulting process.cwd(), or changing the source value. */
export function displayPath(path: string, cwd = '', home?: string): string {
  if (!path) return path;
  const cwdFlavor = flavorOf(cwd);
  if (cwdFlavor === win32 && device.test(cwd)) return path;
  const base = fullyQualified(cwd, cwdFlavor) ? cwdFlavor.resolve(cwd) : undefined;
  const paths = base ? cwdFlavor : flavorOf(path);
  const windows = paths === win32;
  if (isHomeAlias(path, paths) || (/^[a-z][a-z\d+.-]*:/iu.test(path) && !(windows && drive.test(path)))) return path;
  // Pi supports slash-prefixed aliases for explicit drives; do not give them the render cwd's drive.
  if (windows && (device.test(path) || shellDriveAlias.test(path))) return path;
  const absolute = fullyQualified(path, paths) ? paths.resolve(path)
    : base && !(windows && drive.test(path)) ? paths.resolve(base, path) : undefined;
  if (!absolute) return path;
  const trailing = (paths === win32 ? /[\\/]$/u : /\/$/u).test(path) ? paths.sep : '';

  // win32.relative() can produce a parent ladder between distinct shares on the same server.
  const relative = base && sameRoot(paths, base, absolute) ? paths.relative(base, absolute) : undefined;
  if (relative !== undefined && !climbs(relative, paths))
    return relative ? (isHomeAlias(relative, paths) ? '.' + paths.sep + relative : relative) + trailing : '.';

  const homePath = home ?? (paths === nativeFlavor ? localHome : '');
  if (fullyQualified(homePath, paths)) {
    const directory = paths.resolve(homePath);
    if (directory !== paths.parse(directory).root && sameRoot(paths, directory, absolute)) {
      const fromHome = paths.relative(directory, absolute);
      if (!climbs(fromHome, paths)) return fromHome ? '~' + paths.sep + fromHome + trailing : '~';
    }
  }

  if (base && relative !== undefined) {
    const first = firstDirectory(base, paths);
    const steps = relative.split(paths.sep, 4);
    if (first && equal(paths, first, firstDirectory(absolute, paths)) && !(steps.length === 4 && steps.every(step => step === '..'))
      && visibleWidth(cleanPathLabel(relative)) < visibleWidth(cleanPathLabel(absolute))) return relative + trailing;
  }
  return absolute.endsWith(paths.sep) ? absolute : absolute + trailing;
}
