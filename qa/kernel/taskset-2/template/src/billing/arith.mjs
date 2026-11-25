// Arithmetic on amounts of one currency.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { parseDecimal } from './decimal.mjs';
import { toNumber, toText } from './money.mjs';
import { requireMode, roundTo } from './rounding.mjs';
import { requireFilledList, requireList } from './validate.mjs';

/** a + b. */
export function addAmounts(a, b, currency) {
  return toText(toNumber(a, currency) + toNumber(b, currency), currency);
}

/** a - b. */
export function subtractAmounts(a, b, currency) {
  return toText(toNumber(a, currency) - toNumber(b, currency), currency);
}

/** The sum of a list of amounts; the sum of an empty list is zero. */
export function sumAmounts(amounts, currency) {
  let total = 0;
  for (const amount of requireList(amounts, 'amounts')) total += toNumber(amount, currency);
  return toText(total, currency);
}

/** The amount with the opposite sign. */
export function negateAmount(amount, currency) {
  return toText(-toNumber(amount, currency), currency);
}

/**
 * Compares two amounts.
 * @returns {-1 | 0 | 1} -1 when a is the smaller amount, 1 when it is the larger one, 0 when they are equal
 */
export function compareAmounts(a, b, currency) {
  const left = toNumber(a, currency);
  const right = toNumber(b, currency);
  return left < right ? -1 : left > right ? 1 : 0;
}

/** The smallest amount of a list. Throws ValidationError BAD_LIST for an empty list. */
export function minAmount(amounts, currency) {
  const values = requireFilledList(amounts, 'amounts').map((amount) => toNumber(amount, currency));
  return toText(Math.min(...values), currency);
}

/** The largest amount of a list. Throws ValidationError BAD_LIST for an empty list. */
export function maxAmount(amounts, currency) {
  const values = requireFilledList(amounts, 'amounts').map((amount) => toNumber(amount, currency));
  return toText(Math.max(...values), currency);
}

/** The amount without its sign. */
export function absAmount(amount, currency) {
  return toText(Math.abs(toNumber(amount, currency)), currency);
}

/**
 * Rounds a decimal with any number of decimals to an amount of the currency.
 * @param {string} value     decimal text, for example '2.675'
 * @param {string} currency
 * @param {string} [mode]    one of ROUNDING_MODES, half-up when left out
 */
export function roundAmount(value, currency, mode = 'half-up') {
  const digits = currencyDigits(currency);
  requireMode(mode);
  return toText(roundTo(parseDecimal(value, 'value'), digits, mode), currency);
}

/**
 * amount x factor, rounded once to the currency in the given mode.
 * @param {string} amount
 * @param {string} factor    decimal text with any number of decimals; may be negative
 * @param {string} currency
 * @param {string} [mode]    one of ROUNDING_MODES, half-up when left out
 */
export function multiplyAmount(amount, factor, currency, mode = 'half-up') {
  const digits = currencyDigits(currency);
  requireMode(mode);
  const product = toNumber(amount, currency) * parseDecimal(factor, 'factor');
  return toText(roundTo(product, digits, mode), currency);
}

/**
 * amount / divisor, rounded once to the currency in the given mode.
 * Throws ValidationError DIVISION_BY_ZERO when the divisor is zero.
 * @param {string} amount
 * @param {string} divisor   decimal text with any number of decimals; may be negative
 * @param {string} currency
 * @param {string} [mode]    one of ROUNDING_MODES, half-up when left out
 */
export function divideAmount(amount, divisor, currency, mode = 'half-up') {
  const digits = currencyDigits(currency);
  requireMode(mode);
  const value = toNumber(amount, currency);
  const by = parseDecimal(divisor, 'divisor');
  if (by === 0) throw new ValidationError('DIVISION_BY_ZERO', 'Cannot divide an amount by zero');
  return toText(roundTo(value / by, digits, mode), currency);
}
