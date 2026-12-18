import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const trafficTypes = new Set(['call', 'result', 'model_context', 'provider_error']);
export const trafficEvents = rows => rows.filter(row => trafficTypes.has(row.type));

export function readClosedTraffic(output) {
  const path = join(output, 'events.jsonl');
  let journal;
  try {
    journal = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
  } catch {
    throw new Error(`Cannot read the closed terminal journal: ${path}`);
  }
  if (!journal.endsWith('\n')) throw new Error(`Empty or truncated closed terminal journal: ${path}`);
  const rows = journal.slice(0, -1).split('\n').map((line, index) => {
    let row;
    try { row = JSON.parse(line); } catch { /* Report only the record position. */ }
    if (!row || Array.isArray(row) || typeof row.type !== 'string' || !row.type) {
      throw new Error(`Invalid closed terminal journal record ${index + 1}: ${path}`);
    }
    return row;
  });
  const starts = rows.filter(row => row.type === 'start');
  if (starts.length !== 1 || starts[0].sharedContainer !== true) {
    throw new Error(`Closed terminal journal is missing the isolated Pi start receipt: ${path}`);
  }
  return trafficEvents(rows);
}
