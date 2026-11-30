// Site-local time. A site is somewhere, and "today" and "16:00" mean today and 16:00 there.
// Instants are passed around as ISO 8601 strings; inside this module they are epoch milliseconds.
import { ValidationError } from '../util/errors.mjs';
import { parseDate } from './dates.mjs';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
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

/** True for a time of day written 'HH:mm', 00:00 to 23:59. */
export const isClockTime = (text) => typeof text === 'string' && CLOCK.test(text);

// The zone's wall-clock reading at an instant, as the epoch milliseconds of the same reading in UTC.
function readingAt(instant, timeZone) {
  const parts = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(instant))) parts[part.type] = Number(part.value);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/** Epoch milliseconds of an instant given as an ISO 8601 string; throws ValidationError('INVALID_INSTANT'). */
export function parseInstant(instant) {
  const at = typeof instant === 'string' ? Date.parse(instant) : Number.NaN;
  if (Number.isNaN(at)) throw new ValidationError('INVALID_INSTANT', `Not an instant: ${instant}`);
  return at;
}

/** The site-local date and time of day at an instant: { date: 'YYYY-MM-DD', time: 'HH:mm' }. */
export function localDateTime(instant, timeZone) {
  const text = new Date(readingAt(parseInstant(instant), timeZone)).toISOString();
  return { date: text.slice(0, 10), time: text.slice(11, 16) };
}

/**
 * The instant (epoch milliseconds) at which the zone's clocks show `time` ('HH:mm') on `date`.
 * When the clocks are set back and the time occurs twice, the first occurrence is meant. A time that the
 * clocks skip when they are set forward throws ValidationError('NONEXISTENT_LOCAL_TIME').
 */
export function instantAt(date, time, timeZone) {
  const { year, month, day } = parseDate(date);
  const clock = isClockTime(time) ? CLOCK.exec(time) : null;
  if (!clock) throw new ValidationError('INVALID_TIME', `Not a time of day: ${time}`);
  const reading = Date.UTC(year, month - 1, day, Number(clock[1]), Number(clock[2]));
  // The offsets in force a day before and a day after cover any single clock change around the reading.
  const offsets = new Set([reading - DAY, reading, reading + DAY].map((at) => readingAt(at, timeZone) - at));
  const instants = [...offsets].map((offset) => reading - offset).filter((at) => readingAt(at, timeZone) === reading).sort((a, b) => a - b);
  if (instants.length === 0) throw new ValidationError('NONEXISTENT_LOCAL_TIME', `${date} ${time} does not exist in ${timeZone}`);
  return instants[0];
}
