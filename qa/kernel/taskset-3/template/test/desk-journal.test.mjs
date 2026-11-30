import test from 'node:test';
import assert from 'node:assert/strict';
import { createDesk, dailyReport, drawerBalance, execute, listCommands, noticesSince, readJournal, shiftSheet, viewParcel } from '../src/desk/index.mjs';

const MORNING = Date.UTC(2026, 2, 2, 0, 30); // 09:30 at the desk on 2 March 2026
const HOUR = 3600000;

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

test('the commands the desk knows', () => {
  const commands = listCommands();
  assert.deepEqual(commands.map((command) => command.name), [
    'annotate', 'bank', 'charge', 'dispose', 'extend', 'float', 'forward', 'handover', 'hold', 'pay',
    'receive', 'relabel', 'release', 'relocate', 'reweigh', 'undo', 'waive',
  ]);
  assert.deepEqual(commands.find((command) => command.name === 'pay'), { name: 'pay', role: 'clerk', section: 'accounts' });
  assert.deepEqual(commands.find((command) => command.name === 'dispose'), { name: 'dispose', role: 'supervisor', section: 'stock' });
});

test('a named request that arrives twice is done once', () => {
  const { desk, run, takeIn } = openDesk();
  const ref = takeIn();
  run('charge', { operator: 'kim', ref, amount: '30.00', fee: 'customs' });
  const args = { operator: 'kim', ref, amount: '10.00', method: 'cash', requestId: 'till-1-0000042' };
  const first = run('pay', args);
  const second = run('pay', { ...args, ref: ref.toLowerCase(), amount: '10' });
  assert.equal(first.replayed, false);
  assert.deepEqual(second, { ...first, replayed: true });
  assert.equal(viewParcel(desk, ref).paid, '10.00');
  assert.equal(drawerBalance(desk), '10.00');
  assert.equal(readJournal(desk).length, 3);
  throwsCode(() => run('pay', { ...args, amount: '11.00' }), 'ConflictError', 'REQUEST_ID_REUSED');
  throwsCode(() => run('waive', { operator: 'lee', ref, amount: '10.00', reason: 'error', requestId: 'till-1-0000042' }), 'ConflictError', 'REQUEST_ID_REUSED');
});

test('a request that was declined can be sent again under the same name', () => {
  const { run, takeIn } = openDesk();
  const ref = takeIn();
  const args = { operator: 'kim', ref, amount: '10.00', method: 'card', requestId: 'till-1-0000043' };
  assert.equal(run('pay', args).code, 'EXCEEDS_BALANCE');
  run('charge', { operator: 'kim', ref, amount: '10.00', fee: 'customs' });
  const paid = run('pay', args);
  assert.deepEqual([paid.ok, paid.replayed], [true, false]);
});

test('undo takes a command back', () => {
  const { desk, run, takeIn } = openDesk();
  const [first, second] = [takeIn(), takeIn()];
  const before = [viewParcel(desk, first), viewParcel(desk, second)];
  const moved = run('relocate', { operator: 'kim', refs: [first, second], shelf: 'B-01' });
  assert.equal(run('undo', { operator: 'kim', seq: moved.entries[1] }).code, 'FORBIDDEN');
  const undone = run('undo', { operator: 'lee', seq: moved.entries[1], note: 'wrong trolley' });
  assert.equal(undone.ok, true);
  assert.deepEqual(undone.parcels.map((parcel) => [parcel.ref, parcel.shelf, parcel.version]), [[first, 'A-01', 3], [second, 'A-01', 3]]);
  assert.deepEqual(viewParcel(desk, first), { ...before[0], version: 3, updatedBy: 'lee' });
  assert.deepEqual(readJournal(desk, { from: undone.entries[0] }).map((entry) => [entry.command, entry.ref, entry.detail, entry.changes]), [
    ['undo', first, { undoes: moved.entries[0] }, { shelf: { from: 'B-01', to: 'A-01' } }],
    ['undo', second, { undoes: moved.entries[0] }, { shelf: { from: 'B-01', to: 'A-01' } }],
  ]);
  assert.equal(run('undo', { operator: 'lee', seq: moved.entries[0] }).code, 'ALREADY_UNDONE');
  assert.equal(run('undo', { operator: 'lee', seq: undone.entries[0] }).code, 'NOT_UNDOABLE');
  assert.equal(run('undo', { operator: 'lee', seq: 1 }).code, 'NOT_UNDOABLE');
  throwsCode(() => run('undo', { operator: 'lee', seq: 99 }), 'NotFoundError', 'UNKNOWN_ENTRY');
});

test('undo moves the cash back and refuses when the parcel has moved on', () => {
  const { desk, run, takeIn } = openDesk();
  const ref = takeIn();
  run('charge', { operator: 'kim', ref, amount: '30.00', fee: 'customs' });
  const paid = run('pay', { operator: 'kim', ref, amount: '30.00', method: 'cash' });
  run('bank', { operator: 'lee', amount: '20.00', bag: 'BAG-0001' });
  assert.equal(run('undo', { operator: 'lee', seq: paid.entries[0] }).code, 'DRAWER_SHORT');
  run('float', { operator: 'lee', amount: '20.00' });
  const undone = run('undo', { operator: 'lee', seq: paid.entries[0] });
  assert.equal(undone.parcels[0].paid, '0.00');
  assert.equal(undone.voucher, 'V-000005');
  assert.equal(drawerBalance(desk), '0.00');

  const charged = run('charge', { operator: 'kim', ref, amount: '1.00', fee: 'repack' });
  run('reweigh', { operator: 'kim', ref, weightKg: '3.000' });
  assert.deepEqual(run('undo', { operator: 'lee', seq: charged.entries[0] }).problems, [{ ref, code: 'CHANGED_SINCE' }]);
});

test('the day report and the shift sheet follow the desk day', () => {
  const { desk, clock, run, takeIn } = openDesk();
  clock.now = Date.UTC(2026, 2, 2, 14, 0); // 23:00 at the desk
  const ref = takeIn();
  run('charge', { operator: 'kim', ref, amount: '30.00', fee: 'customs' });
  run('pay', { operator: 'kim', ref, amount: '12.00', method: 'cash' });
  clock.now += 2 * HOUR; // 01:00 the next day at the desk, still 2 March in UTC
  const waived = run('waive', { operator: 'lee', ref, amount: '3.00', reason: 'goodwill' });
  const banked = run('bank', { operator: 'lee', amount: '10.00', bag: 'BAG-0002' });
  run('extend', { operator: 'kim', refs: [ref], until: '2026-03-12' });

  assert.deepEqual(dailyReport(desk, '2026-03-02'), {
    day: '2026-03-02',
    commands: { receive: 1, charge: 1, pay: 1 },
    sections: { stock: 1, storage: 0, accounts: 2, till: 0, corrections: 0 },
    charged: '30.00', waived: '0.00', paid: '12.00', cash: '12.00', vouchers: 2,
  });
  assert.deepEqual(dailyReport(desk, '2026-03-03'), {
    day: '2026-03-03',
    commands: { waive: 1, bank: 1, extend: 1 },
    sections: { stock: 0, storage: 1, accounts: 1, till: 1, corrections: 0 },
    charged: '3.60', waived: '3.00', paid: '0.00', cash: '-10.00', vouchers: 3,
  });
  assert.deepEqual(shiftSheet(desk, '2026-03-02'), { day: '2026-03-02', cashIn: '12.00', cashOut: '0.00', countersign: [] });
  assert.deepEqual(shiftSheet(desk, '2026-03-03'), {
    day: '2026-03-03', cashIn: '0.00', cashOut: '10.00',
    countersign: [
      { seq: waived.entries[0], command: 'waive', operator: 'lee', voucher: waived.voucher },
      { seq: banked.entries[0], command: 'bank', operator: 'lee', voucher: banked.voucher },
    ],
  });
});

test('recipients hear about their parcels but not about the housekeeping of the desk', () => {
  const { desk, run, takeIn } = openDesk();
  const [first, second] = [takeIn(), takeIn()];
  run('relocate', { operator: 'kim', refs: [first, second], shelf: 'A-02' });
  run('annotate', { operator: 'kim', ref: first, add: ['fragile'] });
  const extended = run('extend', { operator: 'kim', refs: [second, first], until: '2026-03-12' });
  const moved = run('reweigh', { operator: 'kim', ref: second, weightKg: '2.000' });
  const held = run('hold', { operator: 'kim', ref: first, reason: 'customs', until: '2026-03-04' });
  run('float', { operator: 'lee', amount: '10.00' });
  const lifted = run('undo', { operator: 'lee', seq: held.entries[0] });
  run('undo', { operator: 'lee', seq: moved.entries[0] });
  assert.deepEqual(noticesSince(desk).map((notice) => [notice.seq, notice.ref, notice.command]), [
    [1, first, 'receive'], [2, second, 'receive'],
    [extended.entries[0], first, 'extend'], [extended.entries[1], second, 'extend'],
    [held.entries[0], first, 'hold'], [lifted.entries[0], first, 'undo'],
  ]);
  assert.deepEqual(noticesSince(desk, held.entries[0]), [{ seq: lifted.entries[0], ref: first, command: 'undo', day: '2026-03-02' }]);
});

test('results and journal copies cannot be used to change the desk', () => {
  const { desk, run, takeIn } = openDesk();
  const ref = takeIn();
  const result = run('annotate', { operator: 'kim', ref, add: ['fragile'] });
  assert.throws(() => { result.parcels[0].tags.push('vip'); }, TypeError);
  const copy = readJournal(desk);
  copy[0].operator = 'nobody';
  assert.equal(readJournal(desk)[0].operator, 'kim');
  assert.deepEqual(viewParcel(desk, ref).tags, ['fragile']);
});
