import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURRENCIES, WEIGHT_UNITS, alignFigures, bayCode, checkCharacter, compactFigure, decodeFields, encodeFields, engineeringFigure,
  formatAmount, formatDimensions, formatExchange, formatPercent, formatRange, formatRate, formatTally, formatTemperature,
  formatTolerance, formatVolume, formatWeight, loadFactor, minorDigits, readAmount, readBayCode, readRange, readSheet,
  readTemperature, readTerminalWord, readWeight, scanFigures, scanMeasure, statementLine, statementTotal, terminalDump,
  terminalWord, totalLine, writeSheet,
} from '../src/figures/index.mjs';

test('amounts', () => {
  assert.ok(CURRENCIES.includes('USD'));
  assert.equal(minorDigits('KWD'), 3);
  assert.equal(formatAmount(1250.5, 'USD'), '1,250.50 USD');
  assert.equal(formatAmount(-1250.5, 'USD', 'accounting'), '(1,250.50) USD');
  assert.equal(formatAmount(1500, 'JPY'), '1,500 JPY');
  assert.equal(formatAmount(-0.001, 'USD'), '0.00 USD');
  assert.throws(() => formatAmount(1, 'XXX'), { name: 'ValidationError', code: 'UNKNOWN_CURRENCY' });
  assert.throws(() => formatAmount(Infinity, 'USD'), { code: 'AMOUNT_OUT_OF_RANGE' });
  assert.equal(readAmount('1,250.50'), 1250.5);
  assert.equal(readAmount('(12.5)'), -12.5);
  assert.throws(() => readAmount('1,25'), { code: 'UNREADABLE_AMOUNT' });
});

test('weights, volumes and temperatures', () => {
  assert.deepEqual(WEIGHT_UNITS, ['kg', 'g', 't', 'lb']);
  assert.equal(formatWeight(1250.5), '1250.500 kg');
  assert.equal(formatWeight(1250.5, 'lb'), '2756.9 lb');
  assert.equal(readWeight('2.5 t'), 2500);
  assert.throws(() => readWeight('heavy'), { code: 'UNREADABLE_WEIGHT' });
  assert.equal(formatVolume(12.5), '12.50 m3');
  assert.equal(formatDimensions(120, 80, 95.5), '120.0 x 80.0 x 95.5 cm');
  assert.equal(loadFactor(7, 8), '87.5%');
  assert.equal(formatTemperature(-18), '-18.0 C');
  assert.equal(formatTemperature(-18, 'F'), '-0.4 F');
  assert.equal(readTemperature('32 F'), 0);
});

test('rates, ranges and tolerances', () => {
  assert.equal(formatPercent(0.125), '12.5%');
  assert.equal(formatRate(1.25, 'USD'), '1.2500 USD/kg');
  assert.equal(formatExchange(1.0835, 'EUR', 'USD'), '1 EUR = 1.08350 USD');
  assert.throws(() => formatExchange(0, 'EUR', 'USD'), { code: 'BAD_RATE' });
  assert.equal(formatRange(12.5, 13.75), '12.50 - 13.75');
  assert.equal(formatTolerance(12.5, 0.05), '12.5 +/- 5.0e-2');
  assert.deepEqual(readRange('12.5..13.75'), [12.5, 13.75]);
});

test('terminal words, tallies and bay codes', () => {
  assert.equal(terminalWord(62368, 16, 8), '0000F3A0');
  assert.equal(terminalWord(5n, 2, 4), '0101');
  assert.throws(() => terminalWord(70000, 16, 4), { code: 'WORD_OVERFLOW' });
  assert.equal(readTerminalWord('0000F3A0'), 62368);
  assert.throws(() => readTerminalWord('F3A0h'), { code: 'UNREADABLE_WORD' });
  assert.equal(terminalDump([255, 16, 0.5]), 'ff 10 0.8');
  assert.equal(formatTally(1234567n), '1,234,567');
  assert.equal(formatTally(-1000), '-1,000');
  assert.equal(checkCharacter('HL2024X'), '7');
  assert.equal(bayCode(40, 12), 'R14T0C');
  assert.deepEqual(readBayCode('R14T0C'), { row: 40, tier: 12 });
});

test('scans, sheets, columns and statements', () => {
  assert.deepEqual(scanFigures('12.5; 7 |n/a'), [{ text: '12.5', value: 12.5, ok: true }, { text: '7', value: 7, ok: true }, { text: 'n/a', value: NaN, ok: false }]);
  assert.deepEqual(scanMeasure('12.5kg'), { value: 12.5, unit: 'kg' });
  assert.deepEqual(readSheet('1,2.5\n\n3,4e2\n'), [[1, 2.5], [3, 400]]);
  assert.equal(writeSheet([[1, 2.5], [3, 400]], 1), '1.0,2.5\n3.0,400.0');
  assert.equal(writeSheet([[0.1, 1e21]]), '0.1,1e+21');
  assert.deepEqual(alignFigures([1.5, 22.25, 333]), ['  1.50', ' 22.25', '333.00']);
  assert.equal(totalLine([1.5, 22.25, 333]), 'TOTAL 356.75');
  assert.equal(statementLine('Freight', 1250.5, 'USD', 30), 'Freight ......... 1,250.50 USD');
  assert.equal(statementTotal([1250.5, -50.5], 'USD', 30), 'TOTAL ........... 1,200.00 USD');
});

test('short forms and field lines', () => {
  assert.equal(compactFigure(1250.5), '1250.5');
  assert.equal(compactFigure(1234567.891), '1234570');
  assert.equal(compactFigure(2.5e12), '2.500e+12');
  assert.equal(engineeringFigure(12500), '12.5e+3');
  assert.equal(engineeringFigure(0.00042, 2), '420e-6');
  assert.equal(encodeFields({ pieces: 12, gross: 1250.5, seal: 99n, hold: true, ref: 'HL2024' }), 'pieces=12;gross=1250.5;seal=99n;hold=Y;ref=HL2024');
  assert.deepEqual(decodeFields('pieces=12;gross=1250.5;seal=99n;hold=Y;ref=HL2024'), [['pieces', 12], ['gross', 1250.5], ['seal', 99n], ['hold', true], ['ref', 'HL2024']]);
  assert.throws(() => encodeFields({ 'gross weight': 1 }), { code: 'BAD_FIELD' });
});
