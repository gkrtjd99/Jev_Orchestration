// Dates by which duties must be paid and declarations lodged, and what being late costs.
//
// schedule.payment = { dueDays, dailyInterestPercent }
// schedule.filing  = { days, tiers: [{ upToDays, percent }], maximum }
// The rules are in docs/deadlines.md.
import { addDays, daysBetween, localDate, rollForward } from './dates.mjs';
import { exact, fromInteger, percentOf, smaller, times, ZERO } from './exact.mjs';
import { toMoney } from './money.mjs';

/**
 * The last day on which the amounts of an assessment can be paid without interest.
 * @param {string} acceptedAt  instant of acceptance
 * @param {object} schedule
 * @param {string[]} [holidays]  public holidays at the office, as dates
 * @returns {string} a date
 */
export function paymentDueDate(acceptedAt, schedule, holidays = []) {
  const accepted = acceptedAt.slice(0, 10);
  return rollForward(addDays(accepted, schedule.payment.dueDays), holidays);
}

/** Days of delay of a payment made on `paidOn` when it was due on `dueDate`; 0 when it is in time. */
export function daysLate(dueDate, paidOn) {
  return paidOn > dueDate ? daysBetween(dueDate, paidOn) + 1 : 0;
}

/**
 * Interest on an amount paid late.
 * @param {string} amount   the amount that was due, in the home currency
 * @param {string} dueDate  the due date (see paymentDueDate)
 * @param {string} paidOn   the date of payment at the office
 * @param {object} schedule
 * @returns {string} an amount of the home currency
 */
export function lateInterest(amount, dueDate, paidOn, schedule) {
  const days = daysLate(dueDate, paidOn);
  const perDay = percentOf(exact(amount), exact(schedule.payment.dailyInterestPercent));
  return toMoney(times(perDay, fromInteger(days)), schedule.currency, 'down');
}

/** The last day on which goods that arrived on `arrivalDate` can be declared without penalty. */
export function filingDeadline(arrivalDate, schedule) {
  return addDays(arrivalDate, schedule.filing.days);
}

/**
 * Penalty for a declaration lodged after the filing deadline.
 * @param {string} arrivalDate   date of arrival of the goods
 * @param {string} lodgedAt      instant at which the declaration was lodged
 * @param {string} customsValue  total customs value of the declaration, in the home currency
 * @param {object} schedule
 * @returns {string} an amount of the home currency
 */
export function filingPenalty(arrivalDate, lodgedAt, customsValue, schedule) {
  const lodged = localDate(lodgedAt, schedule.utcOffsetMinutes);
  const late = daysBetween(filingDeadline(arrivalDate, schedule), lodged);
  if (late <= 0) return toMoney(ZERO, schedule.currency);
  const tier = schedule.filing.tiers.find((candidate) => candidate.upToDays === null || late < candidate.upToDays);
  const penalty = exact(toMoney(percentOf(exact(customsValue), exact(tier.percent)), schedule.currency, 'down'));
  return toMoney(smaller(penalty, exact(schedule.filing.maximum)), schedule.currency);
}
