import { readClosedJournal } from '../../../../../fixtures/terminal/closed-journal.mjs';

const trafficTypes = new Set(['call', 'result', 'model_context', 'provider_error']);
export const trafficEvents = rows => rows.filter(row => trafficTypes.has(row.type));

export const readClosedTraffic = output => trafficEvents(readClosedJournal(output));
