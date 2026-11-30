import test from 'node:test';
import assert from 'node:assert/strict';
import { createDesk, drawerBalance, execute, readJournal, viewParcel } from '../src/desk/index.mjs';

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

test('charge puts a fee on a parcel and issues a voucher', () => {
  const { desk, run, takeIn } = openDesk();
  const ref = takeIn();
  const result = run('charge', { operator: 'kim', ref: ref.toLowerCase(), amount: '12.5', fee: 'Handling', note: 'second delivery attempt' });
  assert.equal(result.ok, true);
  assert.equal(result.amount, '12.50');
  assert.equal(result.voucher, 'V-000001');
  assert.deepEqual([result.parcels[0].charged, result.parcels[0].balance, result.parcels[0].version], ['12.50', '12.50', 2]);
  const [entry] = readJournal(desk, { from: result.entries[0] });
  assert.deepEqual(entry, {
    seq: 2, group: 2, at: '2026-03-02T00:30:00.000Z', day: '2026-03-02', command: 'charge', operator: 'kim', ref,
    changes: { chargedMinor: { from: 0, to: 1250 } }, version: 2, cash: 0, voucher: 'V-000001',
    detail: { fee: 'handling' }, note: 'second delivery attempt',
  });
  throwsCode(() => run('charge', { operator: 'kim', ref, amount: 12.5, fee: 'handling' }), 'ValidationError', 'INVALID_AMOUNT');
  throwsCode(() => run('charge', { operator: 'kim', ref, amount: '12.50', fee: 'tip' }), 'ValidationError', 'INVALID_FEE');
  throwsCode(() => run('charge', { operator: 'kim', ref, amount: '12.50', fee: 'handling', currency: 'KRW' }), 'ValidationError', 'UNKNOWN_ARGUMENT');
});

test('waive is for seniors and never lets off more than is owed', () => {
  const { desk, run, takeIn } = openDesk();
  const ref = takeIn();
  run('charge', { operator: 'kim', ref, amount: '20.00', fee: 'customs' });
  assert.equal(run('waive', { operator: 'kim', ref, amount: '5.00', reason: 'goodwill' }).code, 'FORBIDDEN');
  assert.deepEqual(run('waive', { operator: 'lee', ref, amount: '20.01', reason: 'goodwill' }).problems, [{ ref, code: 'EXCEEDS_BALANCE' }]);
  const waived = run('waive', { operator: 'lee', ref, amount: '5.00', reason: 'Error' });
  assert.deepEqual([waived.amount, waived.parcels[0].waived, waived.parcels[0].balance], ['5.00', '5.00', '15.00']);
  assert.deepEqual(readJournal(desk).at(-1).detail, { reason: 'error' });
  assert.equal(run('waive', { operator: 'lee', ref, amount: '15.00', reason: 'damage' }).ok, true);
  assert.equal(viewParcel(desk, ref).balance, '0.00');
});

test('pay takes cash into the drawer and cards past it', () => {
  const { desk, run, takeIn } = openDesk();
  const ref = takeIn();
  run('charge', { operator: 'kim', ref, amount: '30.00', fee: 'storage' });
  const cash = run('pay', { operator: 'kim', ref, amount: '10.00', method: 'Cash' });
  assert.deepEqual([cash.amount, cash.parcels[0].paid, cash.parcels[0].balance], ['10.00', '10.00', '20.00']);
  assert.equal(drawerBalance(desk), '10.00');
  const card = run('pay', { operator: 'kim', ref, amount: '20', method: 'card' });
  assert.equal(card.parcels[0].balance, '0.00');
  assert.equal(drawerBalance(desk), '10.00');
  assert.deepEqual(readJournal(desk, { ref }).slice(-2).map((entry) => [entry.cash, entry.detail, entry.voucher]), [
    [1000, { method: 'cash' }, 'V-000002'], [0, { method: 'card' }, 'V-000003'],
  ]);
  assert.deepEqual(run('pay', { operator: 'kim', ref, amount: '0.01', method: 'card' }).problems, [{ ref, code: 'EXCEEDS_BALANCE' }]);
  throwsCode(() => run('pay', { operator: 'kim', ref, amount: '1.00', method: 'cheque' }), 'ValidationError', 'INVALID_METHOD');
});

test('the limit of a role holds for every way money moves', () => {
  const { run, takeIn } = openDesk({ limits: { clerk: 5000, senior: 20000, supervisor: null } });
  const ref = takeIn();
  assert.deepEqual(run('charge', { operator: 'kim', ref, amount: '50.01', fee: 'customs' }).problems, [{ ref: null, code: 'OVER_LIMIT' }]);
  assert.equal(run('charge', { operator: 'kim', ref, amount: '50.00', fee: 'customs' }).ok, true);
  assert.equal(run('charge', { operator: 'lee', ref, amount: '200.00', fee: 'customs' }).ok, true);
  assert.equal(run('pay', { operator: 'kim', ref, amount: '60.00', method: 'card' }).code, 'OVER_LIMIT');
  assert.equal(run('waive', { operator: 'lee', ref, amount: '200.01', reason: 'error' }).code, 'OVER_LIMIT');
  assert.equal(run('waive', { operator: 'park', ref, amount: '250.00', reason: 'error' }).ok, true);
  assert.equal(run('float', { operator: 'lee', amount: '200.01' }).code, 'OVER_LIMIT');
});

test('float and bank move cash without touching a parcel', () => {
  const { desk, run } = openDesk({ drawerMaxMinor: 50000 });
  assert.equal(run('float', { operator: 'kim', amount: '100.00' }).code, 'FORBIDDEN');
  const floated = run('float', { operator: 'lee', amount: '100.00' });
  assert.deepEqual([floated.ok, floated.amount, floated.parcels, floated.voucher], [true, '100.00', [], 'V-000001']);
  assert.equal(run('float', { operator: 'lee', amount: '400.01' }).code, 'DRAWER_FULL');
  assert.equal(run('bank', { operator: 'lee', amount: '100.01', bag: 'BAG-0007' }).code, 'DRAWER_SHORT');
  const banked = run('bank', { operator: 'lee', amount: '60.00', bag: 'bag-0007' });
  assert.equal(banked.amount, '60.00');
  assert.equal(drawerBalance(desk), '40.00');
  assert.deepEqual(readJournal(desk).map((entry) => [entry.command, entry.ref, entry.cash, entry.detail]), [
    ['float', null, 10000, null], ['bank', null, -6000, { bag: 'BAG-0007' }],
  ]);
  throwsCode(() => run('bank', { operator: 'lee', amount: '10.00', bag: '7' }), 'ValidationError', 'INVALID_BAG');
  throwsCode(() => run('float', { operator: 'lee', amount: '10.00', expectedVersion: 1 }), 'ValidationError', 'UNKNOWN_ARGUMENT');
});

test('a full drawer takes no more cash but cards still work', () => {
  const { desk, run, takeIn } = openDesk({ drawerMaxMinor: 3000 });
  const ref = takeIn();
  run('charge', { operator: 'kim', ref, amount: '50.00', fee: 'customs' });
  run('pay', { operator: 'kim', ref, amount: '25.00', method: 'cash' });
  assert.deepEqual(run('pay', { operator: 'kim', ref, amount: '5.01', method: 'cash' }).problems, [{ ref: null, code: 'DRAWER_FULL' }]);
  assert.equal(run('pay', { operator: 'kim', ref, amount: '5.00', method: 'cash' }).ok, true);
  assert.equal(run('pay', { operator: 'kim', ref, amount: '20.00', method: 'card' }).ok, true);
  assert.equal(drawerBalance(desk), '30.00');
});

test('vouchers are numbered without gaps', () => {
  const { run, takeIn } = openDesk({ limits: { clerk: 1000 } });
  const ref = takeIn();
  assert.equal(run('charge', { operator: 'kim', ref, amount: '8.00', fee: 'repack' }).voucher, 'V-000001');
  assert.equal(run('charge', { operator: 'kim', ref, amount: '80.00', fee: 'repack' }).code, 'OVER_LIMIT');
  assert.equal(run('charge', { operator: 'kim', ref, amount: '2.00', fee: 'repack', dryRun: true }).voucher, null);
  assert.equal(run('reweigh', { operator: 'kim', ref, weightKg: '2.000' }).voucher, null);
  assert.equal(run('pay', { operator: 'kim', ref, amount: '8.00', method: 'card' }).voucher, 'V-000002');
});
