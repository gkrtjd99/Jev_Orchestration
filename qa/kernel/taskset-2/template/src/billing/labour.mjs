// Labour charged by time: repacking, relabelling, customs inspections attended.
import { currencyDigits } from './currencies.mjs';
import { toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireCount, requireRecord, requireWhole } from './validate.mjs';

/**
 * @typedef {object} LabourOptions
 * @property {number} [incrementMinutes]  time is billed in started increments of this many minutes, 15
 *                                        when left out
 * @property {number} [minimumMinutes]    the least time that is billed for a job, 0 when left out
 */

/**
 * The charge for a job by the time it took.
 *
 * The minutes worked are raised to the next full increment (a started increment counts), and to the
 * minimum when that is more. The charge is billed minutes / 60 x hourly rate, rounded half-up to the
 * currency.
 *
 * @param {number} minutes      whole minutes worked, not negative
 * @param {string} hourlyRate   an amount of the currency, not negative
 * @param {string} currency
 * @param {LabourOptions} [options]
 * @returns {{ billedMinutes: number, charge: string }}
 */
export function labourCharge(minutes, hourlyRate, currency, options = {}) {
  const digits = currencyDigits(currency);
  requireWhole(minutes, 'minutes');
  const rate = toPositiveNumber(hourlyRate, currency, 'hourly rate');
  requireRecord(options, 'options');
  const increment = options.incrementMinutes === undefined ? 15 : requireCount(options.incrementMinutes, 'increment');
  const minimum = options.minimumMinutes === undefined ? 0 : requireWhole(options.minimumMinutes, 'minimum');
  const billedMinutes = Math.max(Math.ceil(minutes / increment) * increment, minimum);
  return { billedMinutes, charge: toText(roundTo((billedMinutes / 60) * rate, digits, 'half-up'), currency) };
}
