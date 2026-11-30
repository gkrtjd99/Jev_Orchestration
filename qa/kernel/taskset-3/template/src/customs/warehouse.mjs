// Storage of goods in the bonded warehouse until they are released.
//
// schedule.storage = { freeDays, ratePer100KgWeek }
// The rules are in docs/after-assessment.md, "Storage in bond".
import { daysBetween, localDate } from './dates.mjs';
import { exact, fromInteger, HUNDRED, over, times, toText, ZERO } from './exact.mjs';
import { toMoney } from './money.mjs';
import { toKilograms } from './units.mjs';

/** Days the goods were in bond: the day of arrival and the day of release both count. */
export function daysInBond(arrivalDate, releaseDate) {
  return daysBetween(arrivalDate, releaseDate) + 1;
}

/** Weeks to charge for a number of chargeable days: every started week counts. */
export function startedWeeks(chargeableDays) {
  if (chargeableDays <= 0) return 0;
  return Math.floor(chargeableDays / 7) + 1;
}

/**
 * Storage charge for goods released from bond.
 * @param {{value: string, unit: string}} grossWeight  gross weight of the goods
 * @param {string} arrivalDate  date of arrival in the warehouse
 * @param {string} releasedAt   instant of release
 * @param {object} schedule
 * @returns {string} an amount of the home currency
 */
export function storageCharge(grossWeight, arrivalDate, releasedAt, schedule) {
  const { freeDays, ratePer100KgWeek } = schedule.storage;
  const released = localDate(releasedAt, schedule.utcOffsetMinutes);
  const weeks = startedWeeks(daysInBond(arrivalDate, released) - freeDays);
  if (weeks === 0) return toMoney(ZERO, schedule.currency);
  const units = exact(toText(over(exact(toKilograms(grossWeight)), HUNDRED), 0, 'up'));
  return toMoney(times(times(exact(ratePer100KgWeek), units), fromInteger(weeks)), schedule.currency);
}
