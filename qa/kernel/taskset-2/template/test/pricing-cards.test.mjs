import test from 'node:test';
import assert from 'node:assert/strict';
import { quoteShipment } from '../src/pricing/quote.mjs';
import { gulfCard, palletCard, parcelCard } from '../src/pricing/cards.mjs';

const piece = (weightKg, lengthCm, widthCm, heightCm) => ({ weightKg, lengthCm, widthCm, heightCm });

test('a parcel to Tokyo on the parcel card', () => {
  const quote = quoteShipment({ origin: 'ICN', destination: 'NRT', service: 'standard', pieces: [piece('12.3', '40', '30', '20')] }, parcelCard);
  assert.equal(quote.currency, 'USD');
  assert.equal(quote.chargeableWeightKg, '12.3');
  assert.equal(quote.ratePerKg, '3.45');
  assert.deepEqual(quote.lines, [
    { code: 'freight', amount: '42.44', taxCode: 'standard' },
    { code: 'fuel', amount: '6.15', taxCode: 'standard' },
  ]);
  assert.equal(quote.total, '53.45');
});

test('a pallet to Rotterdam on the pallet card', () => {
  // 120 x 80 x 60 cm = 576000 cm3 = 192 kg at 3000 cm3 per kg, more than the 80 kg on the scale
  const quote = quoteShipment({ origin: 'PUS', destination: 'RTM', service: 'standard', pieces: [piece('80', '120', '80', '60')] }, palletCard);
  assert.equal(quote.currency, 'EUR');
  assert.equal(quote.chargeableWeightKg, '192');
  const light = quoteShipment({ origin: 'PUS', destination: 'RTM', service: 'standard', pieces: [piece('64', '80', '60', '40')] }, palletCard);
  assert.equal(light.chargeableWeightKg, '64');
  assert.equal(light.ratePerKg, '2.35');
  assert.equal(light.lines[0].amount, '150.40');
});

test('air freight on the Gulf card is quoted in dinar', () => {
  const quote = quoteShipment({ origin: 'KWI', destination: 'DXB', service: 'standard', pieces: [piece('33.5', '40', '30', '30')] }, gulfCard);
  assert.equal(quote.currency, 'KWD');
  assert.equal(quote.chargeableWeightKg, '33.5');
  assert.equal(quote.lines[0].amount, '11.457');
  assert.equal(quote.subtotal, '12.746');
});
