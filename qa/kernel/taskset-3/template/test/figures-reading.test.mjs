import test from 'node:test';
import assert from 'node:assert/strict';
import { readFigure, readLeadingFigure, readTally, readWhole } from '../src/figures/index.mjs';

test('a whole text is read as one figure', () => {
  assert.equal(readFigure('12.5'), 12.5);
  assert.equal(readFigure(' 42 '), 42);
  assert.equal(readFigure('-0.25'), -0.25);
  assert.equal(readFigure('1e3'), 1000);
  assert.equal(readFigure('0x1F'), 31);
  assert.equal(readFigure(''), 0);
  assert.ok(Number.isNaN(readFigure('12 kg')));
  assert.equal(readFigure('Infinity'), Infinity);
});

test('the figure a text starts with', () => {
  assert.equal(readLeadingFigure('12.5 kg'), 12.5);
  assert.equal(readLeadingFigure('  -3e2x'), -300);
  assert.ok(Number.isNaN(readLeadingFigure('kg 12')));
});

test('whole numbers in a radix', () => {
  assert.equal(readWhole('42'), 42);
  assert.equal(readWhole('42.9 kg'), 42);
  assert.equal(readWhole('ff', 16), 255);
  assert.equal(readWhole('0x1F'), 31);
  assert.equal(readWhole('101', 2), 5);
  assert.ok(Number.isNaN(readWhole('z', 10)));
});

test('tallies', () => {
  assert.equal(readTally('12345678901234567890'), 12345678901234567890n);
  assert.equal(readTally(' -7 '), -7n);
  assert.equal(readTally('0xff'), 255n);
  assert.throws(() => readTally('1.5'), SyntaxError);
});

test('only text is read', () => {
  assert.throws(() => readFigure(12), TypeError);
  assert.throws(() => readWhole('12', '10'), TypeError);
  assert.throws(() => readTally(12n), TypeError);
});
