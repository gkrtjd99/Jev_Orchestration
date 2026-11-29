import test from 'node:test';
import assert from 'node:assert/strict';
import { createDesk, execute, readJournal, viewParcel } from '../src/desk/index.mjs';

const MORNING = Date.UTC(2026, 2, 2, 0, 30); // 09:30 at the desk on 2 March 2026

function openDesk(settings = {}) {
  const clock = { now: MORNING };
  const desk = createDesk({
    clock: () => clock.now,
    operators: [{ id: 'kim', role: 'clerk' }, { id: 'lee', role: 'senior' }, { id: 'park', role: 'supervisor' }],
    ...settings,
  });
  const run = (name, args) => execute(desk, name, args);
  const takeIn = (extra = {}) => run('receive', { operator: 'kim', recipient: 'Kim Minji', sizeClass: 'M', weightKg: '1.250', shelf: 'A-01', ...extra }).parcels[0].ref;
  return { desk, clock, run, takeIn };
}
const throwsCode = (fn, name, code) => assert.throws(fn, (error) => error.name === name && error.code === code);

test('hold freezes a parcel until it is released', () => {
  const { desk, run, takeIn } = openDesk();
  const ref = takeIn();
  const held = run('hold', { operator: 'kim', ref, reason: 'Customs', until: '2026-03-10', note: 'papers missing' });
  assert.equal(held.ok, true);
  assert.deepEqual([held.parcels[0].status, held.parcels[0].hold], ['held', { reason: 'customs', until: '2026-03-10' }]);

  assert.equal(run('hold', { operator: 'kim', ref, reason: 'damage', until: '2026-03-12' }).code, 'PARCEL_HELD');
  assert.equal(run('relocate', { operator: 'kim', refs: [ref], shelf: 'A-02' }).code, 'PARCEL_HELD');
  assert.equal(run('annotate', { operator: 'kim', ref, add: ['customs'] }).code, 'PARCEL_HELD');
  assert.equal(run('handover', { operator: 'kim', refs: [ref], receivedBy: 'Kim Minji' }).code, 'PARCEL_HELD');
  assert.equal(viewParcel(desk, ref).version, 2);

  assert.equal(run('release', { operator: 'kim', ref }).code, 'FORBIDDEN');
  const released = run('release', { operator: 'lee', ref, note: 'papers arrived' });
  assert.deepEqual([released.parcels[0].status, released.parcels[0].hold, released.parcels[0].updatedBy], ['stored', null, 'lee']);
  assert.equal(run('release', { operator: 'lee', ref }).code, 'NOT_HELD');
  assert.deepEqual(readJournal(desk, { ref }).map((entry) => [entry.command, entry.operator, entry.note]), [
    ['receive', 'kim', null], ['hold', 'kim', 'papers missing'], ['release', 'lee', 'papers arrived'],
  ]);
});

test('a hold is looked at again within the window of the tariff', () => {
  const { run, takeIn } = openDesk({ tariff: { maxHoldDays: 10 } });
  const ref = takeIn();
  throwsCode(() => run('hold', { operator: 'kim', ref, reason: 'customs', until: '2026-03-01' }), 'ValidationError', 'DATE_OUT_OF_RANGE');
  throwsCode(() => run('hold', { operator: 'kim', ref, reason: 'customs', until: '2026-03-13' }), 'ValidationError', 'DATE_OUT_OF_RANGE');
  throwsCode(() => run('hold', { operator: 'kim', ref, reason: 'customs', until: '12 March' }), 'ValidationError', 'INVALID_DATE');
  throwsCode(() => run('hold', { operator: 'kim', ref, reason: 'weather', until: '2026-03-10' }), 'ValidationError', 'INVALID_REASON');
  assert.equal(run('hold', { operator: 'kim', ref, reason: 'customs', until: '2026-03-12' }).ok, true);
});

test('extend charges the daily fee for the days a parcel gains', () => {
  const { desk, run, takeIn } = openDesk();
  const [medium, large] = [takeIn(), takeIn({ sizeClass: 'L' })];
  run('extend', { operator: 'kim', refs: [large], until: '2026-03-11' });
  assert.equal(viewParcel(desk, large).charged, '6.00');

  const result = run('extend', { operator: 'kim', refs: [large, medium], until: '2026-03-14' });
  assert.equal(result.ok, true);
  assert.equal(result.amount, '15.00');
  assert.deepEqual(result.amounts, [{ ref: medium, amount: '6.00' }, { ref: large, amount: '9.00' }]);
  assert.deepEqual(result.parcels.map((parcel) => [parcel.ref, parcel.storedUntil, parcel.charged]), [[medium, '2026-03-14', '6.00'], [large, '2026-03-14', '15.00']]);
  assert.equal(result.voucher, 'V-000002');
  assert.deepEqual(readJournal(desk, { from: result.entries[0] }).map((entry) => [entry.ref, entry.voucher]), [[medium, 'V-000002'], [large, 'V-000002']]);

  assert.deepEqual(run('extend', { operator: 'kim', refs: [medium, large], until: '2026-03-14' }).problems, [
    { ref: medium, code: 'NOT_LATER' }, { ref: large, code: 'NOT_LATER' },
  ]);
  throwsCode(() => run('extend', { operator: 'kim', refs: [medium], until: '2026-03-02' }), 'ValidationError', 'DATE_OUT_OF_RANGE');
});

test('extend can be tried out first', () => {
  const { desk, run, takeIn } = openDesk();
  const ref = takeIn();
  const before = viewParcel(desk, ref);
  const trial = run('extend', { operator: 'kim', refs: [ref], until: '2026-03-19', dryRun: true });
  assert.equal(trial.dryRun, true);
  assert.equal(trial.amount, '12.00');
  assert.deepEqual([trial.voucher, trial.entries], [null, []]);
  assert.deepEqual(viewParcel(desk, ref), before);
  assert.equal(readJournal(desk).length, 1);

  const real = run('extend', { operator: 'kim', refs: [ref], until: '2026-03-19' });
  assert.deepEqual(real.parcels, trial.parcels);
  assert.equal(real.voucher, 'V-000001');
});

test('a clerk cannot extend for more than the clerk limit in one go', () => {
  const { desk, run, takeIn } = openDesk({ limits: { clerk: 2000 } });
  const refs = [takeIn({ sizeClass: 'L' }), takeIn({ sizeClass: 'L' })];
  const over = run('extend', { operator: 'kim', refs, until: '2026-03-13' });
  assert.deepEqual(over.problems, [{ ref: null, code: 'OVER_LIMIT' }]);
  assert.equal(viewParcel(desk, refs[0]).storedUntil, '2026-03-09');
  assert.equal(run('extend', { operator: 'lee', refs, until: '2026-03-13' }).amount, '24.00');
});

test('extend can insist on the versions the caller saw', () => {
  const { run, takeIn } = openDesk();
  const [first, second] = [takeIn(), takeIn()];
  run('reweigh', { operator: 'kim', ref: second, weightKg: '2.000' });
  const staleOne = run('extend', { operator: 'kim', refs: [first, second], until: '2026-03-12', expectedVersions: { [first]: 1, [second.toLowerCase()]: 1 } });
  assert.deepEqual(staleOne.problems, [{ ref: second, code: 'VERSION_MISMATCH' }]);
  assert.equal(run('extend', { operator: 'kim', refs: [first, second], until: '2026-03-12', expectedVersions: { [second]: 2 } }).ok, true);
  throwsCode(() => run('extend', { operator: 'kim', refs: [first], until: '2026-03-15', expectedVersions: { [second]: 3 } }), 'ValidationError', 'INVALID_VERSION');
});
