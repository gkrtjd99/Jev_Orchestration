import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tokenize, KEYWORDS, SYMBOLS } from '../src/tariff/lexer.mjs';
import { TariffError, CODES, stageOf, placeOf } from '../src/tariff/errors.mjs';
import {
  Decimal, ZERO, ONE, ROUNDING_MODES, add, compare, divide, format, fromInteger, isWhole, multiply, negate, normalize, parseDecimal, quantize, shift, sign, subtract,
} from '../src/tariff/decimal.mjs';
import { BUILTINS, builtin, describeBuiltins, signatureOf } from '../src/tariff/builtins.mjs';
import { outline, statementsOf } from '../src/tariff/outline.mjs';
import * as limits from '../src/tariff/limits.mjs';

const samples = fileURLToPath(new URL('../src/tariff/samples/', import.meta.url));
const dec = (text) => parseDecimal(text);
const shown = (value) => format(value);
const kinds = (source) => tokenize(source).map((token) => (token.kind === 'keyword' || token.kind === 'op' ? token.text : token.kind));
const errorOf = (fn) => {
  try { fn(); } catch (error) { return error; }
  return null;
};
const lexical = (source) => {
  const error = errorOf(() => tokenize(source));
  return error instanceof TariffError ? `${error.code} ${placeOf(error)}` : String(error);
};

test('tokens of a statement', () => {
  assert.deepEqual(kinds('let rate = base * 1.5 # per kg'), ['let', 'name', '=', 'name', '*', 'number', 'end']);
  assert.deepEqual(kinds('charge c = a <= b and not x'), ['charge', 'name', '=', 'name', '<=', 'name', 'and', 'not', 'name', 'end']);
  assert.deepEqual(kinds('a==b != c'), ['name', '==', 'name', '!=', 'name', 'end']);
  assert.deepEqual(kinds('band w { upto 5: 1, above: 2 }'), ['band', 'name', '{', 'upto', 'number', ':', 'number', ',', 'above', ':', 'number', '}', 'end']);
  assert.deepEqual(kinds(''), ['end']);
});

test('every keyword and symbol is a token of its own', () => {
  for (const word of KEYWORDS) assert.deepEqual(tokenize(word).map((token) => [token.kind, token.text]), [['keyword', word], ['end', '']]);
  for (const symbol of SYMBOLS) assert.deepEqual(tokenize(symbol).map((token) => [token.kind, token.text]), [['op', symbol], ['end', '']]);
  assert.deepEqual(tokenize('Sheet lets').map((token) => token.kind), ['name', 'name', 'end']);
});

test('places are lines and columns from 1, counted in characters', () => {
  const tokens = tokenize('sheet "x"\n  let a = "\u{1F600}" & b\r\n\tcharge c = 1\n');
  const place = (index) => `${tokens[index].kind} ${tokens[index].line}:${tokens[index].column}`;
  assert.equal(place(0), 'keyword 1:1');
  assert.equal(place(1), 'text 1:7');
  assert.equal(place(2), 'newline 1:10');
  assert.equal(place(3), 'keyword 2:3');
  assert.equal(place(6), 'text 2:11');
  assert.equal(place(7), 'op 2:15');
  assert.equal(place(8), 'name 2:17');
  assert.equal(place(9), 'newline 2:18');
  assert.equal(place(10), 'keyword 3:2');
  assert.equal(place(tokens.length - 2), 'newline 3:14');
  assert.equal(place(tokens.length - 1), 'end 4:1');
  assert.equal(tokenize('let a = 1').at(-1).column, 10);
});

test('number literals', () => {
  const value = (source) => { const [token] = tokenize(source); return `${shown(token.value)} scale ${token.value.scale}`; };
  assert.equal(value('12'), '12 scale 0');
  assert.equal(value('2.50'), '2.50 scale 2');
  assert.equal(value('1_250.5'), '1250.5 scale 1');
  assert.equal(value('12.5%'), '0.125 scale 3');
  assert.equal(value('100%'), '1.00 scale 2');
  assert.equal(value('007'), '7 scale 0');
  assert.equal(tokenize('1_250.5')[0].text, '1_250.5');
  assert.deepEqual(kinds('-3'), ['-', 'number', 'end']);
  assert.equal(lexical('let a = 1.'), 'E_NUMBER 1:9');
  assert.equal(lexical('12kg'), 'E_NUMBER 1:1');
  assert.equal(lexical('1__0'), 'E_NUMBER 1:1');
  assert.equal(lexical('1.2.3'), 'E_NUMBER 1:1');
  assert.equal(lexical(`${'9'.repeat(limits.MAX_INTEGER_DIGITS + 1)}`), 'E_NUMBER 1:1');
  assert.equal(lexical(`0.${'1'.repeat(limits.MAX_FRACTION_DIGITS + 1)}`), 'E_NUMBER 1:1');
  assert.equal(lexical(`0.${'1'.repeat(limits.MAX_FRACTION_DIGITS - 1)}%`), 'E_NUMBER 1:1');
  assert.equal(tokenize(`${'9'.repeat(limits.MAX_INTEGER_DIGITS)}.${'9'.repeat(limits.MAX_FRACTION_DIGITS)}`)[0].kind, 'number');
});

test('text literals', () => {
  const value = (source) => tokenize(source)[0].value;
  assert.equal(value('"abc"'), 'abc');
  assert.equal(value('""'), '');
  assert.equal(value('"a \\"b\\" \\\\ \\n\\t"'), 'a "b" \\ \n\t');
  assert.equal(value('"\\u{41}\\u{1F600}"'), 'A\u{1F600}');
  assert.equal(value('"# no comment"'), '# no comment');
  assert.equal(tokenize('"a\\tb"')[0].text, '"a\\tb"');
  assert.equal(lexical('let a = "abc'), 'E_TEXT 1:9');
  assert.equal(lexical('"abc\n"'), 'E_TEXT 1:1');
  assert.equal(lexical('"a\\qb"'), 'E_TEXT 1:3');
  assert.equal(lexical('"\\u{D800}"'), 'E_TEXT 1:2');
  assert.equal(lexical('"\\u{110000}"'), 'E_TEXT 1:2');
  assert.equal(lexical(`"${'x'.repeat(limits.MAX_TEXT_LENGTH + 1)}"`), 'E_TEXT 1:1');
  assert.equal(value(`"${'\u{1F600}'.repeat(limits.MAX_TEXT_LENGTH)}"`).length, 2 * limits.MAX_TEXT_LENGTH);
});

test('other lexical errors', () => {
  assert.equal(lexical('let a = 1 ? 2'), 'E_CHAR 1:11');
  assert.equal(lexical('a ! b'), 'E_CHAR 1:3');
  assert.equal(lexical('a\rb'), 'E_CHAR 1:2');
  assert.equal(lexical('let a = 5 % 2'), 'E_CHAR 1:11');
  assert.equal(lexical(`let ${'n'.repeat(limits.MAX_NAME_LENGTH + 1)} = 1`), 'E_NAME 1:5');
  assert.equal(tokenize('n'.repeat(limits.MAX_NAME_LENGTH))[0].kind, 'name');
  assert.equal(lexical(' '.repeat(limits.MAX_SOURCE_LENGTH + 1)), 'E_SOURCE_SIZE 1:1');
  assert.throws(() => tokenize(null), TypeError);
});

test('TariffError', () => {
  const error = new TariffError('E_TYPE', 'no', { line: 3, column: 7, kind: 'op' });
  assert.equal(error.name, 'TariffError');
  assert.deepEqual([error.code, error.line, error.column, error.message], ['E_TYPE', 3, 7, 'no']);
  assert.equal('input' in error, false);
  const input = new TariffError('E_INPUT_MISSING', 'weight is required', null, { input: 'weight' });
  assert.deepEqual([input.line, input.column, input.input], [null, null, 'weight']);
  assert.equal(new TariffError('E_REQUIRE', 'no', { line: 1, column: 1 }, { reason: 'TOO_HEAVY' }).reason, 'TOO_HEAVY');
  assert.equal(placeOf(error), '3:7');
  assert.equal(placeOf(input), '-');
  assert.equal(stageOf('E_CHAR'), 'lexical');
  assert.equal(stageOf('E_DEPTH'), 'syntax');
  assert.equal(stageOf('E_BAND_ORDER'), 'static');
  assert.equal(stageOf('E_INPUT_UNKNOWN'), 'input');
  assert.equal(stageOf('E_NO_BAND'), 'runtime');
  assert.equal(stageOf('E_OTHER'), null);
  assert.equal(new Set(Object.values(CODES).flat()).size, Object.values(CODES).flat().length);
});

test('decimal: reading and writing', () => {
  assert.equal(shown(dec('2.50')), '2.50');
  assert.equal(shown(dec('-0.05')), '-0.05');
  assert.equal(shown(dec('-0.00')), '0.00');
  assert.equal(shown(normalize(dec('2.50'))), '2.5');
  assert.equal(shown(normalize(dec('3.000'))), '3');
  assert.equal(shown(normalize(dec('100'))), '100');
  assert.equal(shown(fromInteger(-12)), '-12');
  for (const text of ['', ' 1', '1.', '.5', '+1', '1e3', '1_0', '0x1', '--1', 12]) assert.equal(dec(text), null);
  assert.equal(dec('007.10').units, 710n);
  assert.throws(() => new Decimal(1, 0), TypeError);
  assert.throws(() => new Decimal(1n, -1), RangeError);
  assert.equal(Object.isFrozen(ONE), true);
});

test('decimal: arithmetic is exact', () => {
  assert.equal(shown(add(dec('0.1'), dec('0.2'))), '0.3');
  assert.equal(shown(subtract(dec('1'), dec('0.001'))), '0.999');
  assert.equal(shown(multiply(dec('1.25'), dec('0.004'))), '0.00500');
  assert.equal(shown(negate(dec('2.5'))), '-2.5');
  assert.equal(compare(dec('2.50'), dec('2.5')), 0);
  assert.equal(compare(dec('-1'), dec('0.5')), -1);
  assert.equal(compare(dec('10'), dec('9.999')), 1);
  assert.deepEqual([sign(dec('-0.1')), sign(ZERO), sign(dec('3'))], [-1, 0, 1]);
  assert.deepEqual([isWhole(dec('2.00')), isWhole(dec('2.01')), isWhole(dec('-7'))], [true, false, true]);
  assert.equal(shown(shift(dec('12.5'), -2)), '0.125');
  assert.equal(shown(shift(dec('12.5'), 3)), '12500');
});

test('decimal: quantize and divide round by the mode', () => {
  const q = (text, digits, mode) => shown(quantize(dec(text), digits, mode));
  assert.equal(q('2.5', 0), '3');
  assert.equal(q('-2.5', 0), '-3');
  assert.equal(q('2.5', 0, 'half-even'), '2');
  assert.equal(q('3.5', 0, 'half-even'), '4');
  assert.equal(q('2.5', 0, 'half-down'), '2');
  assert.equal(q('2.51', 0, 'half-down'), '3');
  assert.equal(q('-2.1', 0, 'floor'), '-3');
  assert.equal(q('-2.9', 0, 'ceiling'), '-2');
  assert.equal(q('2.9', 0, 'down'), '2');
  assert.equal(q('-2.1', 0, 'up'), '-3');
  assert.equal(q('1.005', 2), '1.01');
  assert.equal(q('1250', -2), '1300');
  assert.equal(q('1249.99', -2, 'floor'), '1200');
  assert.equal(q('2.5', 3), '2.500');
  assert.throws(() => quantize(dec('1'), 0, 'nearest'), RangeError);
  assert.equal(ROUNDING_MODES.length, 7);
  const d = (a, b, digits, mode) => shown(divide(dec(a), dec(b), digits, mode));
  assert.equal(d('1', '3', 4), '0.3333');
  assert.equal(d('2', '3', 4), '0.6667');
  assert.equal(d('-2', '3', 4), '-0.6667');
  assert.equal(d('1', '8', 2), '0.13');
  assert.equal(d('1', '8', 2, 'half-even'), '0.12');
  assert.equal(d('7', '-2', 0, 'floor'), '-4');
  assert.equal(d('7.5', '0.5', 0), '15');
  assert.throws(() => divide(ONE, ZERO, 2), RangeError);
});

test('the table of built-in functions', () => {
  assert.equal(signatureOf('round'), 'round(value: number, digits?: number): number');
  assert.equal(signatureOf('max'), 'max(first: number, second: number, ...: number): number');
  assert.equal(signatureOf('str'), 'str(value: scalar): text');
  assert.equal(signatureOf('sum'), 'sum(items: list of number): number');
  assert.equal(signatureOf('nope'), null);
  assert.equal(builtin('toString'), null);
  assert.equal(builtin('substr').optional, 1);
  assert.deepEqual(describeBuiltins().map((entry) => entry.name), Object.keys(BUILTINS).sort());
  assert.equal(Object.isFrozen(BUILTINS.abs.params), true);
});

test('statements are split at the newlines outside brackets', () => {
  const texts = (source) => statementsOf(tokenize(source)).map((statement) => statement.map((token) => token.text).join(' '));
  assert.deepEqual(texts('let a = 1\n\n# nothing\nlet b = 2'), ['let a = 1', 'let b = 2']);
  assert.deepEqual(texts('let a = max(\n  1,\n  2\n)\nlet b = [\n]'), ['let a = max ( 1 , 2 )', 'let b = [ ]']);
  assert.deepEqual(texts('let a = band w {\n upto 1: 2\n}\ncharge c = a'), ['let a = band w { upto 1 : 2 }', 'charge c = a']);
  assert.deepEqual(texts('let a = 1 +\n2'), ['let a = 1 +', '2']);
});

test('outline of a sheet', () => {
  const source = 'sheet "Demo"\ninput w: number\nlet r = band w {\n  upto 1: 2\n}\nrequire w > 0 else "NO"\ncharge c = w * r\n';
  assert.deepEqual(outline(source), {
    title: 'Demo',
    entries: [
      { kind: 'input', name: 'w', line: 2 },
      { kind: 'let', name: 'r', line: 3 },
      { kind: 'require', name: null, line: 6 },
      { kind: 'charge', name: 'c', line: 7 },
    ],
  });
  assert.deepEqual(outline('let = 3'), { title: null, entries: [{ kind: 'let', name: null, line: 1 }] });
  assert.throws(() => outline('let a = "x'), TariffError);
});

test('the sample sheets tokenise and their cases name them', () => {
  const sheets = readdirSync(samples).filter((name) => name.endsWith('.tariff'));
  assert.equal(sheets.length, 3);
  for (const name of sheets) {
    const { title, entries } = outline(readFileSync(`${samples}${name}`, 'utf8'));
    assert.equal(typeof title, 'string');
    assert.ok(entries.some((entry) => entry.kind === 'charge'), name);
  }
  const cases = JSON.parse(readFileSync(`${samples}cases.json`, 'utf8'));
  for (const item of cases) {
    assert.ok(sheets.includes(item.sheet));
    assert.ok(('result' in item) !== ('error' in item));
  }
});
