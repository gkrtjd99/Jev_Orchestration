// Exact arithmetic for the customs subsystem.
//
// Every figure that enters the subsystem is a decimal text ("1250", "0.45359237"). Inside, figures are exact
// fractions of two BigInts, so nothing is lost between the first multiplication and the one place where a
// result is rounded. Binary floating point is never used for money, weights or rates.
import { ValidationError } from '../util/errors.mjs';

const DECIMAL = /^\d+(\.\d+)?$/;
const MODES = new Set(['half-up', 'down', 'up']);

/** True when `text` is a decimal text: digits, optionally a point and more digits. No sign, exponent or spaces. */
export const isDecimal = (text) => typeof text === 'string' && DECIMAL.test(text);

const gcd = (a, b) => {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
};

/** A fraction in lowest terms with a positive denominator. */
function fraction(n, d) {
  if (d === 0n) throw new ValidationError('DIVISION_BY_ZERO', 'division by zero');
  const sign = d < 0n ? -1n : 1n;
  const divisor = gcd(n, d) || 1n;
  return { n: (sign * n) / divisor, d: (sign * d) / divisor };
}

/**
 * The exact value of a decimal text.
 * @param {string} text
 * @throws {ValidationError} INVALID_DECIMAL when `text` is not a decimal text
 */
export function exact(text) {
  if (!isDecimal(text)) throw new ValidationError('INVALID_DECIMAL', `not a decimal text: ${String(text)}`);
  const [whole, digits = ''] = text.split('.');
  return fraction(BigInt(whole + digits), 10n ** BigInt(digits.length));
}

/** The exact value of a whole number given as a number or BigInt. */
export function fromInteger(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) {
    throw new ValidationError('INVALID_DECIMAL', `not a whole number: ${String(value)}`);
  }
  return fraction(BigInt(value), 1n);
}

export const ZERO = fromInteger(0);
export const ONE = fromInteger(1);
export const HUNDRED = fromInteger(100);

export const plus = (a, b) => fraction(a.n * b.d + b.n * a.d, a.d * b.d);
export const minus = (a, b) => fraction(a.n * b.d - b.n * a.d, a.d * b.d);
export const times = (a, b) => fraction(a.n * b.n, a.d * b.d);

/** a ÷ b. @throws {ValidationError} DIVISION_BY_ZERO */
export const over = (a, b) => fraction(a.n * b.d, a.d * b.n);

/** -1, 0 or 1 as `a` is less than, equal to or greater than `b`. */
export function order(a, b) {
  const left = a.n * b.d;
  const right = b.n * a.d;
  return left < right ? -1 : left > right ? 1 : 0;
}

export const isZero = (value) => value.n === 0n;
export const isNegative = (value) => value.n < 0n;
export const smaller = (a, b) => (order(a, b) <= 0 ? a : b);
export const larger = (a, b) => (order(a, b) >= 0 ? a : b);

/** `percent` per cent of `value`, exactly. */
export const percentOf = (value, percent) => over(times(value, percent), HUNDRED);

/**
 * A value as a text with exactly `digits` decimals.
 *
 * Modes: `half-up` rounds to the nearest and a tie away from zero, `down` drops what is left over,
 * `up` raises anything left over to the next unit.
 * @param {{n: bigint, d: bigint}} value
 * @param {number} digits  number of decimals, 0 or more
 * @param {'half-up'|'down'|'up'} [mode]
 */
export function toText(value, digits, mode = 'half-up') {
  if (!MODES.has(mode)) throw new ValidationError('UNKNOWN_ROUNDING', `unknown rounding mode: ${String(mode)}`);
  if (!Number.isInteger(digits) || digits < 0) throw new ValidationError('INVALID_DIGITS', `bad number of decimals: ${String(digits)}`);
  const negative = value.n < 0n;
  const scaled = (negative ? -value.n : value.n) * 10n ** BigInt(digits);
  let units = scaled / value.d;
  const rest = scaled % value.d;
  if (rest !== 0n && (mode === 'up' || (mode === 'half-up' && 2n * rest >= value.d))) units += 1n;
  const body = units.toString().padStart(digits + 1, '0');
  const text = digits === 0 ? body : `${body.slice(0, -digits)}.${body.slice(-digits)}`;
  return negative && units !== 0n ? `-${text}` : text;
}

/**
 * A value as the shortest decimal text that is exactly equal to it ("12.5", "3", "0.001").
 * @throws {ValidationError} NOT_TERMINATING when the value has no finite decimal expansion
 */
export function toPlain(value) {
  let digits = 0;
  while ((10n ** BigInt(digits)) % value.d !== 0n) {
    digits += 1;
    if (digits > 60) throw new ValidationError('NOT_TERMINATING', 'the value has no finite decimal expansion');
  }
  return toText(value, digits, 'down');
}

/** The sum of decimal texts as the shortest exact decimal text. */
export const sumPlain = (texts) => toPlain(texts.reduce((total, text) => plus(total, exact(text)), ZERO));

/** Compares two decimal texts by value. */
export const compareDecimal = (a, b) => order(exact(a), exact(b));
