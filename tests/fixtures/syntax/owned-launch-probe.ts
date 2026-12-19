import { closeSync, constants, openSync, opendirSync, readSync, statSync } from 'node:fs';

export type FileIdentity = { dev: string; ino: string };
export type LaunchSelection = 'cache' | 'installed' | 'downloaded' | 'unknown';
type IdentityStatus = 'same' | 'changed' | 'unknown';
type ScanStatus = 'complete' | 'partial' | 'unavailable';
export type LaunchProbe = {
  copyCompleted: boolean; staged: FileIdentity | null; selection: LaunchSelection;
  sampled: FileIdentity | null; identity: IdentityStatus; scan: ScanStatus;
  writable: { self: number; child: number } | null;
};

export function fileIdentity(path: string): FileIdentity | null {
  try {
    const stat = statSync(path, { bigint: true });
    return { dev: String(stat.dev), ino: String(stat.ino) };
  } catch { return null; }
}

const same = (first: FileIdentity | null, second: FileIdentity | null) =>
  !!first && !!second && first.dev === second.dev && first.ino === second.ino;

function readSmall(path: string): string {
  const buf = Buffer.alloc(4097), fd = openSync(path, constants.O_RDONLY);
  try {
    let length = 0;
    while (length < buf.length) {
      const read = readSync(fd, buf, length, buf.length - length, null);
      if (!read) return buf.toString('utf8', 0, length);
      length += read;
    }
    throw new Error('Proc observation exceeds its bound');
  } finally { closeSync(fd); }
}

function entries(path: string, limit: number, visit: (name: string) => void): boolean {
  const dir = opendirSync(path, { bufferSize: 8 });
  try {
    for (let n = 0; n < limit; n++) {
      const entry = dir.readSync();
      if (!entry) return true;
      if (/^[0-9]+$/.test(entry.name)) visit(entry.name);
    }
    return dir.readSync() === null;
  } finally { dir.closeSync(); }
}

export function sampleOwnedLaunch(path: string, staged: FileIdentity | null, selection: LaunchSelection,
  proc = '/proc'): Omit<LaunchProbe, 'staged' | 'selection' | 'copyCompleted'> {
  const sampled = fileIdentity(path);
  const identity: IdentityStatus = !staged || !sampled ? 'unknown' : same(staged, sampled) ? 'same' : 'changed';
  const unavailable = { sampled, identity, scan: 'unavailable' as const, writable: null };
  if (process.platform !== 'linux' || selection !== 'cache' || identity !== 'same') return unavailable;
  let complete = true, opened = false, remaining = 128;
  const writable = { self: 0, child: 0 };
  const children = new Set<string>();
  const inspect = (root: string, owner: 'self' | 'child') => {
    if (!remaining) { complete = false; return; }
    try {
      const all = entries(`${root}/fd`, remaining, name => {
        remaining--;
        const fdPath = `${root}/fd/${name}`;
        const first = fileIdentity(fdPath);
        if (!first) { complete = false; return; }
        if (!same(first, sampled)) return;
        try {
          const info = () => /^flags:\s+([0-7]+)$/m.exec(readSmall(`${root}/fdinfo/${name}`))?.[1];
          const flags = info();
          if (!flags || flags !== info() || !same(first, fileIdentity(fdPath))) { complete = false; return; }
          const mode = Number.parseInt(flags, 8) & 3;
          if (mode === constants.O_WRONLY || mode === constants.O_RDWR) writable[owner]++;
        } catch { complete = false; }
      });
      opened = true;
      complete &&= all;
    } catch { complete = false; }
  };
  inspect(`${proc}/self`, 'self');
  try {
    const all = entries(`${proc}/self/task`, 32, tid => {
      if (children.size === 16) { complete = false; return; }
      try {
        for (const pid of readSmall(`${proc}/self/task/${tid}/children`).trim().split(/\s+/)) {
          if (!/^[1-9][0-9]*$/.test(pid) || children.has(pid)) continue;
          if (children.size === 16) { complete = false; break; }
          children.add(pid);
        }
      } catch { complete = false; }
    });
    complete &&= all;
  } catch { complete = false; }
  for (const pid of children) {
    try {
      // A pinned proc directory avoids following a reused PID during the FD walk.
      const owner = openSync(`${proc}/${pid}`, constants.O_RDONLY | constants.O_DIRECTORY);
      try {
        const root = `${proc}/self/fd/${owner}`;
        const childOfSelf = () => /^PPid:\s+([0-9]+)$/m.exec(readSmall(`${root}/status`))?.[1] === String(process.pid);
        if (!childOfSelf()) { complete = false; continue; }
        const before = writable.child;
        inspect(root, 'child');
        try {
          if (childOfSelf()) continue;
        } catch { /* A vanished child cannot confirm the owner of a match. */ }
        writable.child = before;
        complete = false;
      } finally { closeSync(owner); }
    } catch { complete = false; }
  }
  const finalIdentity = fileIdentity(path);
  if (!same(sampled, finalIdentity)) return { ...unavailable, identity: finalIdentity ? 'changed' : 'unknown' };
  return { sampled, identity, scan: !opened ? 'unavailable' : complete ? 'complete' : 'partial', writable: opened ? writable : null };
}
