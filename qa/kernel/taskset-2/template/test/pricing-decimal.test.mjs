import test from 'node:test';
import assert from 'node:assert/strict';
import { add, cmp, dec, fromInteger, max, mul, neg, percentOf, roundTo, sub, sum, toText } from '../src/pricing/decimal.mjs';
import { formatMoney, isKnownCurrency, minorDigits, roundMoney } from '../src/pricing/currency.mjs';

const text = (value, places) => toText(value, places);

test('decimal text is parsed and anything else rejected', () => {
  assert.equal(text(dec('12.50')), '12.5');
  assert.equal(text(dec('-0.125')), '-0.125');
  assert.equal(text(dec('007')), '7');
  for (const bad of ['', ' 1', '1.', '.5', '1e3', '1,5', 12, null, undefined]) {
    assert.throws(() => dec(bad), { name: 'ValidationError', code: 'INVALID_NUMBER' });
  }
  assert.throws(() => dec('x', 'INVALID_CARD'), { code: 'INVALID_CARD' });
});

test('arithmetic is exact', () => {
  assert.equal(text(add(dec('0.1'), dec('0.2'))), '0.3');
  assert.equal(text(sub(dec('1'), dec('0.9'))), '0.1');
  assert.equal(text(mul(dec('1.1'), dec('1.1'))), '1.21');
  assert.equal(text(mul(dec('4.35'), fromInteger(3))), '13.05');
  assert.equal(text(neg(dec('2.50'))), '-2.5');
  assert.equal(text(sum([dec('0.7'), dec('0.7'), dec('0.7')])), '2.1');
  assert.equal(text(sum([])), '0');
  assert.equal(cmp(dec('10'), dec('9.999')), 1);
  assert.equal(cmp(dec('2.50'), dec('2.5')), 0);
  assert.equal(cmp(dec('-1'), dec('0')), -1);
  assert.equal(text(max(dec('100'), dec('25'))), '100');
});

test('rounding goes to the nearest value, a tie away from zero', () => {
  assert.equal(text(roundTo(dec('0.125'), 2), 2), '0.13');
  assert.equal(text(roundTo(dec('0.124'), 2), 2), '0.12');
  assert.equal(text(roundTo(dec('1.005'), 2), 2), '1.01');
  assert.equal(text(roundTo(dec('2.5'), 0), 0), '3');
  assert.equal(text(roundTo(dec('7'), 2), 2), '7.00');
  assert.equal(text(roundTo(dec('-0.126'), 2), 2), '-0.13');
  assert.equal(text(roundTo(dec('-0.124'), 2), 2), '-0.12');
  assert.equal(text(roundTo(dec('1234.5678'), 3), 3), '1234.568');
});

test('percentages of an amount', () => {
  assert.equal(text(percentOf(dec('80.00'), dec('12.5'))), '10');
  assert.equal(text(percentOf(dec('1500.00'), dec('0.35'))), '5.25');
  assert.equal(text(percentOf(dec('62.35'), dec('14.5'))), '9.04075');
  assert.equal(text(percentOf(dec('19.99'), dec('0'))), '0');
});

test('text with a fixed number of decimals', () => {
  assert.equal(text(dec('12.5'), 2), '12.50');
  assert.equal(text(dec('12.500'), 2), '12.50');
  assert.equal(text(dec('-0.05'), 2), '-0.05');
  assert.equal(text(dec('1250'), 0), '1250');
  assert.throws(() => text(dec('12.345'), 2), RangeError);
});

test('amounts follow the minor unit of their currency', () => {
  assert.equal(minorDigits('USD'), 2);
  assert.equal(minorDigits('JPY'), 0);
  assert.equal(minorDigits('KWD'), 3);
  assert.equal(isKnownCurrency('EUR'), true);
  assert.equal(isKnownCurrency('XXX'), false);
  assert.throws(() => minorDigits('XXX'), { name: 'ValidationError', code: 'UNKNOWN_CURRENCY' });
  assert.equal(formatMoney(dec('12.5'), 'USD'), '12.50');
  assert.equal(formatMoney(dec('12.345'), 'EUR'), '12.35');
  assert.equal(formatMoney(dec('1249.5'), 'JPY'), '1250');
  assert.equal(formatMoney(dec('1.2345'), 'KWD'), '1.235');
  assert.equal(text(roundMoney(dec('0.3349'), 'BHD')), '0.335');
});
