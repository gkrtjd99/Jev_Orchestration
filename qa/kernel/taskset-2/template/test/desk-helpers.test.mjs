import test from 'node:test';
import assert from 'node:assert/strict';
import { readArgs, readBatchOptions, readChoice, readOptions } from '../src/desk/args.mjs';
import { addDays, daysBetween, deskDay, parseDay, readDayWithin, timestamp } from '../src/desk/days.mjs';
import { createDesk } from '../src/desk/desk.mjs';
import { formatRef, parseRef, parseRefs } from '../src/desk/refs.mjs';
import { mergeTags, readTags } from '../src/desk/tags.mjs';
import { readName, readNote } from '../src/desk/text.mjs';
import { formatAmount, formatWeight, parseAmount, parseWeight } from '../src/desk/units.mjs';

const code = (expected) => (error) => error.name === 'ValidationError' && error.code === expected;

test('amounts are decimal text with at most two decimals', () => {
  assert.equal(parseAmount('12.50'), 1250);
  assert.equal(parseAmount('12.5'), 1250);
  assert.equal(parseAmount(' 7 '), 700);
  assert.equal(parseAmount('0.05'), 5);
  assert.equal(parseAmount('9999999.99'), 999999999);
  for (const bad of ['', '0', '0.00', '-1', '+1', '1.', '.5', '1.234', '1e2', '1,50', '01', '12345678', 12.5, null, undefined]) {
    assert.throws(() => parseAmount(bad), code('INVALID_AMOUNT'), String(bad));
  }
});

test('amounts are printed with two decimals', () => {
  assert.equal(formatAmount(1250), '12.50');
  assert.equal(formatAmount(5), '0.05');
  assert.equal(formatAmount(0), '0.00');
  assert.equal(formatAmount(-300), '-3.00');
  assert.equal(formatAmount(123456789), '1234567.89');
});

test('weights are kilograms with at most three decimals', () => {
  assert.equal(parseWeight('1.25'), 1250);
  assert.equal(parseWeight('0.004'), 4);
  assert.equal(parseWeight('70'), 70000);
  assert.equal(formatWeight(1250), '1.250');
  assert.equal(formatWeight(4), '0.004');
  for (const bad of ['0', '70.001', '1.2345', 'heavy', 3]) assert.throws(() => parseWeight(bad), code('INVALID_WEIGHT'), String(bad));
});

test('references are forgiving about case and blanks', () => {
  assert.equal(parseRef(' dsk-000042 '), 'DSK-000042');
  assert.equal(formatRef(42), 'DSK-000042');
  for (const bad of ['DSK-42', 'DSK-0000421', 'PKG-000042', '', 42, null]) assert.throws(() => parseRef(bad), code('INVALID_REF'), String(bad));
});

test('a list of references comes back sorted and the list passed in is left alone', () => {
  const scanned = ['DSK-000003', 'dsk-000001', ' DSK-000002'];
  assert.deepEqual(parseRefs(scanned), ['DSK-000001', 'DSK-000002', 'DSK-000003']);
  assert.deepEqual(scanned, ['DSK-000003', 'dsk-000001', ' DSK-000002']);
  assert.throws(() => parseRefs([]), code('INVALID_REFS'));
  assert.throws(() => parseRefs('DSK-000001'), code('INVALID_REFS'));
  assert.throws(() => parseRefs(['DSK-000001', 'dsk-000001']), code('DUPLICATE_REF'));
  assert.throws(() => parseRefs(Array.from({ length: 21 }, (_, index) => formatRef(index + 1))), code('TOO_MANY_REFS'));
  assert.throws(() => parseRefs(['DSK-000001', 'nonsense']), code('INVALID_REF'));
});

test('days are checked against the calendar', () => {
  assert.equal(parseDay('2028-02-29'), '2028-02-29');
  for (const bad of ['2026-02-29', '2026-13-01', '2026-3-1', '20260301', 20260301, null]) assert.throws(() => parseDay(bad), code('INVALID_DATE'), String(bad));
  assert.equal(addDays('2026-02-27', 3), '2026-03-02');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(daysBetween('2026-02-27', '2026-03-02'), 3);
  assert.equal(daysBetween('2026-03-02', '2026-02-27'), -3);
});

test('the desk has its own day', () => {
  const operators = [{ id: 'kim', role: 'clerk' }];
  const lateEvening = Date.UTC(2026, 2, 1, 15, 30);
  const busan = createDesk({ operators, clock: () => lateEvening });
  assert.equal(timestamp(busan), '2026-03-01T15:30:00.000Z');
  assert.equal(deskDay(busan), '2026-03-02');
  const lisbon = createDesk({ operators, clock: () => lateEvening, utcOffsetMinutes: 0 });
  assert.equal(deskDay(lisbon), '2026-03-01');
  assert.equal(readDayWithin(busan, '2026-03-02', 0, 5), '2026-03-02');
  assert.equal(readDayWithin(busan, '2026-03-07', 0, 5), '2026-03-07');
  assert.throws(() => readDayWithin(busan, '2026-03-01', 0, 5), code('DATE_OUT_OF_RANGE'));
  assert.throws(() => readDayWithin(busan, '2026-03-08', 0, 5), code('DATE_OUT_OF_RANGE'));
  assert.throws(() => readDayWithin(busan, 'tomorrow', 0, 5), code('INVALID_DATE'));
});

test('notes and names are tidied', () => {
  assert.equal(readNote(undefined), null);
  assert.equal(readNote('   '), null);
  assert.equal(readNote('  customer  will\tcall back\n'), 'customer will call back');
  assert.equal(readNote('café'), 'café');
  assert.equal(readNote('가'.repeat(280)), '가'.repeat(280));
  assert.throws(() => readNote('가'.repeat(281)), code('NOTE_TOO_LONG'));
  assert.throws(() => readNote(7), code('INVALID_NOTE'));
  assert.equal(readName('  Kim   Minji '), 'Kim Minji');
  assert.throws(() => readName('  '), code('INVALID_NAME'));
  assert.throws(() => readName('x'.repeat(81)), code('INVALID_NAME'));
});

test('tags are lower case, sorted and unique', () => {
  assert.deepEqual(readTags([' Fragile', 'id-check', 'fragile']), ['fragile', 'id-check']);
  assert.throws(() => readTags(['two words']), code('INVALID_TAG'));
  assert.throws(() => readTags('fragile'), code('INVALID_TAG'));
  assert.deepEqual(mergeTags(['fragile', 'vip'], ['cold', 'vip'], ['fragile']), ['cold', 'vip']);
});

test('arguments are an object of known keys', () => {
  assert.deepEqual(readArgs({ operator: 'kim', ref: 'x', note: 'n' }, ['ref']), { operator: 'kim', ref: 'x', note: 'n' });
  assert.throws(() => readArgs(null, ['ref']), code('INVALID_ARGUMENTS'));
  assert.throws(() => readArgs(['kim'], ['ref']), code('INVALID_ARGUMENTS'));
  assert.throws(() => readArgs({ operator: 'kim', reff: 'x' }, ['ref']), code('UNKNOWN_ARGUMENT'));
});

test('options of a command', () => {
  assert.deepEqual(readOptions({}), { requestId: null, dryRun: false, expectedVersion: null });
  assert.deepEqual(readOptions({ requestId: 'till-2-000123', dryRun: true, expectedVersion: 4 }), { requestId: 'till-2-000123', dryRun: true, expectedVersion: 4 });
  assert.throws(() => readOptions({ requestId: 'short' }), code('INVALID_REQUEST_ID'));
  assert.throws(() => readOptions({ requestId: 'has blanks in it' }), code('INVALID_REQUEST_ID'));
  assert.throws(() => readOptions({ dryRun: 'yes' }), code('INVALID_FLAG'));
  assert.throws(() => readOptions({ expectedVersion: 0 }), code('INVALID_VERSION'));
  assert.throws(() => readOptions({ expectedVersion: '3' }), code('INVALID_VERSION'));
  const refs = ['DSK-000001', 'DSK-000002'];
  assert.deepEqual(readBatchOptions({ expectedVersions: { 'dsk-000002': 3 } }, refs), { requestId: null, dryRun: false, expectedVersions: { 'DSK-000002': 3 } });
  assert.throws(() => readBatchOptions({ expectedVersions: { 'DSK-000009': 1 } }, refs), code('INVALID_VERSION'));
  assert.throws(() => readBatchOptions({ expectedVersions: [1, 2] }, refs), code('INVALID_VERSION'));
});

test('a word out of a list', () => {
  assert.equal(readChoice(' Customs ', ['customs', 'damage'], 'INVALID_REASON'), 'customs');
  assert.throws(() => readChoice('weather', ['customs', 'damage'], 'INVALID_REASON'), code('INVALID_REASON'));
  assert.throws(() => readChoice(undefined, ['cash', 'card'], 'INVALID_METHOD'), code('INVALID_METHOD'));
});
