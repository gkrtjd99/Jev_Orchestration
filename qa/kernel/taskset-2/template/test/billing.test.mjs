import test from 'node:test';
import assert from 'node:assert/strict';
import * as billing from '../src/billing/index.mjs';
import { NotFoundError, ValidationError } from '../src/util/errors.mjs';

const taxTable = { VAT: { rate: '20' }, REDUCED: { rate: '7' }, GST: { rate: '5' }, QST: { rate: '9.975', compound: true }, EXEMPT: { rate: '0' } };
const rates = { base: 'USD', rates: { EUR: '0.92', GBP: '0.79', JPY: '151.50', KWD: '0.307', CHF: '0.88' } };
const ratesLater = { base: 'USD', rates: { EUR: '0.90', GBP: '0.80', JPY: '149.25', KWD: '0.306', CHF: '0.87' } };
// Pallet storage: the first 100 pallet-days are free, then three price steps.
const storagePlan = {
  model: 'graduated',
  included: '100',
  tiers: [{ upTo: '1000', unitPrice: '0.0350' }, { upTo: '5000', unitPrice: '0.0275', flatFee: '5.00' }, { upTo: null, unitPrice: '0.0200' }],
};

test('currencies know their decimals and their cash increment', () => {
  assert.equal(billing.currencyDigits('USD'), 2);
  assert.equal(billing.currencyDigits('JPY'), 0);
  assert.equal(billing.currencyDigits('KWD'), 3);
  assert.equal(billing.cashIncrement('CHF'), '0.05');
  assert.equal(billing.cashIncrement('USD'), '0.01');
  assert.equal(billing.cashIncrement('JPY'), '1');
  assert.equal(billing.cashIncrement('KWD'), '0.001');
  assert.deepEqual(billing.knownCurrencies(), ['BHD', 'CAD', 'CHF', 'DKK', 'EUR', 'GBP', 'JPY', 'KRW', 'KWD', 'SEK', 'USD']);
  assert.throws(() => billing.currencyDigits('XXX'), (error) => error instanceof ValidationError && error.code === 'UNKNOWN_CURRENCY');
});

test('amounts are written with the decimals of their currency', () => {
  assert.equal(billing.normalizeAmount('12.5', 'USD'), '12.50');
  assert.equal(billing.normalizeAmount('12', 'KWD'), '12.000');
  assert.equal(billing.normalizeAmount('1250', 'KRW'), '1250');
  assert.equal(billing.normalizeAmount('-0', 'JPY'), '0');
  assert.throws(() => billing.normalizeAmount('12.345', 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_AMOUNT');
  assert.throws(() => billing.normalizeAmount('1e3', 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_AMOUNT');
  assert.throws(() => billing.normalizeAmount('12.5', 'JPY'), (error) => error instanceof ValidationError && error.code === 'BAD_AMOUNT');
  assert.throws(() => billing.normalizeAmount('12.50', 'usd'), (error) => error instanceof ValidationError && error.code === 'UNKNOWN_CURRENCY');
});

test('amounts are added, subtracted and compared', () => {
  assert.equal(billing.addAmounts('0.10', '0.20', 'USD'), '0.30');
  assert.equal(billing.subtractAmounts('5.00', '7.25', 'USD'), '-2.25');
  assert.equal(billing.sumAmounts(['19.99', '5.01', '0.50'], 'USD'), '25.50');
  assert.equal(billing.sumAmounts([], 'JPY'), '0');
  assert.equal(billing.negateAmount('3.500', 'KWD'), '-3.500');
  assert.equal(billing.absAmount('-3.50', 'USD'), '3.50');
  assert.equal(billing.minAmount(['5.00', '-1.25', '3.10'], 'USD'), '-1.25');
  assert.equal(billing.maxAmount(['5', '12', '7'], 'JPY'), '12');
  assert.equal(billing.compareAmounts('10.00', '9.99', 'USD'), 1);
  assert.equal(billing.compareAmounts('9.99', '10.00', 'USD'), -1);
  assert.equal(billing.compareAmounts('5', '5', 'JPY'), 0);
});

test('products and quotients are rounded in the requested mode', () => {
  assert.equal(billing.roundAmount('2.675', 'USD'), '2.68');
  assert.equal(billing.roundAmount('2.665', 'USD', 'half-even'), '2.66');
  assert.equal(billing.roundAmount('2.1', 'JPY', 'up'), '3');
  assert.equal(billing.roundAmount('2.9', 'JPY', 'down'), '2');
  assert.equal(billing.multiplyAmount('19.99', '3', 'USD'), '59.97');
  assert.equal(billing.multiplyAmount('10.00', '0.3333', 'USD', 'down'), '3.33');
  assert.equal(billing.divideAmount('100.00', '3', 'USD'), '33.33');
  assert.equal(billing.divideAmount('100.00', '3', 'USD', 'ceiling'), '33.34');
  assert.equal(billing.divideAmount('1000', '7', 'KRW', 'half-even'), '143');
  assert.throws(() => billing.roundAmount('2.5', 'USD', 'bankers'), (error) => error instanceof ValidationError && error.code === 'BAD_MODE');
  assert.throws(() => billing.divideAmount('1.00', '0', 'USD'), (error) => error instanceof ValidationError && error.code === 'DIVISION_BY_ZERO');
  assert.throws(() => billing.multiplyAmount('1.00', 'x', 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_NUMBER');
});

test('cash amounts are rounded to what can be paid', () => {
  assert.deepEqual(billing.roundToCash('12.37', 'CHF'), { rounded: '12.35', adjustment: '-0.02' });
  assert.deepEqual(billing.roundToCash('12.38', 'CHF'), { rounded: '12.40', adjustment: '0.02' });
  assert.deepEqual(billing.roundToCash('12.37', 'USD'), { rounded: '12.37', adjustment: '0.00' });
  assert.deepEqual(billing.roundToCash('1234', 'KRW'), { rounded: '1230', adjustment: '-4' });
  assert.deepEqual(billing.roundToCash('19.60', 'SEK'), { rounded: '20.00', adjustment: '0.40' });
});

test('an allocation always adds up to the amount', () => {
  assert.deepEqual(billing.allocate('100.00', ['1', '1', '1'], 'USD'), ['33.34', '33.33', '33.33']);
  assert.deepEqual(billing.allocate('10.00', ['70', '20', '10'], 'USD'), ['7.00', '2.00', '1.00']);
  assert.deepEqual(billing.allocate('0.05', ['1', '2.5'], 'USD'), ['0.01', '0.04']);
  assert.deepEqual(billing.splitEvenly('10.00', 4, 'USD'), ['2.50', '2.50', '2.50', '2.50']);
  assert.deepEqual(billing.splitEvenly('100', 3, 'JPY'), ['34', '33', '33']);
  assert.throws(() => billing.allocate('10.00', ['0', '0'], 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_WEIGHTS');
  assert.throws(() => billing.splitEvenly('10.00', 0, 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_COUNT');
});

test('invoice lines multiply quantity and unit price', () => {
  assert.equal(billing.lineAmount({ quantity: '3', unitPrice: '19.99' }, 'USD'), '59.97');
  assert.equal(billing.lineAmount({ quantity: '2.5', unitPrice: '40.00', discountPercent: '10' }, 'USD'), '90.00');
  assert.equal(billing.lineAmount({ quantity: '1200', unitPrice: '0.0035' }, 'USD'), '4.20');
  assert.equal(billing.lineAmount({ quantity: '1', unitPrice: '-25.00' }, 'USD'), '-25.00');
  assert.equal(billing.unitPriceOf('10.00', '3', 'USD'), '3.333333');
  assert.equal(billing.unitPriceOf('4.20', '1200', 'USD'), '0.003500');
  assert.throws(() => billing.unitPriceOf('10.00', '0', 'USD'), (error) => error instanceof ValidationError && error.code === 'DIVISION_BY_ZERO');
});

test('invoice discounts are applied one after the other', () => {
  assert.deepEqual(billing.applyDiscounts('200.00', [{ kind: 'percent', percent: '10' }, { kind: 'fixed', amount: '15.00' }], 'USD'), {
    applied: [{ kind: 'percent', amount: '20.00' }, { kind: 'fixed', amount: '15.00' }],
    discount: '35.00',
    total: '165.00',
  });
  assert.deepEqual(billing.applyDiscounts('200.00', [{ kind: 'percent', percent: '25', cap: '30.00' }], 'USD'), {
    applied: [{ kind: 'percent', amount: '30.00' }],
    discount: '30.00',
    total: '170.00',
  });
  assert.deepEqual(billing.applyDiscounts('10.00', [{ kind: 'fixed', amount: '25.00' }], 'USD'), {
    applied: [{ kind: 'fixed', amount: '10.00' }],
    discount: '10.00',
    total: '0.00',
  });
  assert.deepEqual(billing.spreadDiscount('10.00', ['60.00', '30.00', '10.00'], 'USD'), [
    { share: '6.00', net: '54.00' },
    { share: '3.00', net: '27.00' },
    { share: '1.00', net: '9.00' },
  ]);
  assert.throws(() => billing.applyDiscounts('10.00', [{ kind: 'voucher' }], 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_DISCOUNT');
});

test('taxes are calculated on net amounts and taken out of gross amounts', () => {
  assert.equal(billing.taxOn('100.00', '8.875', 'USD'), '8.88');
  assert.equal(billing.taxOn('-50.00', '20', 'EUR'), '-10.00');
  assert.equal(billing.taxOn('1000', '10', 'JPY'), '100');
  assert.deepEqual(billing.extractTax('120.00', '20', 'USD'), { net: '100.00', tax: '20.00' });
  assert.deepEqual(billing.extractTax('100.00', '7', 'EUR'), { net: '93.46', tax: '6.54' });
  assert.deepEqual(billing.taxBreakdown('100.00', ['GST', 'QST'], taxTable, 'CAD'), {
    taxes: [{ code: 'GST', base: '100.00', amount: '5.00' }, { code: 'QST', base: '105.00', amount: '10.47' }],
    tax: '15.47',
    gross: '115.47',
  });
  assert.deepEqual(billing.taxBreakdown('100.00', ['VAT'], taxTable, 'EUR'), {
    taxes: [{ code: 'VAT', base: '100.00', amount: '20.00' }],
    tax: '20.00',
    gross: '120.00',
  });
  assert.throws(() => billing.taxBreakdown('100.00', ['LUXURY'], taxTable, 'EUR'), (error) => error instanceof NotFoundError && error.code === 'UNKNOWN_TAX_CODE');
});

test('an invoice is totalled per tax code', () => {
  assert.deepEqual(billing.invoiceTotals({ currency: 'EUR', taxMode: 'line', lines: [{ quantity: '2', unitPrice: '49.90', taxCode: 'VAT' }, { quantity: '10', unitPrice: '1.25', discountPercent: '20', taxCode: 'REDUCED' }, { quantity: '1', unitPrice: '15.00', taxCode: 'VAT' }] }, taxTable), {
    currency: 'EUR',
    subtotal: '124.80',
    taxes: [
      { code: 'VAT', rate: '20', base: '114.80', amount: '22.96' },
      { code: 'REDUCED', rate: '7', base: '10.00', amount: '0.70' },
    ],
    tax: '23.66',
    total: '148.46',
    rounding: '0.00',
    payable: '148.46',
  });
  assert.deepEqual(billing.invoiceTotals({ currency: 'EUR', taxMode: 'total', lines: [{ quantity: '2', unitPrice: '49.90', taxCode: 'VAT' }, { quantity: '10', unitPrice: '1.25', discountPercent: '20', taxCode: 'REDUCED' }, { quantity: '1', unitPrice: '15.00', taxCode: 'VAT' }] }, taxTable), {
    currency: 'EUR',
    subtotal: '124.80',
    taxes: [
      { code: 'VAT', rate: '20', base: '114.80', amount: '22.96' },
      { code: 'REDUCED', rate: '7', base: '10.00', amount: '0.70' },
    ],
    tax: '23.66',
    total: '148.46',
    rounding: '0.00',
    payable: '148.46',
  });
  assert.deepEqual(billing.invoiceTotals({ currency: 'CHF', taxMode: 'line', cashRounding: true, lines: [{ quantity: '3', unitPrice: '4.99', taxCode: 'REDUCED' }] }, taxTable), {
    currency: 'CHF',
    subtotal: '14.97',
    taxes: [{ code: 'REDUCED', rate: '7', base: '14.97', amount: '1.05' }],
    tax: '1.05',
    total: '16.02',
    rounding: '-0.02',
    payable: '16.00',
  });
  assert.throws(() => billing.invoiceTotals({ currency: 'EUR', taxMode: 'net', lines: [{ quantity: '1', unitPrice: '1.00', taxCode: 'VAT' }] }, taxTable), (error) => error instanceof ValidationError && error.code === 'BAD_TAX_MODE');
});

test('a quote spreads its discount over the lines', () => {
  assert.deepEqual(billing.quoteTotals({ currency: 'USD', lines: [{ id: 'haulage', quantity: '1', unitPrice: '600.00', taxCode: 'VAT' }, { id: 'storage', quantity: '30', unitPrice: '10.00', taxCode: 'VAT' }, { id: 'papers', quantity: '1', unitPrice: '100.00', taxCode: 'EXEMPT' }], discounts: [{ kind: 'percent', percent: '10' }] }, taxTable), {
    lines: [
      { id: 'haulage', amount: '600.00', discount: '60.00', net: '540.00' },
      { id: 'storage', amount: '300.00', discount: '30.00', net: '270.00' },
      { id: 'papers', amount: '100.00', discount: '10.00', net: '90.00' },
    ],
    subtotal: '1000.00',
    discount: '100.00',
    taxes: [
      { code: 'VAT', base: '810.00', amount: '162.00' },
      { code: 'EXEMPT', base: '90.00', amount: '0.00' },
    ],
    tax: '162.00',
    total: '1062.00',
  });
  assert.deepEqual(billing.quoteTotals({ currency: 'JPY', lines: [{ id: 'haulage', quantity: '2', unitPrice: '15000', taxCode: 'GST' }] }, taxTable), {
    lines: [{ id: 'haulage', amount: '30000', discount: '0', net: '30000' }],
    subtotal: '30000',
    discount: '0',
    taxes: [{ code: 'GST', base: '30000', amount: '1500' }],
    tax: '1500',
    total: '31500',
  });
});

test('credit notes and withholding', () => {
  assert.deepEqual(billing.creditNote([{ id: 'l1', amount: '100.00' }, { id: 'l2', amount: '19.99' }], '15', 'USD'), {
    lines: [{ id: 'l1', amount: '-15.00' }, { id: 'l2', amount: '-3.00' }],
    total: '-18.00',
  });
  assert.deepEqual(billing.creditNote([{ id: 'l1', amount: '80.00' }], '100', 'USD'), { lines: [{ id: 'l1', amount: '-80.00' }], total: '-80.00' });
  assert.deepEqual(billing.withhold('1000.00', '15', 'USD'), { withheld: '150.00', payable: '850.00' });
  assert.deepEqual(billing.withhold('333.33', '10', 'USD'), { withheld: '33.33', payable: '300.00' });
});

test('part of a period is charged by days', () => {
  assert.equal(billing.prorate('30.00', 10, 30, 'USD'), '10.00');
  assert.equal(billing.prorate('100.00', 1, 3, 'USD'), '33.33');
  assert.equal(billing.prorate('99.00', 31, 31, 'EUR'), '99.00');
  assert.deepEqual(billing.planChange({ oldPrice: '30.00', newPrice: '60.00', periodStart: '2026-04-01', periodEnd: '2026-05-01', changeDate: '2026-04-11' }, 'USD'), {
    totalDays: 30,
    remainingDays: 20,
    credit: '20.00',
    charge: '40.00',
    due: '20.00',
  });
  assert.throws(() => billing.prorate('30.00', 31, 30, 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_COUNT');
  assert.throws(() => billing.planChange({ oldPrice: '30.00', newPrice: '60.00', periodStart: '2026-04-01', periodEnd: '2026-05-01', changeDate: '2026-03-31' }, 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_DATE');
});

test('subscriptions are reported per month', () => {
  assert.equal(billing.monthlyValue('120.00', 'year', 'USD'), '10.00');
  assert.equal(billing.monthlyValue('30.00', 'week', 'USD'), '130.00');
  assert.equal(billing.monthlyValue('100.00', 'quarter', 'USD'), '33.33');
  assert.equal(billing.monthlyRecurringRevenue([{ price: '120.00', interval: 'year' }, { price: '25.00', interval: 'month', quantity: 4 }, { price: '90.00', interval: 'quarter' }], 'USD'), '140.00');
  assert.throws(() => billing.monthlyValue('10.00', 'fortnight', 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_INTERVAL');
});

test('metered usage is added up and priced by plan', () => {
  assert.deepEqual(billing.aggregateUsage([{ meter: 'pallet-days', quantity: '120.5' }, { meter: 'parcels', quantity: '40' }, { meter: 'pallet-days', quantity: '79.5' }, { meter: 'parcels', quantity: '-2' }]), [
    { meter: 'pallet-days', quantity: '200' },
    { meter: 'parcels', quantity: '38' },
  ]);
  assert.deepEqual(billing.rateUsage('80', storagePlan, 'USD'), { billable: '0', charge: '0.00' });
  assert.deepEqual(billing.rateUsage('600', storagePlan, 'USD'), { billable: '500', charge: '17.50' });
  assert.deepEqual(billing.rateUsage('2100', storagePlan, 'USD'), { billable: '2000', charge: '67.50' });
  assert.deepEqual(billing.rateUsage('2500', { model: 'volume', tiers: [{ upTo: '1000', unitPrice: '0.05' }, { upTo: null, unitPrice: '0.04' }] }, 'USD'), {
    billable: '2500',
    charge: '100.00',
  });
  assert.deepEqual(billing.rateUsage('2500', { model: 'package', packageSize: '1000', packagePrice: '45.00' }, 'USD'), {
    billable: '2500',
    packages: 3,
    charge: '135.00',
  });
  assert.deepEqual(billing.rateUsage('10', { model: 'package', packageSize: '1000', packagePrice: '45.00', minimum: '100.00' }, 'USD'), {
    billable: '10',
    packages: 1,
    charge: '100.00',
  });
  assert.throws(() => billing.rateUsage('10', { model: 'flat' }, 'USD'), (error) => error instanceof ValidationError && error.code === 'BAD_PLAN');
});

test('storage beyond the free days and labour by the quarter hour', () => {
  assert.deepEqual(billing.demurrage(5, 10, { freeDays: 7, bands: [{ fromDay: 1, dailyRate: '0.85' }] }, 'USD'), {
    chargeableDays: 0,
    charge: '0.00',
  });
  assert.deepEqual(billing.demurrage(20, 10, { freeDays: 7, bands: [{ fromDay: 1, dailyRate: '0.85' }, { fromDay: 8, dailyRate: '1.10' }] }, 'USD'), {
    chargeableDays: 13,
    charge: '125.50',
  });
  assert.deepEqual(billing.labourCharge(50, '48.00', 'USD'), { billedMinutes: 60, charge: '48.00' });
  assert.deepEqual(billing.labourCharge(10, '48.00', 'USD', { minimumMinutes: 30 }), { billedMinutes: 30, charge: '24.00' });
  assert.deepEqual(billing.labourCharge(20, '50.00', 'USD', { incrementMinutes: 6 }), { billedMinutes: 24, charge: '20.00' });
});

test('prepaid revenue is recognised period by period', () => {
  assert.deepEqual(billing.recognitionSchedule('1200.00', 12, 'USD'), [
    '100.00',
    '100.00',
    '100.00',
    '100.00',
    '100.00',
    '100.00',
    '100.00',
    '100.00',
    '100.00',
    '100.00',
    '100.00',
    '100.00',
  ]);
  assert.deepEqual(billing.recognitionSchedule('100.00', 3, 'USD'), ['33.33', '33.34', '33.33']);
  assert.deepEqual(billing.recognitionSchedule('10', 4, 'JPY'), ['2', '3', '3', '2']);
});

test('amounts are converted between currencies', () => {
  assert.equal(billing.convert('100.00', 'USD', 'JPY', rates), '15150');
  assert.equal(billing.convert('100.00', 'EUR', 'GBP', rates), '85.87');
  assert.equal(billing.convert('15000', 'JPY', 'KWD', rates), '30.396');
  assert.equal(billing.convert('12.5', 'USD', 'USD', rates), '12.50');
  assert.equal(billing.convertWithSpread('100.00', 'USD', 'EUR', rates, 150), '93.38');
  assert.deepEqual(billing.realisedDifference('1000.00', 'EUR', 'USD', rates, ratesLater), { booked: '1086.96', settled: '1111.11', gain: '24.15' });
  assert.throws(() => billing.convert('100.00', 'USD', 'SEK', rates), (error) => error instanceof NotFoundError && error.code === 'NO_RATE');
});

test('late fees, card fees and interest', () => {
  assert.equal(billing.lateFee('1000.00', '10', 30, 'USD'), '8.22');
  assert.equal(billing.lateFee('1000.00', '10', 5, 'USD', { graceDays: 7 }), '0.00');
  assert.equal(billing.lateFee('1000.00', '10', 30, 'USD', { minimum: '25.00' }), '25.00');
  assert.equal(billing.lateFee('250000', '12', 45, 'KRW', { maximum: '3000' }), '3000');
  assert.deepEqual(billing.processingFee('100.00', { percent: '2.9', fixed: '0.30' }, 'USD'), { fee: '3.20', net: '96.80' });
  assert.equal(billing.grossUp('100.00', { percent: '2.9', fixed: '0.30' }, 'USD'), '103.30');
  assert.deepEqual(billing.accrueInterest('10000.00', '3.65', 30, 'USD'), { interest: '30.00', balance: '10030.00' });
  assert.deepEqual(billing.accrueInterest('10000.00', '3.6', 30, 'USD', { basis: 360 }), { interest: '30.00', balance: '10030.00' });
});
