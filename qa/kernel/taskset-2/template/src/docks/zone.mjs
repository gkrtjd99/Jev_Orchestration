// Wall-clock arithmetic for dock sites.
//
// A site keeps its appointment book in its own wall-clock time ('YYYY-MM-DDTHH:mm', read in the site's
// IANA time zone). Everything that is stored or compared is an instant; in this module instants are epoch
// milliseconds. The rules the conversions follow are in README.md under "Time".
import { ValidationError } from '../util/errors.mjs';

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const formatters = new Map();

function formatterFor(timeZone) {
  if (typeof timeZone !== 'string' || timeZone === '') throw new ValidationError('UNKNOWN_TIME_ZONE', `Unknown time zone: ${timeZone}`);
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
    } catch {
      throw new ValidationError('UNKNOWN_TIME_ZONE', `Unknown time zone: ${timeZone}`);
    }
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** True when `timeZone` is an IANA zone this runtime knows. */
export function isKnownTimeZone(timeZone) {
  try { formatterFor(timeZone); return true; } catch { return false; }
}

// What the zone's clocks show at `instant`, expressed as the epoch milliseconds of the same reading in UTC.
// Comparing two readings as numbers compares them as wall-clock times.
function readingAt(instant, timeZone) {
  const parts = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(instant))) parts[part.type] = Number(part.value);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/** Minutes the zone is ahead of UTC at `instant` (negative west of Greenwich). */
export function offsetAt(instant, timeZone) {
  return (readingAt(instant, timeZone) - Math.floor(instant / 1000) * 1000) / MINUTE;
}

const pad = (value, width = 2) => String(value).padStart(width, '0');

function formatReading(reading) {
  const at = new Date(reading);
  return `${pad(at.getUTCFullYear(), 4)}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}T${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`;
}

// 'YYYY-MM-DDTHH:mm' -> the reading as epoch milliseconds in UTC. Rejects anything that is not a real
// calendar date with a time between 00:00 and 23:59.
function parseLocal(local) {
  const match = typeof local === 'string' ? LOCAL_TIME.exec(local) : null;
  if (!match) throw new ValidationError('INVALID_LOCAL_TIME', `Not a wall-clock time: ${local}`);
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const reading = Date.UTC(year, month - 1, day, hour, minute);
  if (hour > 23 || minute > 59 || formatReading(reading) !== local) throw new ValidationError('INVALID_LOCAL_TIME', `Not a wall-clock time: ${local}`);
  return reading;
}

/** Throws ValidationError('INVALID_DATE') unless `date` is a real calendar date written 'YYYY-MM-DD'. */
export function checkDate(date) {
  const match = typeof date === 'string' ? DATE.exec(date) : null;
  if (!match || new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).toISOString().slice(0, 10) !== date) {
    throw new ValidationError('INVALID_DATE', `Not a date: ${date}`);
  }
  return date;
}

/** The calendar date `days` days after `date` (before it when negative). */
export function addDays(date, days) {
  const [year, month, day] = checkDate(date).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** 'sun' ... 'sat' for a calendar date. */
export function weekdayOf(date) {
  const [year, month, day] = checkDate(date).split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

/** The wall-clock time 'YYYY-MM-DDTHH:mm' the zone's clocks show at `instant`. */
export function toLocal(instant, timeZone) {
  if (!Number.isFinite(instant)) throw new ValidationError('INVALID_INSTANT', `Not an instant: ${instant}`);
  return formatReading(readingAt(instant, timeZone));
}

/** The calendar date 'YYYY-MM-DD' of an instant. */
export function dateOf(instant) {
  return new Date(instant).toISOString().slice(0, 10);
}

/**
 * The instant at which the zone's clocks show `local` ('YYYY-MM-DDTHH:mm').
 * A time that does not occur (clocks set forward) throws ValidationError('NONEXISTENT_LOCAL_TIME').
 */
export function toInstant(local, timeZone) {
  const reading = parseLocal(local);
  // The reading is that many minutes ahead of UTC, so the instant is that many minutes before it.
  const instant = reading - offsetAt(reading, timeZone) * MINUTE;
  if (readingAt(instant, timeZone) !== reading) throw new ValidationError('NONEXISTENT_LOCAL_TIME', `${local} does not exist in ${timeZone}`);
  return instant;
}

/** The first instant of the site day `date` ('YYYY-MM-DD'). */
export function startOfDay(date, timeZone) {
  return toInstant(`${checkDate(date)}T00:00`, timeZone);
}
