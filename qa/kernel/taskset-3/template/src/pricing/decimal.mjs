// Exact decimal arithmetic for the pricing subsystem.
//
// Money, weights, dimensions, rates and percentages arrive as decimal text ('12.50', '0.35') and are
// calculated with here: binary floating point is not precise enough for an invoice. A decimal is an
// immutable pair { units, scale } that stands for units / 10^scale, where `units` is a BigInt.
import { ValidationError } from '../util/errors.mjs';

const DECIMAL_TEXT = /^-?\d+(?:\.\d+)?$/;
const pow10 = (exponent) => 10n ** BigInt(exponent);
const make = (units, scale) => Object.freeze({ units, scale });

export const ZERO = make(0n, 0);

/** Parses decimal text ('12', '-0.125'). Anything else throws ValidationError with the given code. */
export function dec(text, code = 'INVALID_NUMBER') {
  if (typeof text !== 'string' || !DECIMAL_TEXT.test(text)) {
    throw new ValidationError(code, `Not a decimal number: ${String(text)}`);
  }
  const negative = text.startsWith('-');
  const [whole, fraction = ''] = (negative ? text.slice(1) : text).split('.');
  const units = BigInt(whole + fraction);
  return make(negative ? -units : units, fraction.length);
}

/** A whole number (Number or BigInt) as a decimal. */
export const fromInteger = (value) => make(BigInt(value), 0);

// Both operands at the larger of the two scales.
function aligned(a, b) {
  const scale = Math.max(a.scale, b.scale);
  return [a.units * pow10(scale - a.scale), b.units * pow10(scale - b.scale), scale];
}

export function add(a, b) {
  const [x, y, scale] = aligned(a, b);
  return make(x + y, scale);
}

export function sub(a, b) {
  const [x, y, scale] = aligned(a, b);
  return make(x - y, scale);
}

export const mul = (a, b) => make(a.units * b.units, a.scale + b.scale);

export const neg = (a) => make(-a.units, a.scale);

/** -1, 0 or 1 as a is less than, equal to or greater than b. */
export function cmp(a, b) {
  const [x, y] = aligned(a, b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export const isZero = (a) => a.units === 0n;
export const isNegative = (a) => a.units < 0n;
export const max = (a, b) => (cmp(a, b) >= 0 ? a : b);
export const sum = (values) => values.reduce(add, ZERO);

/** Rounds to `places` decimals. Ties go away from zero: 0.125 -> 0.13 and -0.125 -> -0.13. */
export function roundTo(value, places) {
  if (value.scale <= places) return make(value.units * pow10(places - value.scale), places);
  const divisor = pow10(value.scale - places);
  const shifted = value.units + divisor / 2n;
  // BigInt division truncates toward zero, so the quotient of a negative number is one too high.
  const quotient = shifted / divisor;
  return make(shifted % divisor < 0n ? quotient - 1n : quotient, places);
}

// A percentage as the fraction it stands for.
const FRACTION_PLACES = 4;
const asFraction = (percent) => roundTo(make(percent.units, percent.scale + 2), FRACTION_PLACES);

/** `percent` % of `amount`. The result is not rounded. */
export function percentOf(amount, percent) {
  return mul(amount, asFraction(percent));
}

/**
 * Text form of a decimal. With `places`: exactly that many decimals, and the value must not need more
 * (round first). Without: the shortest exact form, '12.50' -> '12.5' and '13.000' -> '13'.
 */
export function toText(value, places) {
  let { units, scale } = value;
  if (places === undefined) {
    while (scale > 0 && units % 10n === 0n) { units /= 10n; scale -= 1; }
  } else {
    if (scale > places) {
      const divisor = pow10(scale - places);
      if (units % divisor !== 0n) throw new RangeError(`${toText(value)} does not fit ${places} decimals`);
      units /= divisor;
    } else {
      units *= pow10(places - scale);
    }
    scale = places;
  }
  const sign = units < 0n ? '-' : '';
  const digits = String(units < 0n ? -units : units).padStart(scale + 1, '0');
  return scale === 0 ? sign + digits : `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}
