// Charging for part of a billing period.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { daysBetween } from './dates.mjs';
import { toNumber, toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireCount, requireRecord, requireWhole } from './validate.mjs';

/** amount x used / total as a number, rounded half-even to the currency. */
function prorated(value, usedDays, totalDays, digits) {
  return roundTo((value * usedDays) / totalDays, digits, 'half-even');
}

/**
 * The part of a period price that falls on `usedDays` of the `totalDays` of the period, rounded half-even
 * (prorated amounts are many and small; half-even keeps them from drifting in one direction).
 *
 * Throws ValidationError BAD_COUNT when the days are not whole numbers, the period has no days or more
 * days are used than the period has.
 *
 * @param {string} amount     the price of the whole period
 * @param {number} usedDays   0 to totalDays
 * @param {number} totalDays  at least 1
 * @param {string} currency
 * @returns {string}
 */
export function prorate(amount, usedDays, totalDays, currency) {
  const digits = currencyDigits(currency);
  const value = toNumber(amount, currency);
  requireWhole(usedDays, 'used days');
  requireCount(totalDays, 'total days');
  if (usedDays > totalDays) throw new ValidationError('BAD_COUNT', 'More days used than the period has');
  return toText(prorated(value, usedDays, totalDays, digits), currency);
}

/**
 * @typedef {object} PlanChange
 * @property {string} oldPrice     price of the plan that ends, for the whole period
 * @property {string} newPrice     price of the plan that starts, for the whole period
 * @property {string} periodStart  first day of the period
 * @property {string} periodEnd    the day after the last day of the period
 * @property {string} changeDate   first day on the new plan; from periodStart to periodEnd
 */

/**
 * What a change of plan in the middle of a period costs.
 *
 * The days from the change date to the end of the period are credited at the old price and charged at
 * the new price. Credit and charge are prorated and rounded separately (each appears on the invoice as
 * its own line); the amount due is the charge minus the credit and may be negative.
 *
 * Throws ValidationError BAD_DATE when the period is empty or the change date is outside of it.
 *
 * @param {PlanChange} change
 * @param {string} currency
 * @returns {{ totalDays: number, remainingDays: number, credit: string, charge: string, due: string }}
 */
export function planChange(change, currency) {
  requireRecord(change, 'plan change');
  const digits = currencyDigits(currency);
  const oldPrice = toPositiveNumber(change.oldPrice, currency, 'old price');
  const newPrice = toPositiveNumber(change.newPrice, currency, 'new price');
  const totalDays = daysBetween(change.periodStart, change.periodEnd);
  const remainingDays = daysBetween(change.changeDate, change.periodEnd);
  if (totalDays < 1 || remainingDays < 0 || remainingDays > totalDays) {
    throw new ValidationError('BAD_DATE', 'The change date must lie in a period of at least one day');
  }
  const credit = prorated(oldPrice, remainingDays, totalDays, digits);
  const charge = prorated(newPrice, remainingDays, totalDays, digits);
  return {
    totalDays,
    remainingDays,
    credit: toText(credit, currency),
    charge: toText(charge, currency),
    due: toText(charge - credit, currency),
  };
}
