import test from 'node:test';
import assert from 'node:assert/strict';
import { createDesk, execute, readJournal, shelfContents, viewParcel } from '../src/desk/index.mjs';

const MORNING = Date.UTC(2026, 2, 2, 0, 30); // 09:30 at the desk on 2 March 2026
const DAY = 86400000;

function openDesk(settings = {}) {
  const clock = { now: MORNING };
  const desk = createDesk({
    clock: () => clock.now,
    operators: [{ id: 'kim', role: 'clerk' }, { id: 'lee', role: 'senior' }, { id: 'park', role: 'supervisor' }, { id: 'old', role: 'clerk', active: false }],
    shelves: { 'A-01': 3, 'A-02': 2, 'B-01': 1 },
    ...settings,
  });
  const run = (name, args) => execute(desk, name, args);
  const takeIn = (extra = {}) => run('receive', { operator: 'kim', recipient: 'Kim Minji', sizeClass: 'M', weightKg: '1.250', shelf: 'A-01', ...extra }).parcels[0].ref;
  return { desk, clock, run, takeIn };
}
const throwsCode = (fn, name, code) => assert.throws(fn, (error) => error.name === name && error.code === code);

test('receive puts a parcel on a shelf under the next reference', () => {
  const { desk, run } = openDesk();
  const result = run('receive', { operator: 'kim', recipient: '  Kim   Minji ', sizeClass: 'm', weightKg: '1.25', shelf: 'a-01', tags: ['Fragile', 'id-check'] });
  assert.equal(result.ok, true);
  assert.deepEqual(result.entries, [1]);
  assert.deepEqual(result.parcels, [{
    ref: 'DSK-000001', status: 'stored', shelf: 'A-01', sizeClass: 'M', weightKg: '1.250', recipient: 'Kim Minji',
    receivedOn: '2026-03-02', storedUntil: '2026-03-09', hold: null, tags: ['fragile', 'id-check'],
    charged: '0.00', waived: '0.00', paid: '0.00', balance: '0.00', version: 1, updatedAt: '2026-03-02T00:30:00.000Z', updatedBy: 'kim',
  }]);
  assert.deepEqual(viewParcel(desk, 'dsk-000001'), result.parcels[0]);
  assert.equal(run('receive', { operator: 'kim', recipient: 'Lee Jun', sizeClass: 'S', weightKg: '0.300', shelf: 'A-02' }).parcels[0].ref, 'DSK-000002');
});

test('receive checks what it is given', () => {
  const { run } = openDesk();
  const good = { operator: 'kim', recipient: 'Kim Minji', sizeClass: 'M', weightKg: '1.250', shelf: 'A-01' };
  throwsCode(() => run('receive', { ...good, sizeClass: 'XL' }), 'ValidationError', 'INVALID_SIZE');
  throwsCode(() => run('receive', { ...good, weightKg: 1.25 }), 'ValidationError', 'INVALID_WEIGHT');
  throwsCode(() => run('receive', { ...good, shelf: 'Z-99' }), 'ValidationError', 'UNKNOWN_SHELF');
  throwsCode(() => run('receive', { ...good, shelf: 'top' }), 'ValidationError', 'INVALID_SHELF');
  throwsCode(() => run('receive', { ...good, recipient: '' }), 'ValidationError', 'INVALID_NAME');
  throwsCode(() => run('receive', { ...good, tags: Array.from({ length: 9 }, (_, index) => `t${index}`) }), 'ValidationError', 'TOO_MANY_TAGS');
  throwsCode(() => run('receive', { ...good, operator: 'old' }), 'ValidationError', 'OPERATOR_INACTIVE');
  throwsCode(() => run('receive', { ...good, operator: 'nobody' }), 'ValidationError', 'UNKNOWN_OPERATOR');
  throwsCode(() => run('recieve', good), 'ValidationError', 'UNKNOWN_COMMAND');
});

test('a full shelf takes no more parcels and uses up no reference', () => {
  const { run, takeIn } = openDesk();
  takeIn({ shelf: 'B-01' });
  const full = run('receive', { operator: 'kim', recipient: 'Lee Jun', sizeClass: 'S', weightKg: '0.300', shelf: 'B-01' });
  assert.deepEqual(full, { ok: false, command: 'receive', dryRun: false, code: 'SHELF_FULL', problems: [{ ref: null, code: 'SHELF_FULL' }] });
  assert.equal(takeIn({ shelf: 'A-02' }), 'DSK-000002');
});

test('relocate moves the whole trolley or nothing', () => {
  const { desk, run, takeIn } = openDesk();
  const [first, second, third] = [takeIn(), takeIn(), takeIn({ shelf: 'A-02' })];
  const mixed = run('relocate', { operator: 'kim', refs: [third, first], shelf: 'A-02' });
  assert.equal(mixed.ok, false);
  assert.deepEqual(mixed.problems, [{ ref: third, code: 'SAME_SHELF' }]);
  assert.deepEqual(shelfContents(desk, 'A-01'), [first, second]);

  const tooMany = run('relocate', { operator: 'kim', refs: [first, second], shelf: 'A-02' });
  assert.equal(tooMany.code, 'SHELF_FULL');

  const one = run('relocate', { operator: 'kim', refs: [second], shelf: 'a-02', note: ' aisle A is  being cleaned ' });
  assert.equal(one.ok, true);
  assert.deepEqual(one.parcels.map((parcel) => [parcel.ref, parcel.shelf, parcel.version]), [[second, 'A-02', 2]]);
  assert.deepEqual(shelfContents(desk, 'A-02'), [second, third]);
  assert.equal(readJournal(desk).at(-1).note, 'aisle A is being cleaned');
  throwsCode(() => run('relocate', { operator: 'kim', refs: [first, 'DSK-000099'], shelf: 'A-02' }), 'NotFoundError', 'UNKNOWN_PARCEL');
});

test('reweigh and relabel correct the label', () => {
  const { desk, run, takeIn } = openDesk();
  const ref = takeIn();
  assert.equal(run('reweigh', { operator: 'kim', ref, weightKg: '1.250' }).code, 'SAME_WEIGHT');
  assert.equal(run('reweigh', { operator: 'kim', ref, weightKg: '1.31' }).parcels[0].weightKg, '1.310');
  assert.equal(run('relabel', { operator: 'kim', ref, recipient: 'Kim Minji', sizeClass: 'm' }).code, 'NO_CHANGE');
  const relabelled = run('relabel', { operator: 'kim', ref, recipient: 'Kim Minjae', sizeClass: 'L' });
  assert.deepEqual([relabelled.parcels[0].recipient, relabelled.parcels[0].sizeClass], ['Kim Minjae', 'L']);
  assert.deepEqual(readJournal(desk, { ref }).at(-1).changes, { sizeClass: { from: 'M', to: 'L' }, recipient: { from: 'Kim Minji', to: 'Kim Minjae' } });
  throwsCode(() => run('relabel', { operator: 'kim', ref }), 'ValidationError', 'NOTHING_TO_DO');
  assert.equal(viewParcel(desk, ref).version, 3);
});

test('annotate keeps the tags sorted', () => {
  const { run, takeIn } = openDesk();
  const ref = takeIn({ tags: ['fragile'] });
  const tagged = run('annotate', { operator: 'kim', ref, add: ['VIP', 'cold'], remove: ['fragile'] });
  assert.deepEqual(tagged.parcels[0].tags, ['cold', 'vip']);
  assert.equal(run('annotate', { operator: 'kim', ref, add: ['cold'] }).code, 'NO_CHANGE');
  assert.equal(run('annotate', { operator: 'kim', ref, add: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }).code, 'TOO_MANY_TAGS');
  throwsCode(() => run('annotate', { operator: 'kim', ref }), 'ValidationError', 'NOTHING_TO_DO');
  throwsCode(() => run('annotate', { operator: 'kim', ref, add: ['not a tag'] }), 'ValidationError', 'INVALID_TAG');
});

test('handover closes parcels that owe nothing', () => {
  const { desk, run, takeIn } = openDesk();
  const [first, second] = [takeIn(), takeIn()];
  run('charge', { operator: 'kim', ref: second, amount: '4.00', fee: 'handling' });
  const refusedOne = run('handover', { operator: 'kim', refs: [first, second], receivedBy: 'Kim Minji' });
  assert.deepEqual(refusedOne.problems, [{ ref: second, code: 'BALANCE_DUE' }]);
  assert.equal(viewParcel(desk, first).status, 'stored');

  run('pay', { operator: 'kim', ref: second, amount: '4.00', method: 'card' });
  const given = run('handover', { operator: 'kim', refs: [second, first], receivedBy: ' Kim  Minji' });
  assert.deepEqual(given.parcels.map((parcel) => [parcel.ref, parcel.status, parcel.shelf]), [[first, 'collected', null], [second, 'collected', null]]);
  assert.deepEqual(shelfContents(desk, 'A-01'), []);
  const entries = readJournal(desk, { from: given.entries[0] });
  assert.deepEqual(entries.map((entry) => [entry.ref, entry.group, entry.detail]), [
    [first, given.entries[0], { receivedBy: 'Kim Minji' }],
    [second, given.entries[0], { receivedBy: 'Kim Minji' }],
  ]);
  assert.equal(run('reweigh', { operator: 'kim', ref: first, weightKg: '2' }).code, 'PARCEL_CLOSED');
  assert.equal(run('handover', { operator: 'kim', refs: [first], receivedBy: 'Kim Minji' }).code, 'PARCEL_CLOSED');
});

test('forward sends parcels on and charges the forwarding fee', () => {
  const { desk, clock, run, takeIn } = openDesk();
  const [medium, small] = [takeIn(), takeIn({ sizeClass: 'S' })];
  throwsCode(() => run('forward', { operator: 'kim', refs: [medium], depot: 'XXX' }), 'ValidationError', 'INVALID_DEPOT');
  const sent = run('forward', { operator: 'kim', refs: [small, medium], depot: 'pus' });
  assert.equal(sent.amount, '9.00');
  assert.deepEqual(sent.amounts, [{ ref: medium, amount: '6.00' }, { ref: small, amount: '3.00' }]);
  assert.equal(sent.voucher, 'V-000001');
  assert.deepEqual(sent.parcels.map((parcel) => [parcel.status, parcel.shelf, parcel.balance]), [['forwarded', null, '6.00'], ['forwarded', null, '3.00']]);
  assert.equal(readJournal(desk).at(-1).detail.depot, 'PUS');

  const late = takeIn();
  clock.now += 8 * DAY;
  assert.deepEqual(run('forward', { operator: 'kim', refs: [late], depot: 'ICN' }).problems, [{ ref: late, code: 'OVERDUE' }]);
});

test('dispose is for supervisors and for parcels whose storage has run out', () => {
  const { desk, clock, run, takeIn } = openDesk();
  const [first, second] = [takeIn(), takeIn({ sizeClass: 'L' })];
  assert.equal(run('dispose', { operator: 'lee', refs: [first], reason: 'abandoned' }).code, 'FORBIDDEN');
  assert.deepEqual(run('dispose', { operator: 'park', refs: [first, second], reason: 'abandoned' }).problems, [
    { ref: first, code: 'NOT_OVERDUE' }, { ref: second, code: 'NOT_OVERDUE' },
  ]);
  clock.now += 7 * DAY;
  assert.equal(run('dispose', { operator: 'park', refs: [first], reason: 'abandoned' }).code, 'NOT_OVERDUE');
  clock.now += DAY;
  const gone = run('dispose', { operator: 'park', refs: [first, second], reason: ' Abandoned ' });
  assert.equal(gone.ok, true);
  assert.equal(gone.amount, '24.00');
  assert.deepEqual(gone.parcels.map((parcel) => [parcel.status, parcel.shelf, parcel.charged]), [['disposed', null, '9.00'], ['disposed', null, '15.00']]);
  assert.equal(viewParcel(desk, first).updatedAt, '2026-03-10T00:30:00.000Z');
  throwsCode(() => run('dispose', { operator: 'park', refs: [first], reason: 'bored' }), 'ValidationError', 'INVALID_REASON');
});
