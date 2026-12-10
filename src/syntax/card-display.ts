import { cardGeometry } from '../rendering/frame/card-frame.ts';
import { fileHeading, readHeading } from '../cards/file-card.ts';
import { prepareBashRegions, prepareCommand } from '../cards/bash-preparation.ts';
import { prepareFilePreview, prepareFileRows, prepareFileServices, type PreviewRegion, type PreviewRegions } from '../cards/file-preparation.ts';
import type { FilePreparationFacts, PreparedFileCard } from '../cards/file-model.ts';
import type { CardMeasurements } from '../cards/preparation.ts';
import type { CardDisplayInput } from '../cards/display-input.ts';
import { fileDisplayUnits } from '../cards/file-display.ts';
import { HIGHLIGHT_LIMITS } from '../highlighting/limits.ts';
import { measure, measureFilePrefix, prepareMeasuredAppend, type MeasuredAppend } from '../rendering/measured-rows.ts';
import type { PreparedCard, PreparedRegion } from '../rendering/card-values.ts';
import { fund } from './card-coverage.ts';
import type { DataCharge, DataCleanupReceipt, GeometryFunding } from '../resources/data-budget.ts';

type BashInput = Extract<CardDisplayInput, { kind: 'bash' }>;
type FileInput = Extract<CardDisplayInput, { kind: 'file' }>;
type FileDisplay = Extract<PreparedCard, { kind: 'file' }>;
type View = 'full' | 'preview' | 'bash';
const fileContextLimits = { bytes: HIGHLIGHT_LIMITS.sourceBytes, lines: HIGHLIGHT_LIMITS.sourceLines };
type DisplayRevisions = { readonly sourceRevision: number; readonly serviceRevision: number; readonly expanded?: boolean };
type PriorDisplay = DisplayRevisions & { readonly input?: CardDisplayInput; readonly display?: PreparedCard; readonly file?: PreparedFileCard; readonly previewRegions?: PreviewRegions };
export type DisplayEntry = { readonly nextView: View; readonly previousView: View; readonly expanded: boolean; readonly refresh: boolean; readonly refreshInput: boolean };
type DisplayContents = { readonly display: PreparedCard; readonly file?: PreparedFileCard; readonly bashSourceEligible?: boolean;
  readonly previewRegions?: PreviewRegions; readonly previewSourceChanged?: boolean };

function sameSize(a: CardDisplayInput | undefined, b: CardDisplayInput): boolean {
  if (b.kind !== 'file' || b.viewMode !== 'preview') return true;
  const before = a?.kind === 'file' ? a.previewSize : undefined;
  return before?.width === b.previewSize?.width && before?.padding === b.previewSize?.padding;
}
export type BuiltDisplay = DisplayContents & {
  adoptMeasurements(previous: ReadonlySet<DataCleanupReceipt>): Set<DataCleanupReceipt> | undefined;
  adoptText(previous: ReadonlySet<DataCharge>): Set<DataCharge>;
};

function view(input?: CardDisplayInput): View { return input?.kind === 'file' ? input.viewMode ?? 'full' : 'bash'; }

export function displayEntry(previous: DisplayRevisions & { readonly revision: number; readonly input?: CardDisplayInput }, input: CardDisplayInput): DisplayEntry {
  const previousView = view(previous.input), nextView = view(input);
  const expanded = input.kind === 'bash' && input.reader.call.expanded;
  const refreshInput = input.kind === 'file' && previous.input?.kind === 'file' && previous.sourceRevision === input.sourceRevision
    && previous.serviceRevision === input.serviceRevision && previousView === nextView;
  const refresh = previous.revision === input.revision && previous.expanded === expanded && previousView === nextView && sameSize(previous.input, input)
    && (previous.input?.palette === input.palette && previous.input.mode === input.mode || refreshInput);
  return { previousView, nextView, expanded, refresh, refreshInput };
}

export function reuseFileDescriptor(previous: Pick<PriorDisplay, 'sourceRevision' | 'display' | 'file'> & { readonly input?: CardDisplayInput },
  input: CardDisplayInput, entry: DisplayEntry): boolean {
  return input.kind === 'file' && previous.display?.kind === 'file' && previous.input?.kind === 'file'
    && previous.sourceRevision === input.sourceRevision && entry.previousView === entry.nextView && !!previous.file;
}

function collectMeasurements(display: PreparedCard, take: (region?: PreparedRegion) => void): void {
  if (display.kind === 'bash') {
    const { command, regions } = display;
    take(command); take(regions.description); take(regions.heading);
    for (const region of regions.output) take(region);
    take(regions.notice); take(regions.footer);
  } else {
    take(display.heading); take(display.note); take(display.footer);
    for (const region of display.diagnostics) take(region);
    for (const row of display.rows) take(row.region);
  }
}

const refused = Symbol('card allocation refused');

/** Owns only the measurements created by this synchronous construction. */
export function beginDisplayBuild(funding: GeometryFunding, ticketId: number, nextGeometry: () => number,
  observeFacts?: (value: FilePreparationFacts) => void) {
  const created = new Set<DataCleanupReceipt>(), textCharges = new Set<DataCharge>();
  let append: MeasuredAppend | undefined;
  const dispose = () => {
    append?.dispose(); append = undefined;
    for (const receipt of created) receipt.release();
    created.clear();
    for (const charge of textCharges) charge.release();
    textCharges.clear();
  };
  const measurements: CardMeasurements = {
    region(text, wrap) {
      const measured = measure(text, funding.budget, funding.grant, wrap);
      if (!measured) throw refused;
      created.add(measured.cleanupReceipt());
      return Object.freeze({ text, measured });
    },
    append(previous, text) {
      append = prepareMeasuredAppend(previous.measured, text, funding.grant);
      if (!append) throw refused;
      return Object.freeze({ text, measured: append.measured });
    },
  };
  function startText(text = '') {
    let capacity = 0, charge: DataCharge | undefined;
    return {
      get text() { return text; }, get charge() { return charge; },
      append(segment: string) {
        const length = text.length + segment.length;
        if (length > capacity) {
          capacity = Math.max(64, length, capacity * 2);
          const candidate = fund(funding, 128 + capacity * 4);
          if (!candidate) throw refused;
          textCharges.add(candidate);
          if (charge) { textCharges.delete(charge); charge.release(); }
          charge = candidate;
        }
        text += segment;
      },
      discard() { if (charge) { textCharges.delete(charge); charge.release(); } },
    };
  }
  function contextText(raw: string, allowance: number) {
    const output = startText();
    let bytes = 0, high = false;
    try {
      for (const { unit } of fileDisplayUnits(raw, 0)) {
        const code = unit.charCodeAt(0);
        bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : high && code >= 0xdc00 && code <= 0xdfff ? 1 : 3;
        high = code >= 0xd800 && code <= 0xdbff;
        if (bytes > allowance) { output.discard(); return undefined; }
        output.append(unit);
      }
      return { text: output.text, bytes, textCharge: output.charge };
    } catch (error) {
      output.discard();
      if (error === refused) return undefined;
      throw error;
    }
  }
  function previewRegion(line: { text: string }, width: number, remaining: number, previous?: PreviewRegion) {
    const output = startText(previous?.text);
    const prefix = measureFilePrefix(line.text, width, remaining, funding.budget, funding.grant, previous?.measured, {
      units: start => fileDisplayUnits(line.text, start), start: previous?.rawEnd ?? 0, append: output.append,
    });
    if (!prefix) throw refused;
    if (prefix.measured !== previous?.measured) created.add(prefix.measured.cleanupReceipt());
    const region = !output.charge && previous && previous.partial === !prefix.complete ? previous : Object.freeze({
      text: output.text, measured: prefix.measured, partial: !prefix.complete, rawEnd: prefix.complete ? line.text.length : prefix.rawEnd,
      textCharge: output.charge ?? previous?.textCharge,
    });
    return { ...prefix, region };
  }
  function build(input: CardDisplayInput, previous: PriorDisplay, entry: DisplayEntry): BuiltDisplay | undefined {
    try {
      const old = previous.display;
      const built = input.kind === 'bash' ? buildBashDisplay(input, previous, old, entry.expanded, measurements, nextGeometry)
        : buildFileDisplay(input, previous, old, entry.previousView === entry.nextView, measurements, ticketId, nextGeometry, previewRegion, contextText, observeFacts);
      return { ...built, adoptMeasurements(previousMeasured) {
        if (append && !append.commit()) return undefined;
        const used = new Set<DataCleanupReceipt>();
        collectMeasurements(built.display, region => { if (region) used.add(region.measured.cleanupReceipt()); });
        for (const region of built.previewRegions?.visible.values() ?? []) used.add(region.measured.cleanupReceipt());
        for (const receipt of previousMeasured) if (!used.has(receipt)) receipt.release();
        for (const receipt of used) created.delete(receipt);
        return used;
      }, adoptText(previousText) {
        const used = new Set<DataCharge>();
        for (const region of built.previewRegions?.visible.values() ?? []) if (region.textCharge) used.add(region.textCharge);
        for (const source of built.previewRegions?.context.values() ?? []) if (source.textCharge) used.add(source.textCharge);
        for (const charge of previousText) if (!used.has(charge)) charge.release();
        for (const charge of used) textCharges.delete(charge);
        return used;
      } };
    } catch (error) {
      if (error !== refused) throw error;
      return undefined;
    }
  }
  return { build, dispose };
}

function buildBashDisplay(input: BashInput, previous: PriorDisplay, old: PreparedCard | undefined, expanded: boolean,
  measurements: CardMeasurements, nextGeometry: () => number): DisplayContents {
  const prior = old?.kind === 'bash' ? old : undefined;
  const sameSource = prior && previous.sourceRevision === input.sourceRevision;
  const source = sameSource ? undefined : input.reader.command();
  const logical = sameSource ? prior.command.text : source ?? '';
  const command = prepareCommand(logical, prior?.command, measurements);
  const sameService = prior && previous.serviceRevision === input.serviceRevision;
  const service = sameService ? prior.service : input.reader.prepareService(input.directory);
  const regions = sameService && previous.expanded === expanded ? prior.regions : prepareBashRegions(service, expanded, prior?.regions, measurements);
  const sameGeometry = prior && command === prior.command && regions === prior.regions;
  return { display: Object.freeze({ kind: 'bash', revision: input.revision, geometryStamp: sameGeometry ? prior.geometryStamp : nextGeometry(), command, service, regions }),
    bashSourceEligible: sameSource ? undefined : source !== undefined };
}

function buildFileDisplay(input: FileInput, previous: PriorDisplay, old: PreparedCard | undefined, sameView: boolean,
  measurements: CardMeasurements, ticketId: number, nextGeometry: () => number,
  previewRegion: Parameters<typeof prepareFilePreview>[3], contextReader: Parameters<typeof prepareFilePreview>[4], observeFacts?: (value: FilePreparationFacts) => void): DisplayContents {
  const prior = old?.kind === 'file' ? old : undefined;
  const sameSource = previous.sourceRevision === input.sourceRevision && sameView;
  let file = sameSource && previous.file ? previous.file : input.knownChange === null ? undefined
    : input.reader.prepareFile(input.viewMode ?? 'full', true, input.knownChange ?? undefined, input.knownGeometry);
  if (observeFacts && input.knownChange === undefined) {
    const label = file?.view.label;
    observeFacts({ change: label === 'Edited' || label === 'Created' || label === 'Replaced' || label === 'Wrote' ? label : null });
  }
  const view = file?.previewBody && input.previewSize && (!sameSource || !sameSize(previous.input, input) || !previous.previewRegions)
    ? prepareFilePreview(file, { ...input.previewSize, contentWidth: cardGeometry(input.previewSize.width, input.previewSize.padding).contentWidth },
      sameSource ? previous.previewRegions : undefined, previewRegion, contextReader,
      fileContextLimits) : undefined;
  if (view) file = view.file;
  const previewRegions = view?.measured ?? (sameSource ? previous.previewRegions : undefined);
  const preview = input.viewMode === 'preview', error = !input.reader.call.partial && input.reader.failed;
  const services = (sharedBody: boolean) => ({ ...prepareFileServices({ file, previous: prior, preview, diagnostics: input.diagnostics,
    sameService: previous.serviceRevision === input.serviceRevision && sameView,
    sharedBody, previewHasDiagnostics: input.previewHasDiagnostics, metadata: input.reader }, measurements), error });
  if (prior && file === previous.file && sameView)
    return { file, previewRegions, display: reuseFileRows(input, prior, file, services(prior.sharedBody === true), measurements, nextGeometry) };
  const deriveGeometry = !input.knownGeometry && input.reader.kind !== 'read' && (file?.view.mode === 'code' || file?.view.mode === 'diff');
  const previewBody = file?.previewBody;
  const previewFacts = deriveGeometry && previewBody
    ? Object.freeze({ digits: previewBody.digits, mixed: previewBody.split !== undefined }) : undefined;
  const deriveFull = deriveGeometry && !previewBody;
  const compareFull = !preview && input.reader.kind !== 'read' && input.reader.succeeded;
  const { rows, geometry, syntax, sharedBody: sourceBody } = prepareFileRows(file, ticketId, measurements, view?.regions, deriveFull, compareFull, fileContextLimits);
  if (file && syntax) file = { ...file, syntax };
  const sharedBody = previewRegions ? previewRegions.sharedBody && (!syntax || sourceBody) : sourceBody;
  const service = services(sharedBody);
  const derived = previewFacts ?? geometry;
  if (derived) observeFacts?.({ geometry: derived });
  const title = file && headingText(file.path, input.cwd, input.reader.kind, input.knownChange ?? file.view.label);
  const heading = title === undefined ? undefined : title === prior?.heading?.text ? prior.heading : measurements.region(title, 'fragments');
  return { file, previewRegions, previewSourceChanged: input.viewMode === 'preview' && !samePreviewSource(previous.file, file), display: Object.freeze({ kind: 'file', revision: input.revision, geometryStamp: nextGeometry(), path: file?.path, label: input.knownChange ?? file?.view.label,
    mode: file?.view.mode, preview: file?.view.preview, omitted: file?.view.omitted, ...service,
    heading, rows, sharedBody, fileGeometry: input.knownGeometry ?? derived, previewGeometry: view?.geometry }) };
}

function samePreviewSource(a: PreparedFileCard | undefined, b: PreparedFileCard | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.path !== b.path || a.view.languageHints?.old !== b.view.languageHints?.old
    || a.view.languageHints?.next !== b.view.languageHints?.next) return false;
  return a.view.lines.length === b.view.lines.length && a.view.lines.every((line, index) => {
    const next = b.view.lines[index]!;
    return line.kind === 'gap' ? next.kind === 'gap' && next.displayOnly === line.displayOnly : next.kind === line.kind && next.logical === line.logical
      && next.old === line.old && next.next === line.next && next.partial === line.partial
      // A successor only changes the excerpt if this physical row can carry LF.
      && (line.partial || next.continuesOld === line.continuesOld && next.continuesNext === line.continuesNext)
      && (['old', 'next'] as const).every(side => next.origins?.[side]?.index === line.origins?.[side]?.index
        && next.unknownSources?.includes(side) === line.unknownSources?.includes(side));
  });
}

function reuseFileRows(input: FileInput, old: FileDisplay, file: PreparedFileCard | undefined,
  service: Pick<FileDisplay, 'error' | 'note' | 'footer' | 'diagnostics' | 'sharedView'>, measurements: CardMeasurements, nextGeometry: () => number): FileDisplay {
  const text = file && headingText(file.path, input.cwd, input.reader.kind, input.knownChange ?? file.view.label);
  const heading = text === old.heading?.text ? old.heading : text ? measurements.region(text, 'fragments') : undefined;
  const sameGeometry = heading === old.heading && service.diagnostics === old.diagnostics && service.note === old.note && service.footer === old.footer && service.sharedView === old.sharedView;
  return Object.freeze({ ...old, revision: input.revision, label: input.knownChange ?? file?.view.label, heading, ...service, geometryStamp: sameGeometry ? old.geometryStamp : nextGeometry() });
}

function headingText(path: string, cwd: string | undefined, kind: FileInput['reader']['kind'], label: PreparedFileCard['view']['label']): string {
  return kind === 'read' ? readHeading(path, cwd) : fileHeading(path, cwd, label);
}
