// Exact decimal numbers for the tariff sheet language: an integer count of units of 10^-scale.
// Nothing here knows the limits of the language (limits.mjs) or its rounding rules (docs/SPEC.md section 6);
// this is plain arithmetic. Values are immutable; every function returns a new one.

/** How a result that falls between two representable neighbours is settled. */
export const ROUNDING_MODES = Object.freeze(['half-up', 'half-even', 'half-down', 'up', 'down', 'ceiling', 'floor']);

export class Decimal {
  /**
   * @param {bigint} units  the value multiplied by 10^scale
   * @param {number} scale  number of decimals carried, a whole number of 0 or more
   */
  constructor(units, scale) {
    if (typeof units !== 'bigint') throw new TypeError('units must be a bigint');
    if (!Number.isInteger(scale) || scale < 0) throw new RangeError('scale must be a whole number of 0 or more');
    this.units = units;
    this.scale = scale;
    Object.freeze(this);
  }
}

const pow10 = (exponent) => 10n ** BigInt(exponent);
const abs = (value) => (value < 0n ? -value : value);

export const ZERO = new Decimal(0n, 0);
export const ONE = new Decimal(1n, 0);

/** A whole number as a decimal. */
export const fromInteger = (value) => new Decimal(BigInt(value), 0);

const PLAIN = /^(-?)([0-9]+)(?:\.([0-9]+))?$/;

/**
 * Reads plain decimal notation: an optional minus sign, digits, optionally a point and more digits. No
 * exponent, no sign other than the minus, no spaces, no digit separators. The scale of the result is the
 * number of digits written after the point ("2.50" has scale 2).
 * @returns {Decimal | null} null when the text is not in that notation; the number of digits is not limited here
 */
export function parseDecimal(text) {
  if (typeof text !== 'string') return null;
  const match = PLAIN.exec(text);
  if (!match) return null;
  const [, minus, whole, fraction = ''] = match;
  const units = BigInt(whole + fraction);
  return new Decimal(minus ? -units : units, fraction.length);
}

/** Both values brought to the larger of the two scales. */
function aligned(a, b) {
  if (a.scale === b.scale) return [a.units, b.units, a.scale];
  return a.scale > b.scale
    ? [a.units, b.units * pow10(a.scale - b.scale), a.scale]
    : [a.units * pow10(b.scale - a.scale), b.units, b.scale];
}

/** a + b, exact. */
export function add(a, b) {
  const [x, y, scale] = aligned(a, b);
  return new Decimal(x + y, scale);
}

/** a - b, exact. */
export function subtract(a, b) {
  const [x, y, scale] = aligned(a, b);
  return new Decimal(x - y, scale);
}

/** a * b, exact: the scale of the product is the sum of the scales and is not cut back. */
export const multiply = (a, b) => new Decimal(a.units * b.units, a.scale + b.scale);

/** -a. */
export const negate = (a) => new Decimal(-a.units, a.scale);

/** -1, 0 or 1 as a is smaller than, equal to or greater than b. The scales do not matter: 2.50 equals 2.5. */
export function compare(a, b) {
  const [x, y] = aligned(a, b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** -1, 0 or 1. */
export const sign = (a) => (a.units < 0n ? -1 : a.units > 0n ? 1 : 0);

/** Whether the value has no fractional part, whatever its scale (2.00 is whole). */
export const isWhole = (a) => a.units % pow10(a.scale) === 0n;

/**
 * numerator / denominator as a whole number, settled by the mode when it does not divide evenly.
 * The denominator must be positive.
 */
function divideRounded(numerator, denominator, mode) {
  const quotient = numerator / denominator; // BigInt division cuts toward zero
  const remainder = numerator - quotient * denominator;
  if (remainder === 0n) return quotient;
  const away = numerator < 0n ? quotient - 1n : quotient + 1n;
  const twice = 2n * abs(remainder);
  switch (mode) {
    case 'down': return quotient;
    case 'up': return away;
    case 'floor': return numerator < 0n ? away : quotient;
    case 'ceiling': return numerator < 0n ? quotient : away;
    case 'half-up': return twice >= denominator ? away : quotient;
    case 'half-down': return twice > denominator ? away : quotient;
    case 'half-even':
      if (twice !== denominator) return twice > denominator ? away : quotient;
      return quotient % 2n === 0n ? quotient : away;
    default: throw new RangeError(`unknown rounding mode ${mode}`);
  }
}

/**
 * The value at exactly `digits` decimals.
 * With more decimals than the value has, zeros are appended. With fewer, the value is rounded by the mode:
 *   half-up    to the nearest neighbour, a tie away from zero   (2.5 -> 3, -2.5 -> -3)
 *   half-even  to the nearest neighbour, a tie to the even one  (2.5 -> 2, 3.5 -> 4)
 *   half-down  to the nearest neighbour, a tie toward zero
 *   up / down  away from zero / toward zero
 *   ceiling / floor  toward plus infinity / toward minus infinity
 * A negative `digits` rounds left of the point (-2 gives a multiple of 100); the result then has scale 0.
 * @param {Decimal} a
 * @param {number} digits  a whole number
 * @param {string} [mode]  one of ROUNDING_MODES; 'half-up' when omitted
 */
export function quantize(a, digits, mode = 'half-up') {
  if (!Number.isInteger(digits)) throw new RangeError('digits must be a whole number');
  if (!ROUNDING_MODES.includes(mode)) throw new RangeError(`unknown rounding mode ${mode}`);
  if (digits >= a.scale) return new Decimal(a.units * pow10(digits - a.scale), digits);
  const rounded = divideRounded(a.units, pow10(a.scale - digits), mode);
  return digits >= 0 ? new Decimal(rounded, digits) : new Decimal(rounded * pow10(-digits), 0);
}

/**
 * a / b at exactly `digits` decimals, the last one settled by the mode (see quantize). The quotient is
 * rounded once, from its exact value.
 * @param {Decimal} a
 * @param {Decimal} b       a RangeError when it is zero
 * @param {number} digits   a whole number of 0 or more
 * @param {string} [mode]   one of ROUNDING_MODES; 'half-up' when omitted
 */
export function divide(a, b, digits, mode = 'half-up') {
  if (b.units === 0n) throw new RangeError('division by zero');
  if (!Number.isInteger(digits) || digits < 0) throw new RangeError('digits must be a whole number of 0 or more');
  if (!ROUNDING_MODES.includes(mode)) throw new RangeError(`unknown rounding mode ${mode}`);
  let numerator = a.units * pow10(b.scale + digits);
  let denominator = b.units * pow10(a.scale);
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  return new Decimal(divideRounded(numerator, denominator, mode), digits);
}

/** The value multiplied by 10^places, exact; places may be negative. */
export function shift(a, places) {
  if (!Number.isInteger(places)) throw new RangeError('places must be a whole number');
  const scale = a.scale - places;
  return scale >= 0 ? new Decimal(a.units, scale) : new Decimal(a.units * pow10(-scale), 0);
}

/** The same value without trailing zeros after the point: 2.50 becomes 2.5 and 3.000 becomes 3. */
export function normalize(a) {
  let { units, scale } = a;
  while (scale > 0 && units % 10n === 0n) { units /= 10n; scale -= 1; }
  return scale === a.scale ? a : new Decimal(units, scale);
}

/**
 * Plain notation with exactly `scale` decimals: 2.50 stays "2.50", a whole number at scale 0 has no point.
 * Zero never carries a sign.
 */
export function format(a) {
  const digits = abs(a.units).toString().padStart(a.scale + 1, '0');
  const text = a.scale === 0 ? digits : `${digits.slice(0, -a.scale)}.${digits.slice(-a.scale)}`;
  return a.units < 0n ? `-${text}` : text;
}
