// Calendar dates and instants. Lot expiry is a calendar date written 'YYYY-MM-DD'; holds expire at an
// instant written as an ISO 8601 string in UTC.
import { ValidationError } from '../util/errors.mjs';

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MINUTE_MS = 60 * 1000;

/** True for a 'YYYY-MM-DD' string that names a day that exists. */
export function isCalendarDate(text) {
  if (typeof text !== 'string') return false;
  const match = CALENDAR_DATE.exec(text);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** The calendar date of an instant, 'YYYY-MM-DD'. */
export function calendarDate(instant) {
  return instant.toISOString().slice(0, 10);
}

/** The instant `minutes` after `instant`, as an ISO 8601 string. */
export function minutesAfter(instant, minutes) {
  return new Date(instant.getTime() + minutes * MINUTE_MS).toISOString();
}

/** Compares two calendar dates: negative, zero or positive like a sort comparator. */
export function compareDates(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The IANA time zone name, or ValidationError INVALID_TIME_ZONE when the runtime does not know it. */
export function requireTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    throw new ValidationError('INVALID_TIME_ZONE', `Unknown time zone: ${String(timeZone)}`);
  }
  if (typeof timeZone !== 'string') throw new ValidationError('INVALID_TIME_ZONE', 'A time zone is an IANA name');
  return timeZone;
}
