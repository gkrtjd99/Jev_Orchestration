// Calendar dates without a time of day or a time zone, written 'YYYY-MM-DD'.
// Dates in this form sort and compare correctly as plain strings.
import { ValidationError } from '../util/errors.mjs';

export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export const isLeapYear = (year) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** Number of days of a month (1 to 12) of a year. */
export function daysInMonth(year, month) {
  return month === 2 && isLeapYear(year) ? 29 : MONTH_LENGTHS[month - 1];
}

const pad = (value, width) => String(value).padStart(width, '0');

/** 'YYYY-MM-DD' for a year, a month (1 to 12) and a day of the month. */
export function formatDate(year, month, day) {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** True when `text` is a real calendar date written 'YYYY-MM-DD'. */
export function isDate(text) {
  const match = typeof text === 'string' ? DATE.exec(text) : null;
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

/** { year, month, day } of a date; throws ValidationError('INVALID_DATE') for anything else. */
export function parseDate(text) {
  if (!isDate(text)) throw new ValidationError('INVALID_DATE', `Not a date: ${text}`);
  const [year, month, day] = text.split('-').map(Number);
  return { year, month, day };
}

// Days since 1970-01-01.
function dayNumber(date) {
  const { year, month, day } = parseDate(date);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

function fromDayNumber(number) {
  const at = new Date(number * DAY_MS);
  return formatDate(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate());
}

/** The date `days` days after `date` (before it when negative). */
export function addDays(date, days) {
  return fromDayNumber(dayNumber(date) + days);
}

/** How many days `to` is after `from` (negative when it is before). */
export function daysBetween(from, to) {
  return dayNumber(to) - dayNumber(from);
}

/** 'sun' ... 'sat'. */
export function weekdayOf(date) {
  return WEEKDAYS[(((dayNumber(date) + 4) % 7) + 7) % 7];
}

/** 'YYYY-MM' of a date. */
export function monthOf(date) {
  return parseDate(date) && date.slice(0, 7);
}

/**
 * The same day of the month `months` months later (earlier when negative). When that month is shorter,
 * the result is its last day: one month after 31 January is 28 or 29 February.
 */
export function addMonths(date, months) {
  const { year, month, day } = parseDate(date);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  return formatDate(targetYear, targetMonth, Math.min(day, daysInMonth(targetYear, targetMonth)));
}

/**
 * The date of the nth `weekday` of a month: nth 1 to 5 counts from the start of the month, -1 is the last
 * one. Returns null when the month has no such day (a fifth Monday, say).
 */
export function nthWeekdayOfMonth(year, month, weekday, nth) {
  const length = daysInMonth(year, month);
  const matches = [];
  for (let day = 1; day <= length; day += 1) {
    const date = formatDate(year, month, day);
    if (weekdayOf(date) === weekday) matches.push(date);
  }
  return (nth === -1 ? matches.at(-1) : matches[nth - 1]) ?? null;
}
