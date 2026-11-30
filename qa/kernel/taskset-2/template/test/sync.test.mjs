import test from 'node:test';
import assert from 'node:assert/strict';
import { createManualClock } from '../src/sync/clock.mjs';
import { normalizeRetry, backoffDelay, retryDelay, DEFAULT_RETRY } from '../src/sync/backoff.mjs';
import { TransportError, isRetryable, createTransport } from '../src/sync/transport.mjs';
import { Outbox } from '../src/sync/outbox.mjs';
import { SyncQueue } from '../src/sync/queue.mjs';
import { SyncService } from '../src/sync/sync-service.mjs';
import { startSyncLoop } from '../src/sync/scheduler.mjs';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const tick = () => new Promise((resolve) => { setImmediate(resolve); });

test('the manual clock fires timers in order and can clear them', async () => {
  const clock = createManualClock(1000);
  const fired = [];
  clock.setTimeout(() => fired.push(['b', clock.now()]), 200);
  clock.setTimeout(() => fired.push(['a', clock.now()]), 50);
  const never = clock.setTimeout(() => fired.push(['never', clock.now()]), 100);
  clock.clearTimeout(never);
  assert.equal(clock.pending, 2);
  await clock.advance(100);
  assert.deepEqual(fired, [['a', 1050]]);
  await clock.advance(100);
  assert.deepEqual(fired, [['a', 1050], ['b', 1200]]);
  assert.equal(clock.now(), 1200);
  assert.equal(clock.pending, 0);
});

test('pauses grow by the factor up to the cap', () => {
  const retry = normalizeRetry({ maxAttempts: 6, baseDelayMs: 100, factor: 3, maxDelayMs: 2000 });
  assert.deepEqual([1, 2, 3, 4, 5].map((attempt) => backoffDelay(attempt, retry)), [100, 300, 900, 2000, 2000]);
  assert.equal(DEFAULT_RETRY.maxAttempts, 1);
  assert.deepEqual({ ...normalizeRetry() }, { ...DEFAULT_RETRY });
  for (const broken of [{ maxAttempts: 0 }, { baseDelayMs: -1 }, { factor: 0.5 }, { baseDelayMs: 500, maxDelayMs: 100 }, null]) {
    assert.throws(() => normalizeRetry(broken), { name: 'ValidationError', code: 'INVALID_RETRY' });
  }
});

test('a Retry-After hint lengthens the pause but not beyond the cap', () => {
  const retry = normalizeRetry({ maxAttempts: 4, baseDelayMs: 100, factor: 2, maxDelayMs: 1000 });
  assert.equal(retryDelay(new TransportError(503), 2, retry), 200);
  assert.equal(retryDelay(new TransportError(429, 'slow down', { retryAfterMs: 450 }), 1, retry), 450);
  assert.equal(retryDelay(new TransportError(429, 'slow down', { retryAfterMs: 50 }), 1, retry), 100);
  assert.equal(retryDelay(new TransportError(429, 'slow down', { retryAfterMs: 5000 }), 1, retry), 1000);
  assert.equal(retryDelay(new Error('boom'), 1, retry), 100);
});

test('which failures are worth another try', () => {
  assert.equal(isRetryable(new TransportError(503)), true);
  assert.equal(isRetryable(new TransportError(429)), true);
  assert.equal(isRetryable(new TransportError(404)), false);
  assert.equal(isRetryable(Object.assign(new Error('reset'), { code: 'ECONNRESET' })), true);
  assert.equal(isRetryable(new Error('bug')), false);
  assert.equal(isRetryable(undefined), false);
});

test('the transport turns answers into results and errors', async () => {
  const clock = createManualClock(0);
  const answers = { acme: { status: 204 }, slow: { status: 429, headers: { 'retry-after': '2' } }, gone: { status: 410 } };
  const transport = createTransport({ clock, send: async (partner) => { if (partner === 'dead') throw new Error('socket hang up'); return answers[partner]; } });
  assert.deepEqual(await transport.push({ partner: 'acme', record: 'r', payload: {} }), { status: 204 });
  await assert.rejects(transport.push({ partner: 'slow', record: 'r' }), { name: 'TransportError', status: 429, retryAfterMs: 2000 });
  await assert.rejects(transport.push({ partner: 'gone', record: 'r' }), (error) => error.status === 410 && !isRetryable(error));
  await assert.rejects(transport.push({ partner: 'dead', record: 'r' }), (error) => error.status === 0 && isRetryable(error));
});

test('the outbox keeps the books', () => {
  const outbox = new Outbox();
  const first = outbox.add({ partner: 'acme', record: 'shipment-1', payload: { eta: 'Tue' } });
  const second = outbox.add({ partner: 'acme', record: 'shipment-2' });
  outbox.defer(first.id, new Error('busy'), 500);
  assert.deepEqual(outbox.due(100).map((entry) => entry.id), [second.id]);
  assert.deepEqual(outbox.due(500).map((entry) => entry.id), [first.id, second.id]);
  outbox.markSent(second.id);
  outbox.markFailed(first.id, new Error('refused'));
  assert.deepEqual(outbox.summary(), { pending: 0, sent: 1, failed: 1 });
  assert.equal(outbox.get(first.id).attempts, 2);
  assert.equal(outbox.get(first.id).error, 'refused');
  assert.throws(() => outbox.markSent(first.id), { code: 'ENTRY_CLOSED' });
  assert.throws(() => outbox.get('ob-99'), { name: 'NotFoundError', code: 'ENTRY_NOT_FOUND' });
  assert.throws(() => outbox.add({ partner: 'acme' }), { code: 'INVALID_ENTRY' });
});

test('jobs run one at a time in the order they were enqueued', async () => {
  const queue = new SyncQueue();
  const gates = [deferred(), deferred(), deferred()];
  const started = [];
  const results = gates.map((gate, index) => queue.enqueue({
    id: `job-${index}`,
    key: `acme/shipment-${index}`,
    run: (ctx) => { started.push([ctx.id, ctx.key, ctx.attempt]); return gate.promise; },
  }));
  assert.deepEqual(started, [['job-0', 'acme/shipment-0', 1]]);
  assert.equal(queue.stats().queued, 2);
  assert.equal(queue.stats().running, 1);
  gates[0].resolve('first');
  assert.equal(await results[0], 'first');
  await tick();
  assert.deepEqual(started.map(([id]) => id), ['job-0', 'job-1']);
  gates[1].reject(new Error('refused'));
  await assert.rejects(results[1], { message: 'refused' });
  gates[2].resolve('third');
  assert.equal(await results[2], 'third');
  await queue.onIdle();
  const stats = queue.stats();
  assert.deepEqual([stats.queued, stats.running, stats.succeeded, stats.failed], [0, 0, 2, 1]);
});

test('a job that finds the queue idle starts before enqueue returns', async () => {
  const queue = new SyncQueue();
  let called = false;
  const result = queue.enqueue({ id: 'a', key: 'k', run: () => { called = true; return 7; } });
  assert.equal(called, true);
  assert.equal(await result, 7);
  const thrown = new Error('bug in run');
  await assert.rejects(queue.enqueue({ id: 'b', key: 'k', run: () => { throw thrown; } }), (error) => error === thrown);
  await queue.onIdle();
  assert.equal(queue.stats().failed, 1);
});

test('onIdle waits for the queue to drain', async () => {
  const queue = new SyncQueue();
  await queue.onIdle();
  const gate = deferred();
  let idle = false;
  const result = queue.enqueue({ id: 'a', key: 'k', run: () => gate.promise });
  queue.onIdle().then(() => { idle = true; });
  await tick();
  assert.equal(idle, false);
  gate.resolve();
  await result;
  await tick();
  assert.equal(idle, true);
});

test('unusable jobs are refused right away', () => {
  const queue = new SyncQueue();
  for (const broken of [null, {}, { id: 'a', key: 'k' }, { id: '', key: 'k', run() {} }, { id: 'a', key: 7, run() {} }]) {
    assert.throws(() => queue.enqueue(broken), { name: 'ValidationError', code: 'INVALID_JOB' });
  }
  assert.equal(queue.stats().queued, 0);
});

test('a flush books what became of every entry', async () => {
  const clock = createManualClock(10000);
  const outbox = new Outbox();
  const answers = { acme: { status: 200 }, busy: { status: 503 }, strict: { status: 422 } };
  const pushed = [];
  const transport = createTransport({ clock, send: async (partner, body) => { pushed.push(`${partner}/${body.record}`); return answers[partner]; } });
  const service = new SyncService({ outbox, transport, queue: new SyncQueue(), clock, retry: { maxAttempts: 3, baseDelayMs: 1000, factor: 2, maxDelayMs: 8000 } });
  const ok = outbox.add({ partner: 'acme', record: 'shipment-1' });
  const later = outbox.add({ partner: 'busy', record: 'shipment-2' });
  const never = outbox.add({ partner: 'strict', record: 'shipment-3' });
  assert.deepEqual(await service.flush(), { sent: [ok.id], deferred: [later.id], failed: [never.id] });
  assert.deepEqual(pushed, ['acme/shipment-1', 'busy/shipment-2', 'strict/shipment-3']);
  assert.equal(outbox.get(later.id).nextAttemptAt, 11000);
  assert.deepEqual(await service.flush(), { sent: [], deferred: [], failed: [] });
  await clock.advance(1000);
  assert.deepEqual(await service.flush(), { sent: [], deferred: [later.id], failed: [] });
  assert.equal(outbox.get(later.id).nextAttemptAt, 13000);
  await clock.advance(2000);
  assert.deepEqual(await service.flush(), { sent: [], deferred: [], failed: [later.id] });
  assert.deepEqual(outbox.summary(), { pending: 0, sent: 1, failed: 2 });
  assert.throws(() => new SyncService({ outbox }), { code: 'INVALID_SERVICE' });
});

test('the sync loop flushes, pauses and stops', async () => {
  const clock = createManualClock(0);
  const errors = [];
  let calls = 0;
  const service = { flush: async () => { calls += 1; if (calls === 2) throw new Error('outbox offline'); } };
  const loop = startSyncLoop({ service, clock, intervalMs: 5000, onError: (error) => errors.push(error.message) });
  await clock.advance(0);
  assert.equal(loop.flushes, 1);
  await clock.advance(4999);
  assert.equal(calls, 1);
  await clock.advance(1);
  assert.equal(calls, 2);
  assert.deepEqual(errors, ['outbox offline']);
  await clock.advance(5000);
  assert.equal(calls, 3);
  await loop.stop();
  await clock.advance(20000);
  assert.equal(calls, 3);
  assert.equal(clock.pending, 0);
  assert.throws(() => startSyncLoop({ service, intervalMs: 0 }), { code: 'INVALID_LOOP' });
});
