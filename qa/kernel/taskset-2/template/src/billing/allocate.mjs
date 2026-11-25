// Dividing an amount into parts that add up to it again, to the last minor unit.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { parseDecimal } from './decimal.mjs';
import { toNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireCount, requireFilledList } from './validate.mjs';

/**
 * Hands out `units` extra units among shares that were rounded down (largest remainder method).
 * The units go, one each, to the shares that lost the largest fraction to the rounding; where two shares
 * lost the same fraction, the one listed first is served first.
 *
 * @param {number[]} exact    what each share would be without rounding, in units
 * @param {number[]} floored  the same shares rounded down to whole units
 * @param {number} units      how many units are still to be handed out
 * @returns {number[]} the shares in whole units; they add up to the sum of `floored` plus `units`
 */
export function largestRemainder(exact, floored, units) {
  const shares = [...floored];
  const order = exact
    .map((value, index) => ({ index, lost: value - floored[index] }))
    .sort((a, b) => b.lost - a.lost || a.index - b.index);
  let left = units;
  for (const { index } of order) {
    if (left <= 0) break;
    shares[index] += 1;
    left -= 1;
  }
  return shares;
}

/**
 * Divides an amount in proportion to weights. The shares always add up to the amount exactly.
 *
 * Every share is its proportional part rounded down to the minor unit; the minor units that are then
 * missing are handed out by largestRemainder. A negative amount is divided as its magnitude and the
 * shares are negated, so a credit mirrors the charge it reverses.
 *
 * Throws ValidationError BAD_WEIGHTS when there is no weight, a weight is negative or all weights are zero.
 *
 * @param {string} amount
 * @param {string[]} weights  decimal text, for example ['1', '2.5', '0']
 * @param {string} currency
 * @returns {string[]} one amount per weight, in the order of the weights
 */
export function allocate(amount, weights, currency) {
  const digits = currencyDigits(currency);
  const total = toNumber(amount, currency);
  if (!Array.isArray(weights) || weights.length === 0) throw new ValidationError('BAD_WEIGHTS', 'At least one weight is needed');
  const parsed = weights.map((weight) => parseDecimal(weight, 'weight'));
  const weightSum = parsed.reduce((sum, weight) => sum + weight, 0);
  if (parsed.some((weight) => weight < 0) || weightSum <= 0) {
    throw new ValidationError('BAD_WEIGHTS', 'Weights must not be negative and must not all be zero');
  }
  const factor = 10 ** digits;
  const sign = total < 0 ? -1 : 1;
  const magnitude = Math.abs(total) * factor;
  const exact = parsed.map((weight) => (magnitude * weight) / weightSum);
  const floored = exact.map((value) => roundTo(value, 0, 'down'));
  const missing = Math.round(magnitude - floored.reduce((sum, value) => sum + value, 0));
  return largestRemainder(exact, floored, missing).map((units) => toText((sign * units) / factor, currency));
}

/**
 * Divides an amount into `parts` equal parts. When it does not divide evenly the earlier parts are one
 * minor unit larger (in magnitude) than the later ones.
 *
 * @param {string} amount
 * @param {number} parts  a whole number of at least 1
 * @param {string} currency
 * @returns {string[]}
 */
export function splitEvenly(amount, parts, currency) {
  requireCount(parts, 'parts');
  return allocate(amount, Array.from({ length: parts }, () => '1'), currency);
}

/** Checks that amounts are a filled list (shared by the callers that allocate over amounts). */
export function requireAmounts(amounts) {
  return requireFilledList(amounts, 'amounts');
}
