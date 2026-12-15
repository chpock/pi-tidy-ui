import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadCatalogue } from "./read/catalogue.ts";
import { createEventRecorder } from "../../terminal/terminal-output.ts";

const captured = JSON.parse(readFileSync(new URL("./read-result.json", import.meta.url), "utf8"));
const catalogue = loadCatalogue();
const replayRows = new Map(["D-full", "H-span", "D-empty", "H-empty", "D-blank", "H-blank"].map(id => {
  const row = catalogue.contracts.get(id);
  const [fileName, source] = row ? Object.entries(row.seed.files)[0] ?? [] : [];
  if (!row?.result || typeof row.args.path !== "string" || typeof fileName !== "string" || typeof source !== "string")
    throw new Error(`The AFT read fixture is missing ${id}`);
  return [row.args.path, { args: row.args, result: row.result, source }] as const;
}));
const range = Type.Optional(Type.Union([Type.Number(), Type.String()]));
const readParameters = Type.Object({
  path: Type.String(),
  startLine: range,
  endLine: range,
  offset: range,
  limit: range,
});

function lineNumber(value: number | string | undefined, fallback: number, label: string): number {
  if (value === undefined) return fallback;
  const parsed = typeof value === "number" ? value : /^\d+$/u.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`Invalid ${label}`);
  return parsed;
}

export default function aftReadDriver(pi: ExtensionAPI): void {
  const output = process.env.TIDY_UI_TEST_OUTPUT!;
  const record = createEventRecorder(output);

  pi.registerTool({
    name: "read",
    label: "AFT-shaped read fixture",
    description: "Replays captured AFT 0.63.5, 0.73.3 default and Hashline results; does not load or execute AFT",
    parameters: readParameters,
    renderCall(args, theme) {
      return new Text(theme.fg("toolTitle", `AFT FOREIGN READ ${args.path}`), 0, 0);
    },
    async execute(_id, args) {
      const replay = replayRows.get(args.path);
      if (args.path !== "aft-saved.md" && !replay) throw new Error("The AFT fixture only accepts captured paths");

      // This single fixture-owned filesystem read happens at execution, never in either renderer.
      const source = readFileSync(join(process.cwd(), args.path), "utf8");
      record({ type: "aft_read_fixture_disk_read", path: args.path, input: args });
      if (replay) {
        if (source !== replay.source || JSON.stringify(args) !== JSON.stringify(replay.args))
          throw new Error("The AFT fixture requires the captured source and arguments");
        const { content, details } = replay.result;
        return structuredClone({ content, details });
      }
      const sourceLines = source.split("\n");
      const startLine = lineNumber(args.startLine ?? args.offset, 1, "startLine");
      const defaultEnd = Math.min(sourceLines.length, startLine + lineNumber(args.limit, sourceLines.length, "limit") - 1);
      const endLine = lineNumber(args.endLine, defaultEnd, "endLine");
      if (startLine > sourceLines.length || endLine > sourceLines.length || endLine < startLine)
        throw new Error("The AFT read fixture received an out-of-file line range");

      if (source !== captured.input || startLine !== captured.result.details.start_line || endLine !== captured.result.details.end_line)
        throw new Error("The AFT fixture requires the captured source and range");
      return structuredClone(captured.result);
    },
  });
}
