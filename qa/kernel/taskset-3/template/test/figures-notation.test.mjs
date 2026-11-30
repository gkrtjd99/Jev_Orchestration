import test from 'node:test';
import assert from 'node:assert/strict';
import { tallyToRadix, toPlaces, toPlain, toRadix, toScientific, toSignificant } from '../src/figures/index.mjs';

test('the plain form is the shortest text that identifies the figure', () => {
  assert.equal(toPlain(1250.5), '1250.5');
  assert.equal(toPlain(0.1), '0.1');
  assert.equal(toPlain(-42), '-42');
  assert.equal(toPlain(1e21), '1e+21');
  assert.equal(toPlain(0.000001), '0.000001');
  assert.equal(toPlain(NaN), 'NaN');
});

test('fixed decimals', () => {
  assert.equal(toPlaces(1250.5, 2), '1250.50');
  assert.equal(toPlaces(1250.5), '1251');
  assert.equal(toPlaces(0.125, 2), '0.13');
  assert.equal(toPlaces(-7.25, 1), '-7.3');
  assert.throws(() => toPlaces(1, 101), RangeError);
});

test('significant digits and the scientific form', () => {
  assert.equal(toSignificant(1250.5, 6), '1250.50');
  assert.equal(toSignificant(1250.5, 2), '1.3e+3');
  assert.equal(toSignificant(0.000123456, 3), '0.000123');
  assert.equal(toScientific(1250.5, 2), '1.25e+3');
  assert.equal(toScientific(0.00042, 1), '4.2e-4');
  assert.throws(() => toSignificant(1, 0), RangeError);
});

test('figures and tallies in a radix', () => {
  assert.equal(toRadix(255, 16), 'ff');
  assert.equal(toRadix(255.5, 16), 'ff.8');
  assert.equal(toRadix(-10, 2), '-1010');
  assert.equal(toRadix(12.5), '12.5');
  assert.equal(tallyToRadix(255n, 2), '11111111');
  assert.equal(tallyToRadix(1234567890123456789n, 36), '9do1sj396nf9');
  assert.equal(tallyToRadix(1000), '1000');
  assert.throws(() => toRadix(1, 37), RangeError);
  assert.throws(() => tallyToRadix(1.5), RangeError);
});

test('arguments of the wrong kind are programming errors', () => {
  assert.throws(() => toPlain('12'), TypeError);
  assert.throws(() => toPlaces(12, '2'), TypeError);
  assert.throws(() => toRadix(12n, 16), TypeError);
  assert.throws(() => tallyToRadix('12', 16), TypeError);
});
