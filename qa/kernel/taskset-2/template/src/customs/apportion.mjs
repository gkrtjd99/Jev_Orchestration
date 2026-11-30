// Splitting one amount over several lines so that the parts add up to the amount again.
// The method is described in docs/valuation.md, "Apportionment".
import { ValidationError } from '../util/errors.mjs';
import { exact, fromInteger, isZero, minus, ONE, over, plus, times, toText, ZERO } from './exact.mjs';
import { digitsOf, moneyValue } from './money.mjs';

/**
 * Splits `total` in proportion to `weights`.
 * @param {string} total      an amount of `currency`
 * @param {string[]} weights  one decimal text per part; a part with weight zero receives nothing
 * @param {string} currency
 * @returns {string[]} one amount per weight, in the same order; together they are exactly `total`
 * @throws {ValidationError} NOTHING_TO_APPORTION when an amount above zero meets weights that are all zero
 */
export function apportion(total, weights, currency) {
  const digits = digitsOf(currency);
  const unit = over(ONE, fromInteger(10 ** digits));
  const amount = moneyValue(total, currency);
  const values = weights.map((weight) => exact(weight));
  const weightSum = values.reduce((sum, value) => plus(sum, value), ZERO);
  if (isZero(weightSum)) {
    if (!isZero(amount)) throw new ValidationError('NOTHING_TO_APPORTION', 'every weight is zero');
    return values.map(() => toText(ZERO, digits));
  }
  // Whole minor units first, then what is left over, one unit at a time.
  const parts = values.map((value, index) => {
    const share = over(times(amount, value), weightSum);
    const whole = exact(toText(share, digits, 'down'));
    return { index, whole };
  });
  const handedOut = parts.reduce((sum, part) => plus(sum, part.whole), ZERO);
  let left = Number(toText(over(minus(amount, handedOut), unit), 0));
  for (const part of parts) {
    if (left === 0) break;
    part.whole = plus(part.whole, unit);
    left -= 1;
  }
  return parts.map((part) => toText(part.whole, digits));
}
