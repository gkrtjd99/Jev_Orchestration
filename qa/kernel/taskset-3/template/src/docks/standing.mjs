// Standing appointments: a carrier that comes every week (or every few weeks) at the same site time.
//
//   { weekday: 'tue', time: '18:00', minutes: 60, firstDate: '2026-03-03', lastDate: '2026-12-31', everyWeeks: 1 }
//
// firstDate does not have to fall on the weekday: the series begins on the first such weekday on or after
// it. lastDate and everyWeeks are optional. The rules are in README.md under "Standing appointments".
import { ValidationError } from '../util/errors.mjs';
import { DAY, MINUTE, WEEKDAYS, addDays, checkDate, dateOf, toInstant, weekdayOf } from './zone.mjs';
import { checkSite, iso, openBetween } from './hours.mjs';
import { MAX_MINUTES } from './schedule.mjs';

const WEEK = 7 * DAY;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

function checkRule(rule) {
  const bad = (message) => new ValidationError('INVALID_RULE', message);
  if (rule === null || typeof rule !== 'object') throw bad('A standing appointment is an object');
  if (!WEEKDAYS.includes(rule.weekday)) throw bad(`Unknown weekday: ${rule.weekday}`);
  if (typeof rule.time !== 'string' || !CLOCK.test(rule.time)) throw bad(`Not a time of day: ${rule.time}`);
  if (!Number.isInteger(rule.minutes) || rule.minutes < 1 || rule.minutes > MAX_MINUTES) throw bad('minutes must be a whole number from 1 to 720');
  if (rule.everyWeeks !== undefined && (!Number.isInteger(rule.everyWeeks) || rule.everyWeeks < 1)) throw bad('everyWeeks must be a positive whole number');
  try {
    checkDate(rule.firstDate);
    if (rule.lastDate !== undefined) checkDate(rule.lastDate);
  } catch {
    throw bad('firstDate and lastDate must be dates');
  }
  return rule;
}

/**
 * The occurrences of a standing appointment on the site dates from `from` to `to` (both included), in
 * order: [{ date, start, end }] with start and end as ISO 8601 instants.
 */
export function occurrences(site, rule, from, to) {
  checkSite(site);
  checkRule(rule);
  checkDate(from);
  checkDate(to);
  const stride = (rule.everyWeeks ?? 1) * WEEK;
  const length = rule.minutes * MINUTE;
  let date = rule.firstDate;
  while (weekdayOf(date) !== rule.weekday) date = addDays(date, 1);
  const found = [];
  for (let start = toInstant(`${date}T${rule.time}`, site.timeZone); ; start += stride) {
    const day = dateOf(start);
    if (day > to || (rule.lastDate !== undefined && day > rule.lastDate)) break;
    if (day < from || !openBetween(site, start, start + length)) continue;
    found.push({ date: day, start: iso(start), end: iso(start + length) });
  }
  return found;
}
