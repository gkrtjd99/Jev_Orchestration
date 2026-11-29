import test from 'node:test';
import assert from 'node:assert/strict';
import { EventLog, Projector, SnapshotStore, bayStock, palletLedger, defineProjection, normalizeEvent } from '../src/events/index.mjs';

let counter = 0;
const at = (minute) => `2026-03-02T08:${String(minute).padStart(2, '0')}:00.000Z`;
const event = (stream, seq, type, data, minute = seq) => ({ id: `e-${counter += 1}`, stream, seq, type, at: at(minute), data });
const received = (pallet, seq, bay, lines) => event(`pallet:${pallet}`, seq, 'pallet.received', { pallet, bay, lines });
const moved = (pallet, seq, bay) => event(`pallet:${pallet}`, seq, 'pallet.moved', { pallet, bay });
const picked = (pallet, seq, sku, units) => event(`pallet:${pallet}`, seq, 'pallet.picked', { pallet, sku, units });
const adjusted = (pallet, seq, sku, units) => event(`pallet:${pallet}`, seq, 'pallet.adjusted', { pallet, sku, units });
const shipped = (pallet, seq) => event(`pallet:${pallet}`, seq, 'pallet.shipped', { pallet });

test('events that arrive in order are committed with consecutive positions', () => {
  const log = new EventLog();
  const first = log.accept(received('P-1', 1, 'A1', [{ sku: 'TEA', units: 10 }]));
  const second = log.accept(moved('P-1', 2, 'A2'));
  const other = log.accept(received('P-2', 1, 'B1', [{ sku: 'RICE', units: 4 }]));
  assert.equal(first.status, 'committed');
  assert.deepEqual([first, second, other].map((result) => result.committed.map((record) => record.position)), [[1], [2], [3]]);
  assert.equal(log.head, 3);
  assert.equal(log.version('pallet:P-1'), 2);
  assert.equal(log.version('pallet:P-9'), 0);
  assert.deepEqual(log.read().map((record) => record.type), ['pallet.received', 'pallet.moved', 'pallet.received']);
  assert.deepEqual(log.readStream('pallet:P-1').map((record) => record.seq), [1, 2]);
});

test('an event that is ahead of its stream waits for its predecessor', () => {
  const log = new EventLog();
  const late = moved('P-1', 2, 'A2');
  const early = received('P-1', 1, 'A1', [{ sku: 'TEA', units: 10 }]);
  assert.deepEqual(log.accept(late), { status: 'waiting', committed: [] });
  assert.deepEqual(log.pending('pallet:P-1'), [2]);
  assert.equal(log.head, 0);
  const result = log.accept(early);
  assert.equal(result.status, 'committed');
  assert.deepEqual(result.committed.map((record) => [record.seq, record.position]), [[1, 1], [2, 2]]);
  assert.deepEqual(log.pending('pallet:P-1'), []);
});

test('a redelivery of a committed event is ignored', () => {
  const log = new EventLog();
  const first = received('P-1', 1, 'A1', [{ sku: 'TEA', units: 10 }]);
  log.accept(first);
  assert.deepEqual(log.accept({ ...first }), { status: 'duplicate', committed: [] });
  assert.equal(log.head, 1);
});

test('a different event for a committed seq is a conflict', () => {
  const log = new EventLog();
  log.accept(received('P-1', 1, 'A1', [{ sku: 'TEA', units: 10 }]));
  assert.throws(() => log.accept(moved('P-1', 1, 'A2')), { name: 'ConflictError', code: 'SEQ_CONFLICT' });
  assert.equal(log.head, 1);
});

test('unusable events are refused', () => {
  const log = new EventLog();
  const good = received('P-1', 1, 'A1', [{ sku: 'TEA', units: 10 }]);
  for (const broken of [
    { ...good, id: '' },
    { ...good, seq: 0 },
    { ...good, seq: 1.5 },
    { ...good, at: 'yesterday' },
    { ...good, data: { pallet: 'P-1', bay: 'A1', lines: [] } },
    { ...good, data: { pallet: 'P-1', bay: 'A1', lines: [{ sku: 'TEA', units: 0 }] } },
    { ...good, data: { pallet: 'P-1', bay: 'A1', lines: [{ sku: 'TEA', units: 1 }, { sku: 'TEA', units: 2 }] } },
    null,
  ]) {
    assert.throws(() => log.accept(broken), { name: 'ValidationError', code: 'INVALID_EVENT' });
  }
  assert.equal(log.head, 0);
  assert.equal(normalizeEvent({ ...good, at: '2026-03-02T09:00:00+01:00' }).at, '2026-03-02T08:00:00.000Z');
  assert.deepEqual(normalizeEvent({ id: 'x', stream: 's', seq: 1, type: 'gate.opened', at: at(1) }).data, {});
});

test('read pages through the log', () => {
  const log = new EventLog();
  for (let seq = 1; seq <= 5; seq += 1) log.accept(event('gate:north', seq, 'gate.opened', { lane: seq }));
  assert.deepEqual(log.read({ after: 1, limit: 2 }).map((record) => record.position), [2, 3]);
  assert.deepEqual(log.read({ after: 4 }).map((record) => record.position), [5]);
  assert.deepEqual(log.read({ after: 5 }), []);
  assert.deepEqual(log.readStream('gate:north', { fromSeq: 4 }).map((record) => record.seq), [4, 5]);
  assert.deepEqual(log.readStream('gate:south'), []);
  assert.throws(() => log.read({ after: -1 }), { code: 'INVALID_RANGE' });
  assert.throws(() => log.read({ limit: 0 }), { code: 'INVALID_RANGE' });
});

test('listeners hear about committed events until they unsubscribe', () => {
  const log = new EventLog();
  const heard = [];
  const unsubscribe = log.subscribe((record) => heard.push(`${record.stream}#${record.seq}`));
  log.accept(event('gate:north', 2, 'gate.opened', {}));
  log.accept(event('gate:north', 1, 'gate.opened', {}));
  unsubscribe();
  log.accept(event('gate:north', 3, 'gate.opened', {}));
  assert.deepEqual(heard, ['gate:north#1', 'gate:north#2']);
  assert.throws(() => log.subscribe('nope'), { code: 'INVALID_LISTENER' });
});

test('bay stock follows the pallets', () => {
  const log = new EventLog();
  const stock = new Projector(log, bayStock).start();
  log.accept(received('P-1', 1, 'A1', [{ sku: 'TEA', units: 10 }, { sku: 'RICE', units: 6 }]));
  log.accept(received('P-2', 1, 'A1', [{ sku: 'TEA', units: 5 }]));
  log.accept(picked('P-1', 2, 'TEA', 4));
  log.accept(moved('P-2', 2, 'B4'));
  log.accept(adjusted('P-1', 3, 'RICE', 0));
  log.accept(picked('P-2', 3, 'TEA', 9));
  assert.deepEqual(stock.state, {
    bays: { A1: { TEA: 6 }, B4: { TEA: 5 } },
    pallets: { 'P-1': { bay: 'A1', lines: { TEA: 6 } }, 'P-2': { bay: 'B4', lines: { TEA: 5 } } },
    skipped: 1,
  });
  log.accept(shipped('P-2', 4));
  log.accept(shipped('P-1', 4));
  assert.deepEqual(stock.state, { bays: {}, pallets: {}, skipped: 1 });
  assert.equal(stock.position, 8);
});

test('the pallet ledger keeps the life of a pallet', () => {
  const log = new EventLog();
  const ledger = new Projector(log, palletLedger).start();
  log.accept(received('P-7', 1, 'C2', [{ sku: 'TEA', units: 10 }, { sku: 'RICE', units: 6 }], 1));
  log.accept(moved('P-7', 2, 'C3'));
  log.accept(moved('P-7', 3, 'C3'));
  log.accept(picked('P-7', 4, 'TEA', 10));
  log.accept(picked('P-7', 5, 'RICE', 7));
  log.accept(adjusted('P-7', 6, 'SALT', 2));
  log.accept(shipped('P-7', 7, 30));
  log.accept(moved('P-7', 8, 'A1'));
  assert.deepEqual(ledger.state, {
    pallets: {
      'P-7': {
        status: 'shipped', bay: 'C3', receivedAt: at(1), shippedAt: at(7), moves: 1, picks: 1,
        manifest: [{ sku: 'TEA', units: 0 }, { sku: 'RICE', units: 6 }, { sku: 'SALT', units: 2 }],
      },
    },
  });
});

test('a projector catches up when it starts and when it is started again', () => {
  const log = new EventLog();
  log.accept(received('P-1', 1, 'A1', [{ sku: 'TEA', units: 10 }]));
  const ledger = new Projector(log, palletLedger);
  assert.equal(ledger.position, 0);
  assert.equal(ledger.start().position, 1);
  ledger.stop();
  log.accept(moved('P-1', 2, 'A2'));
  assert.equal(ledger.position, 1);
  assert.equal(ledger.running, false);
  ledger.start();
  assert.equal(ledger.position, 2);
  assert.equal(ledger.state.pallets['P-1'].bay, 'A2');
});

test('rebuilding folds the log again', () => {
  const log = new EventLog();
  const ledger = new Projector(log, palletLedger).start();
  log.accept(received('P-1', 1, 'A1', [{ sku: 'TEA', units: 10 }]));
  log.accept(moved('P-1', 2, 'A2'));
  log.accept(shipped('P-1', 3));
  const before = ledger.state;
  assert.deepEqual(ledger.rebuild().state, before);
  assert.equal(ledger.position, 3);
});

test('a snapshot puts another projector on the same state', () => {
  const log = new EventLog();
  const ledger = new Projector(log, palletLedger).start();
  log.accept(received('P-1', 1, 'A1', [{ sku: 'TEA', units: 10 }]));
  log.accept(moved('P-1', 2, 'A2'));
  const snapshot = ledger.snapshot();
  assert.deepEqual({ name: snapshot.name, version: snapshot.version, position: snapshot.position }, { name: 'pallet-ledger', version: 1, position: 2 });
  const copy = new Projector(log, palletLedger).restore(snapshot);
  assert.equal(copy.position, 2);
  assert.deepEqual(copy.state, ledger.state);
  assert.throws(() => new Projector(log, bayStock).restore(snapshot), { name: 'ValidationError', code: 'SNAPSHOT_MISMATCH' });
  assert.throws(() => new Projector(log, palletLedger).restore({ ...snapshot, version: 2 }), { code: 'SNAPSHOT_MISMATCH' });
  assert.throws(() => new Projector(new EventLog(), palletLedger).restore(snapshot), { code: 'INVALID_SNAPSHOT' });
});

test('a projector saves snapshots of its own', () => {
  const log = new EventLog();
  const snapshots = new SnapshotStore({ keep: 2 });
  new Projector(log, palletLedger, { snapshotEvery: 2, snapshots }).start();
  assert.equal(snapshots.latest('pallet-ledger'), null);
  for (let seq = 1; seq <= 7; seq += 1) log.accept(event('gate:north', seq, 'gate.opened', {}));
  assert.equal(snapshots.list('pallet-ledger').length, 2);
  assert.equal(snapshots.latest('pallet-ledger').name, 'pallet-ledger');
  assert.deepEqual(snapshots.list('bay-stock'), []);
  assert.throws(() => new Projector(log, palletLedger, { snapshotEvery: 2 }), { code: 'INVALID_PROJECTOR' });
  assert.throws(() => snapshots.save({ name: 'x' }), { code: 'INVALID_SNAPSHOT' });
  assert.throws(() => new SnapshotStore({ keep: 0 }), { code: 'INVALID_KEEP' });
});

test('a projection of your own', () => {
  const gates = defineProjection({
    name: 'gate-count',
    init: () => ({ opened: 0 }),
    handlers: { 'gate.opened': (state) => ({ opened: state.opened + 1 }) },
  });
  const log = new EventLog();
  const counter = new Projector(log, gates).start();
  log.accept(event('gate:north', 1, 'gate.opened', {}));
  log.accept(event('gate:south', 1, 'gate.opened', {}));
  log.accept(event('gate:south', 2, 'gate.closed', {}));
  assert.deepEqual(counter.state, { opened: 2 });
  assert.equal(gates.version, 1);
  assert.throws(() => defineProjection({ name: 'broken', handlers: {} }), { code: 'INVALID_PROJECTION' });
});
