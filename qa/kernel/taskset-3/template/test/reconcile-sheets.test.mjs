import test from 'node:test';
import assert from 'node:assert/strict';
import { dedupeRecords, diffSnapshots, duplicateKeys, findLine, firstDisagreement, reconcileCounts, reconcileManifests } from '../src/reconcile/index.mjs';

test('count sheets are reconciled loosely by default', () => {
  const report = reconcileCounts({ 'A-1': 40, 'B-2': 7, 'C-3': 1 }, { 'A-1': '40', 'B-2': 8, 'D-4': 2 });
  assert.equal(report.clean, false);
  assert.deepEqual(report.matched, ['A-1']);
  assert.deepEqual(report.mismatched.map((entry) => [entry.key, entry.finding.operator]), [['B-2', 'deepEqual']]);
  assert.deepEqual(report.missing.map((entry) => [entry.key, entry.finding.operator, entry.finding.actual]), [['C-3', 'missing', 1]]);
  assert.deepEqual(report.unexpected.map((entry) => [entry.key, entry.finding.operator, entry.finding.expected]), [['D-4', 'unexpected', 2]]);
  assert.equal(reconcileCounts({ 'A-1': 40 }, { 'A-1': '40' }, { rule: 'strict' }).clean, false);
});

test('composite keys of a map name the same stock when they are the same record', () => {
  const ours = new Map([[['north', 'A-1'], { units: 4 }], [['south', 'A-1'], { units: 9 }]]);
  const theirs = new Map([[['south', 'A-1'], { units: 9 }], [['north', 'A-1'], { units: 4 }]]);
  assert.equal(reconcileCounts(ours, theirs).clean, true);
  assert.deepEqual(duplicateKeys(new Map([[['n', 1], 1], [['s', 1], 2], [['n', 1], 3]])), [{ key: ['n', 1], positions: [0, 2] }]);
  assert.throws(() => reconcileCounts([], {}), { code: 'BAD_SHEET' });
});

test('manifests agree when their lines pair off, whatever the order', () => {
  const dock = [{ ref: 'BK-1', pallets: 2 }, { ref: 'BK-2', pallets: 1 }, { ref: 'BK-1', pallets: 2 }];
  const carrier = [{ ref: 'BK-2', pallets: 1 }, { ref: 'BK-1', pallets: 2 }, { ref: 'BK-3', pallets: 5 }];
  assert.deepEqual(reconcileManifests(dock, carrier), { same: false, pairs: [[0, 1], [1, 0]], onlyLeft: [2], onlyRight: [2] });
  assert.equal(reconcileManifests(dock, [dock[2], dock[0], dock[1]]).same, true);
  assert.equal(reconcileManifests([{ pallets: 2 }], [{ pallets: '2' }], { comparison: 'loose' }).same, true);
  assert.throws(() => reconcileManifests(dock, carrier, { comparison: 'fuzzy' }), { code: 'BAD_COMPARISON' });
  assert.deepEqual(dedupeRecords(dock).dropped, [2]);
  assert.equal(findLine(carrier, { ref: 'BK-3' }), 2);
  assert.equal(findLine(carrier, { ref: 'BK-9' }), -1);
});

test('ledger snapshots are compared account by account', () => {
  const before = { cash: { balance: 100 }, freight: { balance: 20 }, old: { balance: 0 } };
  const after = { cash: { balance: 100 }, freight: { balance: 25 }, duty: { balance: 3 } };
  const report = diffSnapshots(before, after);
  assert.deepEqual(report.added, ['duty']);
  assert.deepEqual(report.removed, ['old']);
  assert.deepEqual(report.unchanged, ['cash']);
  assert.equal(report.changed.length, 1);
  assert.equal(report.changed[0].account, 'freight');
  assert.equal(report.changed[0].finding.actual, after.freight);
  assert.equal(report.changed[0].finding.expected, before.freight);
  assert.equal(firstDisagreement([before, { ...before }, after]), 2);
  assert.equal(firstDisagreement([before]), -1);
});
