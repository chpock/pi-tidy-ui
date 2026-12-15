import { cleanPathLabel } from '../../rendering/text/display-path.ts';
import { quoteSummaryPath } from '../../rendering/text/summary-args.ts';
import type { EditRequestProgress, HashlineWork } from '../contracts.ts';
import { editPathLabel as labelPath, finishEditList, EDIT_LIST_LIMIT as LIST_LIMIT, EDIT_OPERATION_LIMIT as ENTRY_LIMIT, EDIT_PATH_LIMIT as NAME_LIMIT } from './edit-labels.ts';

const SCAN_LIMIT = 1_048_576;
const WRAPPER = '*** Begin Patch';
const space = (unit: string) => /\s/u.test(unit);

type LabelEntry = { source: string; destination?: string };
type NameEvent = readonly [source: string, destination?: string];
type Lead = 'start' | 'wrapper' | 'wrapperEnd' | 'inside' | 'body' | 'foreign';
type Line = 'start' | 'm' | 'mv' | 'move' | 'header' | 'ignore';

function formatEntry(entry: LabelEntry): string {
  return entry.source + (entry.destination === undefined ? '' : ` → ${entry.destination}`);
}

class Labels {
  readonly slots = new Map<string, LabelEntry>();
  readonly ordered: LabelEntry[] = [];
  limit = Infinity;
  length = 0;
  revision = 0;

  readonly cwd: string | undefined;
  constructor(cwd: string | undefined) { this.cwd = cwd; }

  add(raw: string, destination?: string): boolean {
    const key = labelPath(raw, this.cwd);
    if (!key) return true;
    const entry = this.slots.get(key);
    if (entry) {
      if (destination === undefined || entry.destination !== undefined) return true;
      const target = quoteSummaryPath(labelPath(destination, this.cwd) || '…');
      if (this.length + 3 + target.length > LIST_LIMIT) {
        this.limit = this.ordered.indexOf(entry);
        return false;
      }
      entry.destination = target;
      this.length += 3 + target.length;
    } else {
      if (destination !== undefined) return true;
      const source = quoteSummaryPath(key), units = source.length + (this.ordered.length ? 2 : 0);
      if (this.ordered.length === ENTRY_LIMIT || this.length + units > LIST_LIMIT) return false;
      const added = { source };
      this.ordered.push(added);
      this.slots.set(key, added);
      this.length += units;
    }
    this.revision++;
    return true;
  }

  text(blocked: boolean, provisional: string | null | undefined, moving?: string): string {
    const slot = moving === undefined ? undefined : this.slots.get(labelPath(moving, this.cwd));
    const extra = provisional && quoteSummaryPath(cleanPathLabel(provisional));
    let end = this.limit;
    let incomplete = blocked || end < Infinity || provisional === null && slot?.destination === undefined;
    if (slot && slot.destination === undefined && (incomplete || extra && this.length + extra.length + 3 > LIST_LIMIT)) {
      incomplete = true;
      end = Math.min(end, this.ordered.indexOf(slot));
    }
    if (extra && moving === undefined && (this.ordered.length === ENTRY_LIMIT || this.length + extra.length + (this.ordered.length ? 2 : 0) > LIST_LIMIT))
      incomplete = true;
    const entries = this.ordered.slice(0, end).map(entry => formatEntry(entry === slot && extra && !incomplete && entry.destination === undefined
      ? { ...entry, destination: extra } : entry));
    if (extra && moving === undefined && !incomplete) entries.push(extra);
    const units = entries.reduce((sum, entry, index) => sum + entry.length + (index ? 2 : 0), 0);
    return finishEditList(entries, units, incomplete);
  }
}

class Token {
  private prefix = '';
  private length = 0;
  private end = 0;
  private hash = -1;
  private last = '';

  push(unit: string, header: boolean): void {
    const blank = space(unit);
    if (!this.length && blank) return;
    if (this.length < NAME_LIMIT + 3) this.prefix += unit;
    if (header && unit === '#') this.hash = this.length;
    this.length++;
    if (!blank) { this.end = this.length; this.last = unit; }
  }

  value(header: boolean): string | null {
    let end = header && this.hash >= 0 ? this.hash : this.end;
    if (header && this.hash < 0 && this.last === ']') end--;
    if (end > this.prefix.length) return null;
    let text = this.prefix.slice(0, end).trim();
    if (!header && (text.startsWith('"') && text.endsWith('"') || text.startsWith("'") && text.endsWith("'")) && text.length >= 2)
      text = text.slice(1, -1);
    return text.length > NAME_LIMIT ? null : text;
  }
}

function matchingPrefix(a: string, b: string, units: number): number {
  let index = 0;
  while (index < units && a.charCodeAt(index) === b.charCodeAt(index)) index++;
  return index;
}

export function hashlinePatch(args: Record<string, unknown>): string | undefined {
  return Object.hasOwn(args, 'patch') && Reflect.ownKeys(args).length === 1 && typeof args.patch === 'string' ? args.patch : undefined;
}

export class HashlineRequest implements EditRequestProgress {
  private units = 0;
  private offset = 0;
  private phase: Lead = 'start';
  private marker = 0;
  private line: Line = 'start';
  private token: Token | undefined;
  private source: string | undefined;
  private readonly names = new Map<string, boolean>();
  private readonly events: NameEvent[] = [];
  private retained = 0;
  private blocked = false;
  private final = false;
  private generation: object | undefined;
  private labels: Labels;
  private projection: { labels: Labels; revision: number; blocked: boolean; pending: string | null | undefined; moving?: string; text: string } | undefined;

  constructor(cwd: string | undefined) { this.labels = new Labels(cwd); }

  get recognized() { return this.phase !== 'foreign'; }

  update(patch: string, previous: string | undefined, generation: object | undefined, final: boolean,
    cwd: string | undefined, observe?: (work: HashlineWork) => void): HashlineRequest {
    let compared = 0, continued: HashlineWork['continued'] = 'reset';
    if (!final && !this.final && patch.length >= this.units && !(generation && this.generation && generation !== this.generation)) {
      if (generation && generation === this.generation) continued = 'parser';
      else if (previous !== undefined && previous.length >= this.offset) {
        const shared = matchingPrefix(previous, patch, this.offset);
        compared = Math.min(shared + 1, this.offset);
        if (shared === this.offset) continued = 'prefix';
      }
    }
    const request = continued === 'reset' ? new HashlineRequest(cwd) : this;
    request.units = patch.length;
    request.generation = generation;
    request.reproject(cwd);
    const start = request.offset;
    const end = Math.min(SCAN_LIMIT, patch.length);
    while (request.offset < end && !request.blocked && request.recognized) request.unit(patch[request.offset++]!);
    if (patch.length > SCAN_LIMIT && request.recognized && !request.blocked) request.overflow();
    if (final) request.finish();
    observe?.({ parsed: request.offset - start, compared, continued });
    return request;
  }

  finish(): void {
    if (!this.blocked) this.finishLine();
    this.final = true;
  }

  private reproject(cwd: string | undefined): void {
    if (this.labels.cwd === cwd) return;
    const next = new Labels(cwd);
    for (const [source, destination] of this.events) {
      if (!next.add(source, destination)) { next.limit = Math.min(next.limit, next.ordered.length); break; }
    }
    this.labels = next;
  }

  label(cwd: string | undefined, built?: () => void): string | undefined {
    if (!this.recognized) return undefined;
    this.reproject(cwd);
    const pending = this.token?.value(this.line === 'header');
    const moving = this.line === 'move' ? this.source : undefined;
    const { labels, blocked, projection } = this;
    if (projection?.labels === labels && projection.revision === labels.revision && projection.blocked === blocked
      && projection.pending === pending && projection.moving === moving) return projection.text;
    const clipped = pending === null || !!pending && this.retained + (moving || !this.names.has(pending) ? pending.length : 0) > LIST_LIMIT;
    const text = labels.text(blocked, clipped ? null : pending, moving);
    this.projection = { labels, revision: labels.revision, blocked, pending, moving, text };
    built?.();
    return text;
  }

  private unit(unit: string): void {
    if (this.phase !== 'body') {
      if (this.phase === 'wrapper') {
        if (unit !== WRAPPER[this.marker++]) this.phase = 'foreign';
        else if (this.marker === WRAPPER.length) this.phase = 'wrapperEnd';
      } else if (this.phase === 'wrapperEnd') {
        if (unit === '\n') this.phase = 'inside';
        else if (!space(unit)) this.phase = 'foreign';
      } else if (unit === '[') {
        this.phase = 'body'; this.line = 'header'; this.token = new Token();
      } else if (!space(unit)) {
        if (unit === '*' && this.phase === 'start') { this.phase = 'wrapper'; this.marker = 1; }
        else this.phase = 'foreign';
      }
      return;
    }
    if (unit === '\n') { this.finishLine(); return; }
    switch (this.line) {
      case 'start':
        if (unit === '[') { this.line = 'header'; this.token = new Token(); }
        else if (unit === 'M') this.line = 'm';
        else if (!space(unit)) this.line = 'ignore';
        break;
      case 'm': this.line = unit === 'V' ? 'mv' : 'ignore'; break;
      case 'mv':
        if (space(unit) && this.source !== undefined && !this.names.get(this.source)) {
          this.line = 'move'; this.token = new Token();
        } else this.line = 'ignore';
        break;
      case 'header': case 'move': this.token!.push(unit, this.line === 'header'); break;
    }
  }

  private overflow(): void {
    // Keep the interrupted directive so each cwd excludes the whole unfinished move in its own slot.
    this.blocked = true;
    this.token = undefined;
  }

  private finishLine(): void {
    const header = this.line === 'header';
    const value = this.token?.value(header);
    if (header) this.source = value || undefined;
    if (value === null) return this.overflow();
    if (value && this.source !== undefined) {
      if (!header || !this.names.has(value)) {
        const destination = header ? undefined : value;
        if (this.retained + value.length > LIST_LIMIT || !this.labels.add(this.source, destination)) return this.overflow();
        this.retained += value.length;
        this.names.set(this.source, !header);
        this.events.push([this.source, destination]);
      }
    }
    this.token = undefined;
    this.line = 'start';
  }
}
