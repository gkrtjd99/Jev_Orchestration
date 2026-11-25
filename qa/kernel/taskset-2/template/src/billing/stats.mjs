// Figures for the monthly finance report.
import { currencyDigits } from './currencies.mjs';
import { fixedDecimal } from './decimal.mjs';
import { toNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireFilledList } from './validate.mjs';

/**
 * The mean of a list of amounts: their sum divided by their number, rounded half-even to the currency.
 * Throws ValidationError BAD_LIST for an empty list.
 * @param {string[]} amounts
 * @param {string} currency
 * @returns {string}
 */
export function averageAmount(amounts, currency) {
  const digits = currencyDigits(currency);
  const values = requireFilledList(amounts, 'amounts').map((amount) => toNumber(amount, currency));
  const total = values.reduce((sum, value) => sum + value, 0);
  return toText(roundTo(total / values.length, digits, 'half-even'), currency);
}

/**
 * The median of a list of amounts: the middle one when they are put in order. An even number of amounts
 * has two middle ones; the median is then their mean, rounded half-up to the currency.
 * Throws ValidationError BAD_LIST for an empty list.
 * @param {string[]} amounts
 * @param {string} currency
 * @returns {string}
 */
export function medianAmount(amounts, currency) {
  const digits = currencyDigits(currency);
  const values = requireFilledList(amounts, 'amounts').map((amount) => toNumber(amount, currency)).sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  if (values.length % 2 === 1) return toText(values[middle], currency);
  return toText(roundTo((values[middle - 1] + values[middle]) / 2, digits, 'half-up'), currency);
}

/**
 * By how many percent an amount changed against the amount of the period before:
 * (current - previous) / |previous| x 100, with two decimals, rounded half-up ('12.50', '-3.33', '0.00').
 * @param {string} previous
 * @param {string} current
 * @param {string} currency
 * @returns {string | null} null when the previous amount is zero (there is nothing to compare with)
 */
export function percentChange(previous, current, currency) {
  const before = toNumber(previous, currency);
  const now = toNumber(current, currency);
  if (before === 0) return null;
  return fixedDecimal(((now - before) / Math.abs(before)) * 100, 2);
}
