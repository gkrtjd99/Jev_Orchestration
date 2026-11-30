// Paying an invoice in instalments.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { parsePercent } from './decimal.mjs';
import { toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireCount, requireRecord } from './validate.mjs';

/**
 * @typedef {object} PlanOptions
 * @property {'first' | 'last'} [remainder]  which instalment carries what does not divide evenly,
 *                                           `first` when left out
 * @property {string} [depositPercent]       percentage of the total that is paid up front
 */

/**
 * Splits a total into a deposit and `count` instalments.
 *
 * The deposit is the given percentage of the total, rounded half-up to the currency (no deposit: zero).
 * What is left after the deposit is divided by the number of instalments and rounded down to the minor
 * unit; every instalment is that amount, and the minor units that are then missing are all added to the
 * first or to the last instalment. Deposit and instalments add up to the total.
 *
 * Throws ValidationError BAD_OPTION for another `remainder`.
 *
 * @param {string} total     not negative
 * @param {number} count     a whole number of at least 1
 * @param {string} currency
 * @param {PlanOptions} [options]
 * @returns {{ deposit: string, installments: string[] }}
 */
export function installmentPlan(total, count, currency, options = {}) {
  const digits = currencyDigits(currency);
  const value = toPositiveNumber(total, currency, 'total');
  requireCount(count, 'count');
  requireRecord(options, 'options');
  const remainder = options.remainder ?? 'first';
  if (remainder !== 'first' && remainder !== 'last') throw new ValidationError('BAD_OPTION', `Unknown remainder option: ${String(remainder)}`);
  const deposit = options.depositPercent === undefined
    ? 0
    : roundTo((value * parsePercent(options.depositPercent, 'deposit')) / 100, digits, 'half-up');
  const financed = value - deposit;
  const each = roundTo(financed / count, digits, 'down');
  const amounts = Array.from({ length: count }, () => each);
  amounts[remainder === 'first' ? 0 : count - 1] += financed - each * count;
  return { deposit: toText(deposit, currency), installments: amounts.map((amount) => toText(amount, currency)) };
}
