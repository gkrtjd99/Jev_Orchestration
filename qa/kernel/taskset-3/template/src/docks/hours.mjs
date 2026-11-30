// Opening hours of a dock site.
//
// `site.hours` maps a weekday ('sun' ... 'sat') to the windows that open on that weekday, each written
// [open, close] in site wall-clock time ('HH:mm'). A close of '24:00' is the end of the day. A close that
// is not later than the open belongs to the next day (a night shift: ['22:00', '06:00']). Weekdays that
// are left out have no windows. `site.closedDates` lists site dates on which no window opens.
// The rules are in README.md under "Opening hours".
import { ValidationError } from '../util/errors.mjs';
import { WEEKDAYS, addDays, checkDate, dateOf, isKnownTimeZone, startOfDay, toInstant, weekdayOf } from './zone.mjs';

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const invalid = (message) => new ValidationError('INVALID_SITE', message);

const isWholeNumber = (value, least) => Number.isInteger(value) && value >= least;

/** Throws ValidationError('INVALID_SITE') (or 'UNKNOWN_TIME_ZONE') unless `site` is a usable site description. */
export function checkSite(site) {
  if (site === null || typeof site !== 'object') throw invalid('A site is an object');
  if (!isKnownTimeZone(site.timeZone)) throw new ValidationError('UNKNOWN_TIME_ZONE', `Unknown time zone: ${site.timeZone}`);
  if (!Array.isArray(site.docks) || site.docks.length === 0 || site.docks.some((dock) => typeof dock !== 'string' || dock === '')) {
    throw invalid('docks must be a non-empty list of dock ids');
  }
  if (site.hours === null || typeof site.hours !== 'object') throw invalid('hours must map weekdays to windows');
  for (const [weekday, windows] of Object.entries(site.hours)) {
    if (!WEEKDAYS.includes(weekday) || !Array.isArray(windows)) throw invalid(`hours.${weekday} is not a list of windows`);
    for (const window of windows) {
      const [open, close] = Array.isArray(window) && window.length === 2 ? window : [];
      if (!CLOCK.test(open ?? '') || !(CLOCK.test(close ?? '') || close === '24:00')) throw invalid(`hours.${weekday} has a malformed window`);
    }
  }
  if (site.turnaroundMinutes !== undefined && !isWholeNumber(site.turnaroundMinutes, 0)) throw invalid('turnaroundMinutes must be a whole number of minutes');
  if (site.slotMinutes !== undefined && !isWholeNumber(site.slotMinutes, 1)) throw invalid('slotMinutes must be a positive whole number of minutes');
  if (site.closedDates !== undefined) {
    if (!Array.isArray(site.closedDates)) throw invalid('closedDates must be a list of dates');
    for (const date of site.closedDates) {
      try { checkDate(date); } catch { throw invalid(`closedDates has a malformed date: ${date}`); }
    }
  }
  return site;
}

/** Reads an instant given as an ISO 8601 string or as epoch milliseconds. */
export function instantOf(value) {
  const instant = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(instant)) throw new ValidationError('INVALID_INSTANT', `Not an instant: ${value}`);
  return instant;
}

export const iso = (instant) => new Date(instant).toISOString();

const isClosedDate = (site, date) => (site.closedDates ?? []).includes(date);

// Sorts intervals and joins the ones that touch or overlap.
function join(intervals) {
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end);
  const joined = [];
  for (const interval of sorted) {
    const last = joined.at(-1);
    if (last && interval.start <= last.end) last.end = Math.max(last.end, interval.end);
    else joined.push({ start: interval.start, end: interval.end });
  }
  return joined;
}

// The windows that open on the site date `date`, as { start, end } in epoch milliseconds, not yet joined.
function windowsOn(site, date) {
  if (isClosedDate(site, date)) return [];
  const windows = [];
  for (const [open, close] of site.hours[weekdayOf(date)] ?? []) {
    const start = toInstant(`${date}T${open}`, site.timeZone);
    const end = close === '24:00'
      ? startOfDay(addDays(date, 1), site.timeZone)
      : toInstant(`${close > open ? date : addDays(date, 1)}T${close}`, site.timeZone);
    if (end > start) windows.push({ start, end });
  }
  return windows;
}

/**
 * The open time that begins on the site date `date`: its windows, joined where they touch or overlap,
 * in order, as { start, end } in epoch milliseconds. A night shift is listed on the date it opens.
 */
export function windowsOpening(site, date) {
  return join(windowsOn(site, checkDate(date)));
}

/** The same as ISO 8601 instants: [{ start, end }]. */
export function openIntervals(site, date) {
  checkSite(site);
  return windowsOpening(site, date).map((window) => ({ start: iso(window.start), end: iso(window.end) }));
}

/** True when the site is open during all of [from, to) (epoch milliseconds). */
export function openBetween(site, from, to) {
  const date = dateOf(from);
  if (isClosedDate(site, date)) return false;
  // The window may have opened the day before (a night shift).
  const windows = [...windowsOpening(site, addDays(date, -1)), ...windowsOpening(site, date)];
  return windows.some((window) => window.start <= from && to <= window.end);
}

/** True when the site is open during all of [from, to); both are instants (ISO 8601 or epoch milliseconds). */
export function isOpen(site, from, to) {
  checkSite(site);
  const start = instantOf(from);
  const end = instantOf(to);
  if (!(start < end)) throw new ValidationError('INVALID_RANGE', 'from must be before to');
  return openBetween(site, start, end);
}
