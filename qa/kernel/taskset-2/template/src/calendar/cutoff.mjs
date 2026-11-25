// Cut-off: until what time of day a site takes something in for that business day.
//
// A site is { timeZone, calendar, cutoff }: an IANA time zone, a calendar from defineCalendar and the
// cut-off as a site-local time of day ('HH:mm').
import { ValidationError } from '../util/errors.mjs';
import { addBusinessDays, isBusinessDay, nextBusinessDay } from './business.mjs';
import { isClockTime, isKnownTimeZone, localDateTime } from './zone.mjs';

/** Throws ValidationError('INVALID_SITE') (or 'UNKNOWN_TIME_ZONE') unless `site` is usable. */
export function checkSite(site) {
  if (site === null || typeof site !== 'object') throw new ValidationError('INVALID_SITE', 'A site is an object');
  if (!isKnownTimeZone(site.timeZone)) throw new ValidationError('UNKNOWN_TIME_ZONE', `Unknown time zone: ${site.timeZone}`);
  if (site.calendar === null || typeof site.calendar !== 'object' || !Array.isArray(site.calendar.weekend)) {
    throw new ValidationError('INVALID_SITE', 'calendar must come from defineCalendar');
  }
  if (!isClockTime(site.cutoff)) throw new ValidationError('INVALID_SITE', `cutoff must be a time of day: ${site.cutoff}`);
  return site;
}

/**
 * The business day ('YYYY-MM-DD') on which something handed in at `instant` (ISO 8601) counts as received:
 * the site date of that instant when it is a business day and the site-local time is before the cut-off,
 * otherwise the next business day. Something handed in at the cut-off itself is too late for that day.
 */
export function receivedOn(site, instant) {
  checkSite(site);
  const local = localDateTime(instant, site.timeZone);
  if (isBusinessDay(site.calendar, local.date) && local.time < site.cutoff) return local.date;
  return nextBusinessDay(site.calendar, local.date);
}

/**
 * The date by which something handed in at `instant` is due when the terms allow `businessDays` business
 * days from the day it counts as received (0: that day itself).
 */
export function dueDate(site, instant, businessDays) {
  if (!Number.isInteger(businessDays) || businessDays < 0) throw new ValidationError('INVALID_TERMS', 'businessDays must be a whole number, 0 or more');
  return addBusinessDays(site.calendar, receivedOn(site, instant), businessDays);
}
