import test from 'node:test';
import assert from 'node:assert/strict';
import { createLedger, createMemoryStore } from '../src/ledger/index.mjs';

const accounts = [
  { code: '1000', name: 'Cash', type: 'asset' },
  { code: '1100', name: 'Receivables', type: 'asset' },
  { code: '2000', name: 'Payables', type: 'liability' },
  { code: '3000', name: 'Retained earnings', type: 'equity' },
  { code: '4000', name: 'Revenue', type: 'income' },
  { code: '4100', name: 'Freight revenue', type: 'income', parent: '4000' },
  { code: '4200', name: 'Storage revenue', type: 'income', parent: '4000' },
  { code: '6000', name: 'Expenses', type: 'expense' },
  { code: '6100', name: 'Rent', type: 'expense', parent: '6000' },
  { code: '6200', name: 'Fuel', type: 'expense', parent: '6000' },
];

const debit = (account, amount) => ({ account, side: 'debit', amount });
const credit = (account, amount) => ({ account, side: 'credit', amount });
const draft = (date, lines, extra = {}) => ({ date, currency: 'USD', memo: '', lines, ...extra });
const books = () => createLedger({ accounts });

test('an entry is posted and can be read back', async () => {
  const ledger = books();
  const entry = await ledger.post(draft('2026-03-02', [debit('6100', '1200'), credit('1000', '1200.00')], { memo: 'March rent' }));
  assert.equal(entry.id, 'je-000001');
  assert.equal(entry.seq, 1);
  assert.equal(entry.date, '2026-03-02');
  assert.equal(entry.currency, 'USD');
  assert.equal(entry.memo, 'March rent');
  assert.deepEqual(entry.lines, [debit('6100', '1200.00'), credit('1000', '1200.00')]);
  const read = await ledger.getEntry('je-000001');
  assert.equal(read.id, entry.id);
  assert.deepEqual(read.lines, entry.lines);
  const second = await ledger.post(draft('2026-03-01', [debit('1000', '50.00'), credit('4100', '50.00')]));
  assert.equal(second.id, 'je-000002');
  await assert.rejects(ledger.getEntry('je-000009'), { name: 'NotFoundError', code: 'UNKNOWN_ENTRY' });
});

test('drafts that are not acceptable are rejected and leave no trace', async () => {
  const ledger = books();
  const ok = [debit('6100', '10.00'), credit('1000', '10.00')];
  const rejects = (bad, name, code) => assert.rejects(ledger.post(bad), { name, code });
  await rejects(null, 'ValidationError', 'INVALID_ENTRY');
  await rejects(draft('2026-02-30', ok), 'ValidationError', 'INVALID_DATE');
  await rejects(draft('02/03/2026', ok), 'ValidationError', 'INVALID_DATE');
  await rejects(draft('2026-03-02', ok, { currency: 'XXX' }), 'ValidationError', 'UNKNOWN_CURRENCY');
  await rejects(draft('2026-03-02', ok, { memo: 7 }), 'ValidationError', 'INVALID_ENTRY');
  await rejects(draft('2026-03-02', [debit('6100', '10.00')]), 'ValidationError', 'INVALID_LINES');
  await rejects(draft('2026-03-02', [debit('6100', '10.00'), { account: '1000', side: 'left', amount: '10.00' }]), 'ValidationError', 'INVALID_LINE');
  await rejects(draft('2026-03-02', [debit('9999', '10.00'), credit('1000', '10.00')]), 'NotFoundError', 'UNKNOWN_ACCOUNT');
  await rejects(draft('2026-03-02', [debit('6000', '10.00'), credit('1000', '10.00')]), 'ValidationError', 'NOT_POSTABLE');
  await rejects(draft('2026-03-02', [debit('6100', '0.00'), credit('1000', '0.00')]), 'ValidationError', 'INVALID_AMOUNT');
  await rejects(draft('2026-03-02', [debit('6100', '10.005'), credit('1000', '10.005')]), 'ValidationError', 'INVALID_AMOUNT');
  await rejects(draft('2026-03-02', [debit('6100', '-10.00'), credit('1000', '-10.00')]), 'ValidationError', 'INVALID_AMOUNT');
  await rejects(draft('2026-03-02', [debit('6100', '10.00'), credit('1000', '9.99')]), 'ValidationError', 'UNBALANCED');
  assert.deepEqual(await ledger.entries(), []);
  const entry = await ledger.post(draft('2026-03-02', ok));
  assert.equal(entry.id, 'je-000001');
});

test('balances are positive on the normal side and include sub-accounts', async () => {
  const ledger = books();
  await ledger.post(draft('2026-03-02', [debit('1100', '900.00'), credit('4100', '700.00'), credit('4200', '200.00')]));
  await ledger.post(draft('2026-03-05', [debit('1000', '400.00'), credit('1100', '400.00')]));
  await ledger.post(draft('2026-03-09', [debit('6200', '120.50'), credit('2000', '120.50')]));
  await ledger.post(draft('2026-03-10', [debit('4100', '30.00'), credit('1100', '30.00')], { memo: 'credit note' }));
  assert.equal(await ledger.balance('1000', 'USD'), '400.00');
  assert.equal(await ledger.balance('1100', 'USD'), '470.00');
  assert.equal(await ledger.balance('2000', 'USD'), '120.50');
  assert.equal(await ledger.balance('4100', 'USD'), '670.00');
  assert.equal(await ledger.balance('4000', 'USD'), '870.00');
  assert.equal(await ledger.balance('6000', 'USD'), '120.50');
  assert.equal(await ledger.balance('3000', 'USD'), '0.00');
  assert.equal(await ledger.balance('1000', 'EUR'), '0.00');
  await assert.rejects(ledger.balance('9999', 'USD'), { name: 'NotFoundError', code: 'UNKNOWN_ACCOUNT' });
  await assert.rejects(ledger.balance('1000', 'XXX'), { name: 'ValidationError', code: 'UNKNOWN_CURRENCY' });
});

test('a balance on the other side is negative', async () => {
  const ledger = books();
  await ledger.post(draft('2026-03-02', [debit('4200', '75.00'), credit('1000', '75.00')], { memo: 'refund' }));
  assert.equal(await ledger.balance('4200', 'USD'), '-75.00');
  assert.equal(await ledger.balance('1000', 'USD'), '-75.00');
});

test('currencies are kept apart and amounts follow their minor unit', async () => {
  const ledger = books();
  await ledger.post(draft('2026-03-02', [debit('1000', '15000'), credit('4100', '15000')], { currency: 'KRW' }));
  await ledger.post(draft('2026-03-02', [debit('1000', '1.250'), credit('4100', '1.25')], { currency: 'KWD' }));
  await ledger.post(draft('2026-03-03', [debit('1000', '90071992547409.93'), credit('4100', '90071992547409.93')]));
  await ledger.post(draft('2026-03-03', [debit('1000', '0.08'), credit('4100', '0.08')]));
  assert.equal(await ledger.balance('1000', 'KRW'), '15000');
  assert.equal(await ledger.balance('1000', 'KWD'), '1.250');
  assert.equal(await ledger.balance('1000', 'USD'), '90071992547410.01');
  await assert.rejects(ledger.post(draft('2026-03-02', [debit('1000', '15000.5'), credit('4100', '15000.5')], { currency: 'KRW' })), { code: 'INVALID_AMOUNT' });
});

test('entries are listed by date and can be filtered', async () => {
  const ledger = books();
  await ledger.post(draft('2026-03-09', [debit('6200', '20.00'), credit('1000', '20.00')]));
  await ledger.post(draft('2026-03-02', [debit('1000', '50.00'), credit('4100', '50.00')]));
  await ledger.post(draft('2026-03-09', [debit('6100', '30.00'), credit('2000', '30.00')]));
  await ledger.post(draft('2026-04-01', [debit('1000', '60.00'), credit('4200', '60.00')]));
  const ids = async (filter) => (await ledger.entries(filter)).map((entry) => entry.id);
  assert.deepEqual(await ids(), ['je-000002', 'je-000001', 'je-000003', 'je-000004']);
  assert.deepEqual(await ids({ from: '2026-03-09' }), ['je-000001', 'je-000003', 'je-000004']);
  assert.deepEqual(await ids({ from: '2026-03-03', to: '2026-03-09' }), ['je-000001', 'je-000003']);
  assert.deepEqual(await ids({ account: '4000' }), ['je-000002', 'je-000004']);
  assert.deepEqual(await ids({ account: '1000', to: '2026-03-31' }), ['je-000002', 'je-000001']);
  await assert.rejects(ledger.entries({ account: '9999' }), { code: 'UNKNOWN_ACCOUNT' });
  await assert.rejects(ledger.entries({ from: '2026-13-01' }), { code: 'INVALID_DATE' });
});

test('the trial balance lists postable accounts and balances', async () => {
  const ledger = books();
  await ledger.post(draft('2026-03-02', [debit('1100', '900.00'), credit('4100', '700.00'), credit('4200', '200.00')]));
  await ledger.post(draft('2026-03-09', [debit('6200', '120.50'), credit('2000', '120.50')]));
  await ledger.post(draft('2026-03-10', [debit('2000', '120.50'), credit('1000', '120.50')]));
  assert.deepEqual(await ledger.trialBalance('USD'), {
    currency: 'USD',
    rows: [
      { account: '1000', debit: '0.00', credit: '120.50' },
      { account: '1100', debit: '900.00', credit: '0.00' },
      { account: '4100', debit: '0.00', credit: '700.00' },
      { account: '4200', debit: '0.00', credit: '200.00' },
      { account: '6200', debit: '120.50', credit: '0.00' },
    ],
    debit: '1020.50',
    credit: '1020.50',
  });
  assert.deepEqual(await ledger.trialBalance('EUR'), { currency: 'EUR', rows: [], debit: '0.00', credit: '0.00' });
});

test('movements add up what was posted to each account in a period', async () => {
  const ledger = books();
  await ledger.post(draft('2026-03-02', [debit('1100', '900.00'), credit('4100', '700.00'), credit('4200', '200.00')]));
  await ledger.post(draft('2026-03-05', [debit('1000', '400.00'), credit('1100', '400.00')]));
  await ledger.post(draft('2026-04-01', [debit('1000', '60.00'), credit('4200', '60.00')]));
  assert.deepEqual(await ledger.movements('USD', { from: '2026-03-01', to: '2026-03-31' }), [
    { account: '1000', debit: '400.00', credit: '0.00' },
    { account: '1100', debit: '900.00', credit: '400.00' },
    { account: '4100', debit: '0.00', credit: '700.00' },
    { account: '4200', debit: '0.00', credit: '200.00' },
  ]);
  assert.deepEqual(await ledger.movements('USD', { from: '2026-04-01' }), [
    { account: '1000', debit: '60.00', credit: '0.00' },
    { account: '4200', debit: '0.00', credit: '60.00' },
  ]);
  assert.deepEqual(await ledger.movements('KRW'), []);
  await assert.rejects(ledger.movements('USD', { to: '2026-02-30' }), { code: 'INVALID_DATE' });
});

test('an account statement has an opening balance and a running balance', async () => {
  const ledger = books();
  await ledger.post(draft('2026-02-20', [debit('1000', '500.00'), credit('3000', '500.00')], { memo: 'opening' }));
  await ledger.post(draft('2026-03-09', [debit('6200', '20.00'), credit('1000', '20.00')], { memo: 'diesel' }));
  await ledger.post(draft('2026-03-02', [debit('1000', '50.00'), credit('4100', '50.00')], { memo: 'invoice 7' }));
  await ledger.post(draft('2026-04-01', [debit('1000', '60.00'), credit('4200', '60.00')], { memo: 'invoice 9' }));
  assert.deepEqual(await ledger.statement('1000', 'USD', { from: '2026-03-01', to: '2026-03-31' }), {
    account: '1000',
    currency: 'USD',
    from: '2026-03-01',
    to: '2026-03-31',
    opening: '500.00',
    lines: [
      { entryId: 'je-000003', date: '2026-03-02', memo: 'invoice 7', debit: '50.00', credit: '0.00', balance: '550.00' },
      { entryId: 'je-000002', date: '2026-03-09', memo: 'diesel', debit: '0.00', credit: '20.00', balance: '530.00' },
    ],
    closing: '530.00',
  });
  const revenue = await ledger.statement('4000', 'USD');
  assert.equal(revenue.opening, '0.00');
  assert.deepEqual(revenue.lines.map((line) => line.balance), ['50.00', '110.00']);
  assert.equal(revenue.closing, '110.00');
});

test('posts made at the same time get their own sequence numbers', async () => {
  const ledger = books();
  const posted = await Promise.all(Array.from({ length: 8 }, (_, i) => ledger.post(draft('2026-03-02', [debit('1000', `${i + 1}.00`), credit('4100', `${i + 1}.00`)]))));
  assert.deepEqual(posted.map((entry) => entry.seq), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(await ledger.balance('1000', 'USD'), '36.00');
});

test('a ledger over the same store continues the journal', async () => {
  const store = createMemoryStore();
  const first = createLedger({ accounts, store });
  await first.post(draft('2026-03-02', [debit('1000', '50.00'), credit('4100', '50.00')]));
  const second = createLedger({ accounts, store });
  const entry = await second.post(draft('2026-03-03', [debit('1000', '25.00'), credit('4100', '25.00')]));
  assert.equal(entry.id, 'je-000002');
  assert.equal(await second.balance('1000', 'USD'), '75.00');
});

test('the chart of accounts is checked', () => {
  assert.throws(() => createLedger({ accounts: [{ code: '1000', name: 'Cash', type: 'money' }] }), { code: 'INVALID_ACCOUNT' });
  assert.throws(() => createLedger({ accounts: [...accounts, accounts[0]] }), { name: 'ConflictError', code: 'DUPLICATE_ACCOUNT' });
  assert.throws(() => createLedger({ accounts: [{ code: '4100', name: 'Freight', type: 'income', parent: '4000' }] }), { name: 'NotFoundError', code: 'UNKNOWN_ACCOUNT' });
  assert.throws(() => createLedger({ accounts: [accounts[0], { code: '1010', name: 'Odd', type: 'expense', parent: '1000' }] }), { code: 'INVALID_ACCOUNT' });
});
