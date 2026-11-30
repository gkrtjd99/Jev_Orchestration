// Calendar dates and instants. A date is a text "YYYY-MM-DD"; an instant is an ISO 8601 text with a zone.
// Nothing here reads the clock or the zone of the machine.
import { ValidationError } from '../util/errors.mjs';

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const DAY_MS = 86400000;

/** True for a real calendar date written YYYY-MM-DD: 2024-02-29 is one, 2026-02-29 and 2026-04-31 are not. */
export function isDate(text) {
  if (typeof text !== 'string') return false;
  const match = DATE.exec(text);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

/** True for an instant: date, "T", time to the minute or finer, and "Z" or an offset like +09:00. */
export function isInstant(text) {
  return typeof text === 'string' && INSTANT.test(text) && isDate(text.slice(0, 10)) && !Number.isNaN(Date.parse(text));
}

function need(date) {
  if (!isDate(date)) throw new ValidationError('INVALID_DATE', `not a calendar date: ${String(date)}`);
  return Date.parse(`${date}T00:00:00Z`);
}

const fromStamp = (stamp) => new Date(stamp).toISOString().slice(0, 10);

/**
 * The calendar date at the customs office at an instant.
 *
 * The office keeps a fixed offset from UTC (`schedule.utcOffsetMinutes`). The offset written in the instant
 * only says which moment is meant; it has no influence on the date at the office.
 * @param {string} instant
 * @param {number} utcOffsetMinutes  minutes the office is ahead of UTC (540 for UTC+9)
 * @throws {ValidationError} INVALID_INSTANT
 */
export function localDate(instant, utcOffsetMinutes) {
  if (!isInstant(instant)) throw new ValidationError('INVALID_INSTANT', `not an instant: ${String(instant)}`);
  if (!Number.isInteger(utcOffsetMinutes)) throw new ValidationError('INVALID_OFFSET', 'the offset must be whole minutes');
  return fromStamp(Date.parse(instant) + utcOffsetMinutes * 60000);
}

/** The date `days` days after `date` (before it when negative). */
export function addDays(date, days) {
  if (!Number.isInteger(days)) throw new ValidationError('INVALID_DAYS', `not a whole number of days: ${String(days)}`);
  return fromStamp(need(date) + days * DAY_MS);
}

/** Whole days from `from` to `to`: 0 for the same date, 1 for the next day, negative when `to` is earlier. */
export function daysBetween(from, to) {
  return Math.round((need(to) - need(from)) / DAY_MS);
}

/** Day of the week: 0 Sunday, 1 Monday ... 6 Saturday. */
export const weekday = (date) => new Date(need(date)).getUTCDay();

/** A business day is neither a Saturday, a Sunday nor one of `holidays`. */
export function isBusinessDay(date, holidays = []) {
  const day = weekday(date);
  return day !== 0 && day !== 6 && !holidays.includes(date);
}

/** `date` itself when it is a business day, otherwise the first business day after it. */
export function rollForward(date, holidays = []) {
  let current = date;
  if (weekday(current) === 6) current = addDays(current, 2);
  else if (weekday(current) === 0) current = addDays(current, 1);
  if (holidays.includes(current)) current = addDays(current, 1);
  return current;
}

export const yearOf = (date) => Number(date.slice(0, 4));
export const monthOf = (date) => date.slice(0, 7);
