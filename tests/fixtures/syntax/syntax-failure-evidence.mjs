import { constants as osConstants } from 'node:os';
import { diagnosticError } from '../../../src/diagnostics/diagnostics.ts';

const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const oneOf = (value, values) => values.includes(value) ? value : null;
const state = value => oneOf(value, ['initializing', 'ready', 'transitioning', 'unavailable', 'disabled', 'disposed']);
const reason = value => oneOf(value, ['initializing', 'ready', 'proven_loss', 'handoff', 'optional_unavailable', 'unproved_exit',
  'activation_deferred', 'worker_unavailable', 'exhausted_route', 'transport_closed', 'transport_uncertain', 'transport_denied',
  'suspended', 'disabled', 'disposed']);
const code = value => diagnosticError({code: value});
const attemptIdentity = value => ({
  driverRun: typeof value.driverRun === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(value.driverRun) ? value.driverRun : null,
  session: oneOf(value.session, ['startup', 'new', 'reload', 'resume', 'fork']),
  attempt: count(value.attempt),
});
const spawnFailure = value => value ? { phase: oneOf(value.phase, ['throw', 'error']), code: code(value.code) } : null;
const childExit = value => {
  if (Number.isSafeInteger(value?.code)) return { code: value.code };
  if (typeof value?.signal === 'string' && Object.hasOwn(osConstants.signals, value.signal)) return { signal: value.signal };
  return null;
};
const failureStage = value => oneOf(value, ['factory', 'describe', 'metadata']);
const failureReason = value => oneOf(value, ['deadline', 'cancelled', 'rejected', 'expected-unavailable', 'ended', 'retired',
  'preflight-rejected', 'invalid', 'remote-refused', 'decoder-rejected']);
const end = value => oneOf(value, ['lost', 'closed', 'uncertain', 'denied']);
const cancelled = value => typeof value === 'boolean' ? value : null;

const inodePart = value => typeof value === 'string' && /^\d{1,20}$/u.test(value);
const fileIdentity = value => inodePart(value?.dev) && inodePart(value?.ino) ? { dev: value.dev, ino: value.ino } : null;

function launchEvidence(probe) {
  const staged = fileIdentity(probe.staged), sampled = fileIdentity(probe.sampled);
  const selection = oneOf(probe.selection, ['cache', 'installed', 'downloaded']) ?? 'unknown';
  const identity = oneOf(probe.identity, ['same', 'changed']) ?? 'unknown';
  const sameCache = selection === 'cache' && identity === 'same' && staged && sampled && staged.dev === sampled.dev && staged.ino === sampled.ino;
  const scan = (sameCache && oneOf(probe.scan, ['complete', 'partial'])) || 'unavailable';
  const self = count(probe.writable?.self), child = count(probe.writable?.child);
  return { copyCompleted: probe.copyCompleted === true, selection, staged, sampled, identity, execTarget: 'unobserved', scan,
    writable: scan !== 'unavailable' && self !== null && child !== null && self + child <= 128 ? { self, child } : null };
}

export function readinessEvidence({sample, receipt}) {
  const {client, counts, broker, source, ownedStartup, brokerStartupFailure} = sample ?? {};
  const provider = client?.provider;
  const index = count(ownedStartup?.transport);
  const transport = index === null ? undefined : sample?.transports?.[index];
  const attempt = count(ownedStartup?.brokerAttempt);
  const observed = attempt !== null && brokerStartupFailure?.attempt === attempt ? brokerStartupFailure : undefined;
  const probe = ownedStartup?.launchProbe;
  const synchronousBusy = transport?.spawnFailure?.phase === 'throw' && transport.spawnFailure.code === 'ETXTBSY';
  return {
    receipt: { id: count(receipt?.id), generation: count(receipt?.generation), frames: count(receipt?.frames) },
    controller: count(sample?.controller),
    readiness: { providerReady: provider?.availability === undefined ? null : provider.availability === 'ready',
      effectiveTheme: client == null ? null : Boolean(client.effective), unsettledSourceJobs: count(source?.globalUnsettledJobs) },
    provider: provider ? { availability: state(provider.availability), reason: reason(provider.reason),
      generation: count(provider.generation), kind: oneOf(provider.kind, ['owned', 'shared']) } : null,
    counters: { acquisitions: count(counts?.acquisitions), describeReplies: count(counts?.describeReplies),
      downloads: count(counts?.downloads), ownedAttempts: count(broker?.ownedAttempts), sharedAttempts: count(broker?.sharedAttempts),
      controls: count(broker?.controls), accepted: count(broker?.candidatesAccepted), rejected: count(broker?.candidatesRejected),
      closeFailures: count(broker?.closeFailures), ownedTransports: count(sample?.transports?.length),
      sharedTransports: count(sample?.sharedTransports?.length) },
    ownedStartup: ownedStartup ? { ...attemptIdentity(ownedStartup),
      ...(probe && synchronousBusy && { launchProbe: launchEvidence(probe) }),
      offlineFetchBlocked: ownedStartup.offlineFetchBlocked === true,
      failure: ownedStartup.failure ? { stage: oneOf(ownedStartup.failure.stage, ['mkdir', 'copy', 'acquire']),
        code: code(ownedStartup.failure.code), cancelled: cancelled(ownedStartup.failure.cancelled) } : null,
      factoryFailure: ownedStartup.factoryFailure ? { code: code(ownedStartup.factoryFailure.code), cancelled: cancelled(ownedStartup.factoryFailure.cancelled),
        integrity: oneOf(ownedStartup.factoryFailure.integrity, ['downloaded-content']), cacheDigestMismatch: cancelled(ownedStartup.factoryFailure.cacheDigestMismatch) } : null,
      brokerFailure: observed ? { stage: failureStage(observed.stage), reason: failureReason(observed.reason),
        code: observed.code === undefined ? null : code(observed.code), end: end(observed.end) } : null,
      transport: transport ? { state: oneOf(transport.childState, ['running', 'retiring', 'exited']), pidAssigned: count(transport.pid) > 1,
        end: end(transport.endReason), spawnCount: count(transport.spawnCount),
        retirementTrigger: oneOf(transport.retirementTrigger, ['request-deadline', 'process-error', 'pipe-io', 'stdout-eof', 'reply-protocol', 'child-exit']),
        childExit: transport.retirementTrigger === 'child-exit' ? childExit(transport.childExit) : null,
        spawnFailure: spawnFailure(transport.spawnFailure), unsettledControl: count(transport.unsettledControl),
        liveTimers: count(transport.liveTimers) } : null } : null,
  };
}

export function cleanupEvidence(failures, spawnFailures) {
  const selected = spawnFailures.length > 4 ? [spawnFailures[0], ...spawnFailures.slice(-3)] : spawnFailures;
  return { failures: failures.map(({stage,error}) => ({stage, code:diagnosticError(error)})), spawnFailureCount: spawnFailures.length,
    spawnFailures: selected.map(value => ({...attemptIdentity(value), ...spawnFailure(value)})) };
}
