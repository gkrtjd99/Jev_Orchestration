import test from 'node:test';
import assert from 'node:assert/strict';
import * as billing from '../src/billing/index.mjs';
import { ValidationError } from '../src/util/errors.mjs';

test('a total is paid in instalments', () => {
  assert.deepEqual(billing.installmentPlan('100.00', 3, 'USD'), { deposit: '0.00', installments: ['33.34', '33.33', '33.33'] });
  assert.deepEqual(billing.installmentPlan('100.00', 3, 'USD', { remainder: 'last' }), {
    deposit: '0.00',
    installments: ['33.33', '33.33', '33.34'],
  });
  assert.deepEqual(billing.installmentPlan('1000.00', 4, 'USD', { depositPercent: '20' }), {
    deposit: '200.00',
    installments: ['200.00', '200.00', '200.00', '200.00'],
  });
  assert.throws(() => billing.installmentPlan('100.00', 3, 'USD', { remainder: 'spread' }), (error) => error instanceof ValidationError && error.code === 'BAD_OPTION');
});

test('a payment is applied to the oldest invoices first', () => {
  assert.deepEqual(billing.applyPayment([{ id: 'INV-3', dueDate: '2026-03-15', balance: '40.00' }, { id: 'INV-1', dueDate: '2026-01-15', balance: '25.00' }, { id: 'INV-2', dueDate: '2026-02-15', balance: '60.00' }], '100.00', 'USD'), {
    applied: [
      { id: 'INV-1', amount: '25.00', balance: '0.00', settled: true },
      { id: 'INV-2', amount: '60.00', balance: '0.00', settled: true },
      { id: 'INV-3', amount: '15.00', balance: '25.00', settled: false },
    ],
    unapplied: '0.00',
  });
  assert.deepEqual(billing.applyPayment([{ id: 'INV-1', dueDate: '2026-01-15', balance: '25.00' }], '30.00', 'USD'), {
    applied: [{ id: 'INV-1', amount: '25.00', balance: '0.00', settled: true }],
    unapplied: '5.00',
  });
  assert.deepEqual(billing.splitRefund({ net: '100.00', tax: '20.00' }, '60.00', 'USD'), { net: '50.00', tax: '10.00' });
  assert.throws(() => billing.splitRefund({ net: '100.00', tax: '20.00' }, '120.01', 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_AMOUNT');
});

test('vouchers are used before they expire', () => {
  assert.deepEqual(billing.redeemVouchers([{ id: 'V-2', balance: '50.00', expires: '2026-12-31' }, { id: 'V-1', balance: '20.00', expires: '2026-06-30' }, { id: 'V-0', balance: '99.00', expires: '2026-01-31' }], '60.00', '2026-03-01', 'USD'), {
    used: [
      { id: 'V-1', amount: '20.00', remaining: '0.00' },
      { id: 'V-2', amount: '40.00', remaining: '10.00' },
    ],
    due: '0.00',
  });
});

test('agents earn commission and partners a share', () => {
  assert.deepEqual(billing.commission('25000.00', [{ from: '0', percent: '2' }, { from: '10000', percent: '3.5' }, { from: '20000', percent: '5' }], 'USD'), {
    parts: [
      { from: '0.00', amount: '200.00' },
      { from: '10000.00', amount: '350.00' },
      { from: '20000.00', amount: '250.00' },
    ],
    commission: '800.00',
  });
  assert.deepEqual(billing.commission('5000.00', [{ from: '0', percent: '2' }, { from: '10000', percent: '3.5' }], 'USD'), {
    parts: [{ from: '0.00', amount: '100.00' }, { from: '10000.00', amount: '0.00' }],
    commission: '100.00',
  });
  assert.deepEqual(billing.revenueShare('1000.00', [{ id: 'carrier', percent: '62.5' }, { id: 'broker', percent: '12.5' }], 'USD'), {
    shares: [{ id: 'carrier', amount: '625.00' }, { id: 'broker', amount: '125.00' }],
    retained: '250.00',
  });
  assert.deepEqual(billing.volumeRebate(['400.00', '150.00'], [{ threshold: '500.00', percent: '2' }, { threshold: '1000.00', percent: '3.5' }], 'USD'), {
    purchased: '550.00',
    percent: '2',
    rebate: '11.00',
  });
  assert.deepEqual(billing.volumeRebate(['400.00'], [{ threshold: '500.00', percent: '2' }], 'USD'), {
    purchased: '400.00',
    percent: '0',
    rebate: '0.00',
  });
  assert.throws(() => billing.revenueShare('1000.00', [{ id: 'a', percent: '70' }, { id: 'b', percent: '40' }], 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_WEIGHTS');
});

test('obligations between partners are netted and paid out', () => {
  assert.deepEqual(billing.netObligations([{ from: 'north', to: 'south', amount: '500.00' }, { from: 'south', to: 'east', amount: '300.00' }, { from: 'east', to: 'north', amount: '100.00' }], 'USD'), {
    positions: [
      { party: 'east', net: '200.00' },
      { party: 'north', net: '-400.00' },
      { party: 'south', net: '200.00' },
    ],
    transfers: [{ from: 'north', to: 'east', amount: '200.00' }, { from: 'north', to: 'south', amount: '200.00' }],
  });
  assert.deepEqual(billing.splitPayout('25000.00', '10000.00', 'USD'), ['10000.00', '10000.00', '5000.00']);
  assert.deepEqual(billing.splitPayout('20000.00', '10000.00', 'USD'), ['10000.00', '10000.00']);
  assert.deepEqual(billing.splitPayout('0.00', '10000.00', 'USD'), []);
});

test('the ledger balances', () => {
  assert.deepEqual(billing.trialBalance([{ account: 'receivables', debit: '120.00' }, { account: 'sales', credit: '100.00' }, { account: 'tax', credit: '20.00' }, { account: 'bank', debit: '120.00' }, { account: 'receivables', credit: '120.00' }], 'USD'), {
    accounts: [
      { account: 'bank', debit: '120.00', credit: '0.00', balance: '120.00' },
      { account: 'receivables', debit: '120.00', credit: '120.00', balance: '0.00' },
      { account: 'sales', debit: '0.00', credit: '100.00', balance: '-100.00' },
      { account: 'tax', debit: '0.00', credit: '20.00', balance: '-20.00' },
    ],
    debit: '240.00',
    credit: '240.00',
    balanced: true,
  });
  assert.deepEqual(billing.trialBalance([{ account: 'receivables', debit: '120.00' }, { account: 'sales', credit: '100.00' }], 'USD'), {
    accounts: [
      { account: 'receivables', debit: '120.00', credit: '0.00', balance: '120.00' },
      { account: 'sales', debit: '0.00', credit: '100.00', balance: '-100.00' },
    ],
    debit: '120.00',
    credit: '100.00',
    balanced: false,
  });
  assert.deepEqual(billing.runningBalance('100.00', [{ id: 'm1', amount: '49.90' }, { id: 'm2', amount: '-120.00' }, { id: 'm3', amount: '15.00' }], 'USD'), {
    rows: [{ id: 'm1', balance: '149.90' }, { id: 'm2', balance: '29.90' }, { id: 'm3', balance: '44.90' }],
    closing: '44.90',
  });
  assert.throws(() => billing.trialBalance([{ account: 'bank' }], 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_ENTRY');
});

test('a statement shows a period of an account', () => {
  assert.deepEqual(billing.buildStatement([{ id: 'T-4', date: '2026-03-20', amount: '-150.00' }, { id: 'T-1', date: '2026-02-10', amount: '150.00' }, { id: 'T-3', date: '2026-03-05', amount: '80.00' }, { id: 'T-2', date: '2026-03-05', amount: '45.50' }, { id: 'T-5', date: '2026-04-02', amount: '12.00' }], { from: '2026-03-01', to: '2026-03-31' }, 'USD'), {
    opening: '150.00',
    lines: [
      { id: 'T-2', date: '2026-03-05', amount: '45.50', balance: '195.50' },
      { id: 'T-3', date: '2026-03-05', amount: '80.00', balance: '275.50' },
      { id: 'T-4', date: '2026-03-20', amount: '-150.00', balance: '125.50' },
    ],
    charges: '125.50',
    payments: '150.00',
    closing: '125.50',
  });
});

test('received money is reconciled with what was expected', () => {
  assert.deepEqual(billing.reconcile([{ id: 'INV-1', amount: '100.00' }, { id: 'INV-2', amount: '250.00' }, { id: 'INV-3', amount: '80.00' }, { id: 'INV-4', amount: '60.00' }], [{ id: 'INV-1', amount: '100.00' }, { id: 'INV-2', amount: '249.60' }, { id: 'INV-3', amount: '50.00' }, { id: 'INV-3', amount: '40.00' }, { id: 'INV-9', amount: '15.00' }], '0.50', 'USD'), [
    { id: 'INV-1', expected: '100.00', received: '100.00', difference: '0.00', status: 'matched' },
    { id: 'INV-2', expected: '250.00', received: '249.60', difference: '-0.40', status: 'tolerated' },
    { id: 'INV-3', expected: '80.00', received: '90.00', difference: '10.00', status: 'over' },
    { id: 'INV-4', expected: '60.00', received: '0.00', difference: '-60.00', status: 'short' },
    { id: 'INV-9', expected: '0.00', received: '15.00', difference: '15.00', status: 'unexpected' },
  ]);
  assert.deepEqual(billing.writeOffSmallBalances([{ id: 'INV-2', balance: '0.40' }, { id: 'INV-1', balance: '-0.15' }, { id: 'INV-3', balance: '12.00' }, { id: 'INV-4', balance: '0.00' }], '0.50', 'USD'), {
    writeOffs: [{ id: 'INV-1', amount: '0.15' }, { id: 'INV-2', amount: '-0.40' }],
    total: '-0.25',
    kept: ['INV-3'],
  });
});

test('open receivables are aged and dunned', () => {
  assert.deepEqual(billing.agingReport([{ dueDate: '2026-07-10', balance: '500.00' }, { dueDate: '2026-06-10', balance: '250.00' }, { dueDate: '2026-04-20', balance: '150.00' }, { dueDate: '2026-01-05', balance: '100.00' }, { dueDate: '2026-06-01', balance: '-40.00' }], '2026-06-30', 'USD'), {
    buckets: [
      { bucket: 'current', amount: '500.00', share: '50.0' },
      { bucket: '1-30', amount: '250.00', share: '25.0' },
      { bucket: '31-60', amount: '0.00', share: '0.0' },
      { bucket: '61-90', amount: '150.00', share: '15.0' },
      { bucket: 'over-90', amount: '100.00', share: '10.0' },
    ],
    total: '1000.00',
  });
  assert.deepEqual(billing.agingReport([], '2026-06-30', 'JPY'), {
    buckets: [
      { bucket: 'current', amount: '0', share: '0.0' },
      { bucket: '1-30', amount: '0', share: '0.0' },
      { bucket: '31-60', amount: '0', share: '0.0' },
      { bucket: '61-90', amount: '0', share: '0.0' },
      { bucket: 'over-90', amount: '0', share: '0.0' },
    ],
    total: '0',
  });
  assert.deepEqual(billing.dunningStep({ dueDate: '2026-06-01', balance: '400.00' }, '2026-06-30', { minimumBalance: '20.00', steps: [{ afterDays: 7, feePercent: '0' }, { afterDays: 21, feePercent: '1.5', minimumFee: '5.00' }] }, 'USD'), {
    level: 2,
    daysOverdue: 29,
    fee: '6.00',
  });
  assert.deepEqual(billing.dunningStep({ dueDate: '2026-06-01', balance: '15.00' }, '2026-06-30', { minimumBalance: '20.00', steps: [{ afterDays: 7, feePercent: '0' }] }, 'USD'), {
    level: 0,
    daysOverdue: 29,
    fee: '0.00',
  });
  assert.deepEqual(billing.dunningStep({ dueDate: '2026-07-15', balance: '400.00' }, '2026-06-30', { steps: [{ afterDays: 7, feePercent: '2' }] }, 'USD'), {
    level: 0,
    daysOverdue: 0,
    fee: '0.00',
  });
});

test('credit limits and budgets', () => {
  assert.deepEqual(billing.creditExposure({ limit: '5000.00', balance: '3200.00', pending: ['450.00', '99.50'] }, 'USD'), {
    exposure: '3749.50',
    available: '1250.50',
    exceeded: false,
    utilization: '75.0',
  });
  assert.deepEqual(billing.creditExposure({ limit: '5000.00', balance: '4800.00', pending: ['450.00'] }, 'USD'), {
    exposure: '5250.00',
    available: '0.00',
    exceeded: true,
    utilization: '105.0',
  });
  assert.deepEqual(billing.creditExposure({ limit: '0', balance: '0' }, 'JPY'), {
    exposure: '0',
    available: '0',
    exceeded: false,
    utilization: null,
  });
  assert.deepEqual(billing.budgetStatus(['1200.00', '300.00'], '2000.00', 'USD'), {
    spent: '1500.00',
    remaining: '500.00',
    usedPercent: '75.0',
    status: 'ok',
  });
  assert.deepEqual(billing.budgetStatus(['1200.00', '500.00'], '2000.00', 'USD'), {
    spent: '1700.00',
    remaining: '300.00',
    usedPercent: '85.0',
    status: 'warning',
  });
  assert.deepEqual(billing.budgetStatus(['1200.00', '900.00'], '2000.00', 'USD'), {
    spent: '2100.00',
    remaining: '-100.00',
    usedPercent: '105.0',
    status: 'exceeded',
  });
  assert.deepEqual(billing.budgetStatus(['500.00'], '2000.00', 'USD', { warnAtPercent: '25' }), {
    spent: '500.00',
    remaining: '1500.00',
    usedPercent: '25.0',
    status: 'warning',
  });
});

test('figures of the finance report', () => {
  assert.equal(billing.averageAmount(['10.00', '20.00', '40.00'], 'USD'), '23.33');
  assert.equal(billing.medianAmount(['100.00', '9.99', '20.00'], 'USD'), '20.00');
  assert.equal(billing.medianAmount(['100.00', '9.99', '20.00', '5.00'], 'USD'), '15.00');
  assert.equal(billing.percentChange('80.00', '100.00', 'USD'), '25.00');
  assert.equal(billing.percentChange('120.00', '90.00', 'USD'), '-25.00');
  assert.equal(billing.percentChange('0.00', '90.00', 'USD'), null);
  assert.deepEqual(billing.margin('70.00', '100.00', 'USD'), { profit: '30.00', marginPercent: '30.00', markupPercent: '42.86' });
  assert.deepEqual(billing.margin('120.00', '100.00', 'USD'), { profit: '-20.00', marginPercent: '-20.00', markupPercent: '-16.67' });
  assert.equal(billing.priceForMargin('70.00', '30', 'USD'), '100.00');
  assert.equal(billing.priceForMargin('10.00', '33', 'USD'), '14.93');
  assert.deepEqual(billing.totalsByCustomer([{ customer: 'Meridian', currency: 'USD', total: '120.00' }, { customer: 'Atlas', currency: 'JPY', total: '15000' }, { customer: 'Meridian', currency: 'USD', total: '80.50' }, { customer: 'Meridian', currency: 'EUR', total: '10.00' }]), [
    { customer: 'Atlas', currency: 'JPY', invoices: 1, total: '15000', largest: '15000' },
    { customer: 'Meridian', currency: 'EUR', invoices: 1, total: '10.00', largest: '10.00' },
    { customer: 'Meridian', currency: 'USD', invoices: 2, total: '200.50', largest: '120.00' },
  ]);
  assert.throws(() => billing.averageAmount([], 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_LIST');
});

test('import charges of a shipment', () => {
  assert.deepEqual(billing.landedCost({ goods: '1234.56', freight: '210.40', insurance: '12.35' }, { dutyRate: '4.7', vatRate: '19' }, 'EUR'), {
    customsValue: '1457.31',
    dutiable: '1457.00',
    duty: '68.48',
    vatBase: '1525.79',
    vat: '289.90',
    total: '1815.69',
  });
  assert.deepEqual(billing.landedCost({ goods: '100.00', freight: '20.00' }, { dutyRate: '4.7', vatRate: '19', deMinimis: '150.00' }, 'EUR'), {
    customsValue: '120.00',
    dutiable: '120.00',
    duty: '0.00',
    vatBase: '120.00',
    vat: '22.80',
    total: '142.80',
  });
});

test('items are ordered by amount', () => {
  assert.deepEqual(billing.sortByAmount([{ id: 'c', amount: '9.99' }, { id: 'a', amount: '100.00' }, { id: 'b', amount: '9.99' }, { id: 'd', amount: '-5.00' }], 'USD'), [
    { id: 'd', amount: '-5.00' },
    { id: 'b', amount: '9.99' },
    { id: 'c', amount: '9.99' },
    { id: 'a', amount: '100.00' },
  ]);
  assert.deepEqual(billing.sortByAmount([{ id: 'c', amount: '9.99' }, { id: 'a', amount: '100.00' }, { id: 'b', amount: '9.99' }, { id: 'd', amount: '-5.00' }], 'USD', 'desc'), [
    { id: 'a', amount: '100.00' },
    { id: 'b', amount: '9.99' },
    { id: 'c', amount: '9.99' },
    { id: 'd', amount: '-5.00' },
  ]);
  assert.deepEqual(billing.largest([{ id: 'c', amount: '9.99' }, { id: 'a', amount: '100.00' }, { id: 'b', amount: '20.00' }], 2, 'USD'), [
    { id: 'a', amount: '100.00' },
    { id: 'b', amount: '20.00' },
  ]);
});

test('amounts are printed and read back', () => {
  assert.equal(billing.formatAmount('1234567.5', 'USD'), '1234567.50');
  assert.equal(billing.formatAmount('1234567.5', 'USD', { style: 'grouped' }), '1,234,567.50');
  assert.equal(billing.formatAmount('-1234567.5', 'USD', { style: 'accounting', code: true }), '(1,234,567.50) USD');
  assert.equal(billing.formatAmount('-1500', 'JPY', { style: 'grouped' }), '-1,500');
  assert.equal(billing.formatAmount('0', 'KWD', { style: 'accounting' }), '0.000');
  assert.equal(billing.parseUserAmount('1,234,567.5', 'USD'), '1234567.50');
  assert.equal(billing.parseUserAmount(' (12.50) ', 'USD'), '-12.50');
  assert.equal(billing.parseUserAmount('USD 99', 'USD'), '99.00');
  assert.equal(billing.parseUserAmount('+7.125 KWD', 'KWD'), '7.125');
  assert.throws(() => billing.parseUserAmount('1,23', 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_AMOUNT');
  assert.throws(() => billing.parseUserAmount('12.345', 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_AMOUNT');
  assert.throws(() => billing.parseUserAmount('EUR 5', 'USD'), (error) => error instanceof ValidationError && error.code === 'CURRENCY_MISMATCH');
  assert.throws(() => billing.formatAmount('1.00', 'USD', { style: 'words' }), (error) => error instanceof ValidationError && error.code === 'BAD_OPTION');
});

test('amounts go over the wire in minor units', () => {
  assert.equal(billing.toMinorUnits('12.50', 'USD'), '1250');
  assert.equal(billing.toMinorUnits('-3', 'JPY'), '-3');
  assert.equal(billing.toMinorUnits('0.005', 'KWD'), '5');
  assert.equal(billing.fromMinorUnits('1250', 'USD'), '12.50');
  assert.equal(billing.fromMinorUnits('-5', 'KWD'), '-0.005');
  assert.deepEqual(billing.encodeAmount('12.5', 'USD'), { currency: 'USD', value: '12.50', minor: '1250', exponent: 2 });
  assert.equal(billing.decodeAmount({ currency: 'USD', value: '12.50', minor: '1250', exponent: 2 }), '12.50');
  assert.throws(() => billing.decodeAmount({ currency: 'USD', value: '12.50', minor: '1205', exponent: 2 }), (error) => error instanceof ValidationError && error.code === 'INCONSISTENT');
  assert.throws(() => billing.fromMinorUnits('12.5', 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_AMOUNT');
});
