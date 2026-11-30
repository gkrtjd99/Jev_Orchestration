// Business days of a calendar: every day that is not a holiday and not a weekend day, plus the weekend
// days the calendar lists as worked (`workdays`).
import { ValidationError } from '../util/errors.mjs';
import { addDays, isDate, weekdayOf } from './dates.mjs';
import { isHoliday } from './holidays.mjs';

// No calendar in use has a closure anywhere near this long; it only stops a broken one from looping.
const SEARCH_LIMIT = 800;

/** True when the site works on `date`. A listed workday overrides the weekend, never a holiday. */
export function isBusinessDay(calendar, date) {
  if (!isDate(date)) throw new ValidationError('INVALID_DATE', `Not a date: ${date}`);
  if (isHoliday(calendar, date)) return false;
  return !calendar.weekend.includes(weekdayOf(date)) || calendar.workdays.includes(date);
}

function step(calendar, date, direction) {
  let current = date;
  for (let tries = 0; tries < SEARCH_LIMIT; tries += 1) {
    current = addDays(current, direction);
    if (isBusinessDay(calendar, current)) return current;
  }
  throw new ValidationError('NO_BUSINESS_DAY', `No business day within ${SEARCH_LIMIT} days of ${date}`);
}

/** The first business day after `date`. `date` itself is never the answer. */
export function nextBusinessDay(calendar, date) {
  return step(calendar, date, 1);
}

/** The last business day before `date`. `date` itself is never the answer. */
export function previousBusinessDay(calendar, date) {
  return step(calendar, date, -1);
}

/**
 * The business day `count` business days after `date`, or before it when `count` is negative. `date` does
 * not have to be a business day and is never counted itself: from a Saturday, 1 is the following Monday
 * and -1 the Friday before. A count of 0 returns `date` as it is, business day or not.
 */
export function addBusinessDays(calendar, date, count) {
  if (!Number.isInteger(count)) throw new ValidationError('INVALID_COUNT', `Not a whole number of days: ${count}`);
  if (!isDate(date)) throw new ValidationError('INVALID_DATE', `Not a date: ${date}`);
  let current = date;
  for (let left = Math.abs(count); left > 0; left -= 1) current = step(calendar, current, count > 0 ? 1 : -1);
  return current;
}

/** How many business days there are after `from` up to and including `to` (0 when `to` is not after `from`). */
export function businessDaysBetween(calendar, from, to) {
  if (!isDate(from) || !isDate(to)) throw new ValidationError('INVALID_DATE', 'from and to must be dates');
  let count = 0;
  for (let date = addDays(from, 1); date <= to; date = addDays(date, 1)) {
    if (isBusinessDay(calendar, date)) count += 1;
  }
  return count;
}
