// Demurrage: storage charged per pallet and day once the free days are used up.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { parsePositive } from './decimal.mjs';
import { toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireCount, requireFilledList, requireRecord, requireWhole } from './validate.mjs';

/**
 * @typedef {object} Band
 * @property {number} fromDay     the first chargeable day the rate applies to; the first band starts at 1
 * @property {string} dailyRate   rate per pallet and day as decimal text, finer than the currency ('0.8525')
 *
 * @typedef {object} DemurrageSchedule
 * @property {number} freeDays    days in storage that are not charged
 * @property {Band[]} bands       ascending by fromDay; a band applies until the next one starts
 */

/**
 * The demurrage for a consignment.
 *
 * The chargeable days are the days in storage beyond the free days. They are numbered from 1, and each
 * is charged at the rate of the band it falls into, per pallet. The charge is the sum over all chargeable
 * days, added up without rounding and rounded half-up to the currency once.
 *
 * Throws ValidationError BAD_PLAN when the bands do not start at day 1 or do not ascend.
 *
 * @param {number} days       whole days in storage
 * @param {number} pallets    a whole number of at least 1
 * @param {DemurrageSchedule} schedule
 * @param {string} currency
 * @returns {{ chargeableDays: number, charge: string }}
 */
export function demurrage(days, pallets, schedule, currency) {
  const digits = currencyDigits(currency);
  requireWhole(days, 'days');
  requireCount(pallets, 'pallets');
  requireRecord(schedule, 'schedule');
  const freeDays = requireWhole(schedule.freeDays, 'free days');
  const bands = requireFilledList(schedule.bands, 'bands').map((band) => {
    requireRecord(band, 'band');
    return { fromDay: requireCount(band.fromDay, 'first day of a band'), dailyRate: parsePositive(band.dailyRate, 'daily rate') };
  });
  if (bands[0].fromDay !== 1 || bands.some((band, index) => index > 0 && band.fromDay <= bands[index - 1].fromDay)) {
    throw new ValidationError('BAD_PLAN', 'Bands must start at day 1 and ascend');
  }
  const chargeableDays = Math.max(0, days - freeDays);
  let value = 0;
  bands.forEach((band, index) => {
    const lastDay = index + 1 < bands.length ? bands[index + 1].fromDay - 1 : Infinity;
    const daysInBand = Math.max(0, Math.min(chargeableDays, lastDay) - band.fromDay + 1);
    value += daysInBand * pallets * band.dailyRate;
  });
  return { chargeableDays, charge: toText(roundTo(value, digits, 'half-up'), currency) };
}
