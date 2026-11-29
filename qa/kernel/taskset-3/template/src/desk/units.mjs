// Amounts of money and weights as the desk keys them in and prints them.
//
// Inside the subsystem money is a whole number of minor units (cents) and weight a whole number of grams.
// Operators type decimal text; nothing here ever goes through a float, and nothing depends on the locale
// of the machine.
import { ValidationError } from '../util/errors.mjs';

const AMOUNT = /^(0|[1-9]\d{0,6})(\.\d{1,2})?$/;
const WEIGHT = /^(0|[1-9]\d{0,2})(\.\d{1,3})?$/;

/** Heaviest parcel the desk takes in, in grams. */
export const MAX_WEIGHT_GRAMS = 70000;

function fraction(text, places) {
  return Number((text ?? '.').slice(1).padEnd(places, '0'));
}

/**
 * An amount as keyed in at the desk: decimal text with at most two decimals, no sign, no exponent, no
 * thousands separator. Text only: a number is refused, because 0.1 + 0.2 has been keyed in before.
 * Blanks around the text are ignored. Zero is not an amount.
 *
 * @param {unknown} value
 * @returns {number} minor units, always greater than zero
 */
export function parseAmount(value) {
  if (typeof value !== 'string') throw new ValidationError('INVALID_AMOUNT', 'an amount is decimal text such as "12.50"');
  const match = AMOUNT.exec(value.trim());
  if (!match) throw new ValidationError('INVALID_AMOUNT', `not an amount: ${value}`);
  const minor = Number(match[1]) * 100 + fraction(match[2], 2);
  if (minor === 0) throw new ValidationError('INVALID_AMOUNT', 'an amount is greater than zero');
  return minor;
}

/**
 * Minor units as text with exactly two decimals: 1250 is "12.50", 5 is "0.05", -300 is "-3.00".
 *
 * @param {number} minor
 * @returns {string}
 */
export function formatAmount(minor) {
  const digits = String(Math.abs(minor)).padStart(3, '0');
  return `${minor < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/**
 * A weight in kilograms as keyed in from the scale: decimal text with at most three decimals.
 *
 * @param {unknown} value
 * @returns {number} grams, greater than zero and at most MAX_WEIGHT_GRAMS
 */
export function parseWeight(value) {
  if (typeof value !== 'string') throw new ValidationError('INVALID_WEIGHT', 'a weight is decimal text such as "1.250"');
  const match = WEIGHT.exec(value.trim());
  if (!match) throw new ValidationError('INVALID_WEIGHT', `not a weight: ${value}`);
  const grams = Number(match[1]) * 1000 + fraction(match[2], 3);
  if (grams === 0 || grams > MAX_WEIGHT_GRAMS) throw new ValidationError('INVALID_WEIGHT', `weight out of range: ${value}`);
  return grams;
}

/**
 * Grams as kilogram text with exactly three decimals: 1250 is "1.250".
 *
 * @param {number} grams
 * @returns {string}
 */
export function formatWeight(grams) {
  const digits = String(grams).padStart(4, '0');
  return `${digits.slice(0, -3)}.${digits.slice(-3)}`;
}
