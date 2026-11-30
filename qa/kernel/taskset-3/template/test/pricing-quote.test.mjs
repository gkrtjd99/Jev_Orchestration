import test from 'node:test';
import assert from 'node:assert/strict';
import { quoteShipment } from '../src/pricing/quote.mjs';

const lines = (code) => ({ freight: code, fuel: code, remote: code, oversize: code, dangerousGoods: code, insurance: code, discount: code });
const brackets = (rates) => [
  { upToKg: '10', ratePerKg: rates[0] },
  { upToKg: '25', ratePerKg: rates[1] },
  { upToKg: '50', ratePerKg: rates[2] },
];

// The card the desk trains new staff on: round numbers, half-kilo steps.
const card = {
  currency: 'USD',
  weightStepKg: '0.5',
  volumetricDivisor: 5000,
  lanes: [
    { origin: 'ICN', destination: 'LAX', service: 'standard', minimumCharge: '25.00', brackets: [...brackets(['6.00', '5.00', '4.00']), { upToKg: null, ratePerKg: '3.50' }] },
    { origin: 'ICN', destination: 'NRT', service: 'express', minimumCharge: '30.00', brackets: brackets(['7.50', '6.50', '5.50']) },
    { origin: 'ICN', destination: 'ANC', service: 'standard', minimumCharge: '40.00', brackets: [...brackets(['9.00', '8.00', '7.00']), { upToKg: null, ratePerKg: '6.00' }] },
  ],
  fuelSurchargePercent: '10',
  remoteAreaFee: '18.00',
  remoteDestinations: ['ANC'],
  oversize: { longestSideOverCm: '120', feePerPiece: '35.00' },
  dangerousGoodsFee: '45.00',
  insurance: { percent: '0.5', minimumPremium: '5.00' },
  tax: { rates: { standard: '10', zero: '0' }, codes: { ...lines('standard'), insurance: 'zero' } },
};

const box = (weightKg, extra = {}) => ({ weightKg, lengthCm: '20', widthCm: '15', heightCm: '10', ...extra });
const toLax = (pieces, extra = {}) => ({ origin: 'ICN', destination: 'LAX', service: 'standard', pieces, ...extra });
const amounts = (quote) => Object.fromEntries(quote.lines.map((line) => [line.code, line.amount]));

test('a shipment is priced by weight, with fuel surcharge and tax', () => {
  assert.deepEqual(quoteShipment(toLax([box('12.5')]), card), {
    currency: 'USD',
    chargeableWeightKg: '12.5',
    ratePerKg: '5.00',
    minimumApplied: false,
    lines: [
      { code: 'freight', amount: '62.50', taxCode: 'standard' },
      { code: 'fuel', amount: '6.25', taxCode: 'standard' },
    ],
    subtotal: '68.75',
    taxes: [{ code: 'standard', rate: '10', base: '68.75', amount: '6.88' }],
    tax: '6.88',
    total: '75.63',
  });
});

test('the weight is raised to the next half kilo', () => {
  assert.equal(quoteShipment(toLax([box('12.2')]), card).chargeableWeightKg, '12.5');
  assert.equal(quoteShipment(toLax([box('12.5')]), card).chargeableWeightKg, '12.5');
  assert.equal(quoteShipment(toLax([box('12.501')]), card).chargeableWeightKg, '13');
  assert.equal(quoteShipment(toLax([box('3.25', { quantity: 2 })]), card).chargeableWeightKg, '6.5');
  assert.equal(quoteShipment(toLax([box('30'), box('7.75')]), card).chargeableWeightKg, '38');
});

test('volumetric weight counts when it is the greater', () => {
  // 60 x 40 x 40 cm = 96000 cm3 = 19.2 kg at 5000 cm3 per kg
  const bulky = quoteShipment(toLax([{ weightKg: '2', lengthCm: '60', widthCm: '40', heightCm: '40' }]), card);
  assert.equal(bulky.chargeableWeightKg, '19.5');
  assert.equal(bulky.ratePerKg, '5.00');
  assert.equal(amounts(bulky).freight, '97.50');
  // compared for the shipment as a whole: 40 kg actual against 19.2 + 0.6 kg volumetric
  const mixed = quoteShipment(toLax([{ weightKg: '2', lengthCm: '60', widthCm: '40', heightCm: '40' }, box('38')]), card);
  assert.equal(mixed.chargeableWeightKg, '40');
});

test('the weight brackets and the open-ended bracket', () => {
  assert.equal(quoteShipment(toLax([box('9.5')]), card).ratePerKg, '6.00');
  assert.equal(quoteShipment(toLax([box('24.5')]), card).ratePerKg, '5.00');
  assert.equal(quoteShipment(toLax([box('49')]), card).ratePerKg, '4.00');
  const heavy = quoteShipment(toLax([box('80')]), card);
  assert.equal(heavy.ratePerKg, '3.50');
  assert.equal(amounts(heavy).freight, '280.00');
});

test('a small shipment pays the minimum charge of the lane', () => {
  const quote = quoteShipment(toLax([box('2')]), card);
  assert.equal(quote.minimumApplied, true);
  assert.equal(quote.lines[0].amount, '25.00');
  assert.equal(quoteShipment(toLax([box('5')]), card).minimumApplied, false);
});

test('remote area, dangerous goods and insurance lines', () => {
  const request = { origin: 'ICN', destination: 'ANC', service: 'standard', pieces: [box('20')], dangerousGoods: true, insured: true, declaredValue: '2000.00' };
  const quote = quoteShipment(request, card);
  assert.deepEqual(quote.lines, [
    { code: 'freight', amount: '160.00', taxCode: 'standard' },
    { code: 'fuel', amount: '16.00', taxCode: 'standard' },
    { code: 'remote', amount: '18.00', taxCode: 'standard' },
    { code: 'dangerousGoods', amount: '45.00', taxCode: 'standard' },
    { code: 'insurance', amount: '10.00', taxCode: 'zero' },
  ]);
  assert.equal(quote.subtotal, '249.00');
  assert.deepEqual(quote.taxes, [
    { code: 'standard', rate: '10', base: '239.00', amount: '23.90' },
    { code: 'zero', rate: '0', base: '10.00', amount: '0.00' },
  ]);
  assert.equal(quote.total, '272.90');
  // the premium never goes below the card's minimum
  assert.equal(amounts(quoteShipment({ ...request, declaredValue: '500.00' }, card)).insurance, '5.00');
});

test('oversize pieces pay the fee', () => {
  const long = { weightKg: '8', lengthCm: '130', widthCm: '20', heightCm: '10' };
  assert.equal(amounts(quoteShipment(toLax([long]), card)).oversize, '35.00');
  assert.equal(amounts(quoteShipment(toLax([long, { ...long, heightCm: '121.5', lengthCm: '40' }, box('4')]), card)).oversize, '70.00');
  const atTheLimit = { ...long, lengthCm: '120' };
  assert.equal(amounts(quoteShipment(toLax([atTheLimit]), card)).oversize, undefined);
});

test('a discount is a negative line on freight and fuel', () => {
  const quote = quoteShipment(toLax([box('20')], { discountPercent: '7.5' }), card);
  assert.deepEqual(amounts(quote), { freight: '100.00', fuel: '10.00', discount: '-8.25' });
  assert.equal(quote.subtotal, '101.75');
  assert.equal(amounts(quoteShipment(toLax([box('12.5')], { discountPercent: '3' }), card)).discount, '-2.06');
  assert.equal(amounts(quoteShipment(toLax([box('20')], { discountPercent: '0' }), card)).discount, undefined);
});

test('a tax-exempt request carries no tax', () => {
  const quote = quoteShipment(toLax([box('12.5')], { taxExempt: true }), card);
  assert.deepEqual(quote.taxes, []);
  assert.equal(quote.tax, '0.00');
  assert.equal(quote.total, '68.75');
});

test('requests that cannot be quoted', () => {
  const invalid = (request) => assert.throws(() => quoteShipment(request, card), { name: 'ValidationError', code: 'INVALID_REQUEST' });
  invalid(toLax([]));
  invalid(toLax([box('0')]));
  invalid(toLax([box('-1')]));
  invalid(toLax([box('1.2345')]));
  invalid(toLax([box('1', { lengthCm: '20.25' })]));
  invalid(toLax([box('1', { quantity: 0 })]));
  invalid(toLax([box('1', { quantity: 1.5 })]));
  invalid({ ...toLax([box('1')]), service: 'overnight' });
  invalid({ ...toLax([box('1')]), origin: '' });
  invalid(toLax([box('1')], { insured: true }));
  invalid(toLax([box('1')], { insured: true, declaredValue: '10.005' }));
  invalid(toLax([box('1')], { discountPercent: '101' }));
  invalid(toLax([box('1')], { taxExempt: 'yes' }));
  assert.throws(() => quoteShipment({ ...toLax([box('1')]), destination: 'SYD' }, card), { name: 'NotFoundError', code: 'NO_RATE' });
  const toNarita = { origin: 'ICN', destination: 'NRT', service: 'express', pieces: [box('50.5')] };
  assert.throws(() => quoteShipment(toNarita, card), { name: 'ValidationError', code: 'OVER_MAX_WEIGHT' });
  assert.equal(quoteShipment({ ...toNarita, pieces: [box('42')] }, card).ratePerKg, '5.50');
});

test('cards that cannot be used', () => {
  const request = toLax([box('1')]);
  const invalid = (change) => assert.throws(() => quoteShipment(request, { ...card, ...change }), { name: 'ValidationError', code: 'INVALID_CARD' });
  invalid({ weightStepKg: '0' });
  invalid({ volumetricDivisor: 0 });
  invalid({ lanes: [] });
  invalid({ lanes: [{ ...card.lanes[0], brackets: [] }] });
  invalid({ lanes: [{ ...card.lanes[0], brackets: [{ upToKg: '10', ratePerKg: '6.00' }, { upToKg: '10.0', ratePerKg: '5.00' }] }] });
  invalid({ lanes: [{ ...card.lanes[0], minimumCharge: '25.005' }] });
  invalid({ lanes: [card.lanes[0], card.lanes[0]] });
  invalid({ fuelSurchargePercent: '-1' });
  invalid({ remoteAreaFee: '18.001' });
  invalid({ tax: { rates: { standard: '10' }, codes: { freight: 'standard' } } });
  assert.throws(() => quoteShipment(request, { ...card, currency: 'XXX' }), { name: 'ValidationError', code: 'UNKNOWN_CURRENCY' });
});
