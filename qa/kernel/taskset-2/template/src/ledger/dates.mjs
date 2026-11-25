// Calendar dates of the ledger: plain 'YYYY-MM-DD' text without a time or a time zone. Two dates compare
// correctly as strings, which is what the rest of the subsystem relies on.
import { ValidationError } from '../util/errors.mjs';

const DATE_TEXT = /^(\d{4})-(\d{2})-(\d{2})$/;

const toUtc = (date) => {
  const [, year, month, day] = DATE_TEXT.exec(date);
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
};
const fromUtc = (instant) => instant.toISOString().slice(0, 10);

/** True for a real calendar date written as 'YYYY-MM-DD' ('2026-02-29' is not one). */
export function isDate(value) {
  if (typeof value !== 'string' || !DATE_TEXT.test(value)) return false;
  return fromUtc(toUtc(value)) === value;
}

/** Returns the date, or throws ValidationError INVALID_DATE when it is not a calendar date. */
export function assertDate(value) {
  if (!isDate(value)) throw new ValidationError('INVALID_DATE', `Not a calendar date: ${String(value)}`);
  return value;
}

/** -1, 0 or 1 as a is before, the same as or after b. */
export const compareDates = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The date `days` days after `date` (before it for a negative number); month and year ends roll over. */
export function addDays(date, days) {
  const instant = toUtc(assertDate(date));
  instant.setUTCDate(instant.getUTCDate() + days);
  return fromUtc(instant);
}
