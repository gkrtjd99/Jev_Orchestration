// Time at the desk.
//
// The desk has its own wall clock: a desk in Busan turns the page of its day book at midnight in Busan,
// not at midnight UTC. Instants are kept as ISO timestamps in UTC; days are "YYYY-MM-DD" in the desk's
// own zone, which is a fixed offset from UTC (the depots this runs in have no daylight saving time).
import { ValidationError } from '../util/errors.mjs';

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86400000;

const toMs = (day) => {
  const [, year, month, date] = DAY.exec(day);
  return Date.UTC(Number(year), Number(month) - 1, Number(date));
};
const fromMs = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The instant the desk's clock shows, as an ISO timestamp in UTC. */
export function timestamp(desk) {
  return new Date(desk.clock()).toISOString();
}

/** The day it is at the desk right now. This is the day the journal files things under. */
export function deskDay(desk) {
  return fromMs(desk.clock() + desk.utcOffsetMinutes * 60000);
}

/**
 * A calendar day as keyed in: "YYYY-MM-DD" and a day that exists.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function parseDay(value) {
  if (typeof value !== 'string' || !DAY.test(value)) throw new ValidationError('INVALID_DATE', 'a day is written YYYY-MM-DD');
  if (fromMs(toMs(value)) !== value) throw new ValidationError('INVALID_DATE', `no such day: ${value}`);
  return value;
}

/** The day `count` days after `day` (before it when `count` is negative). */
export function addDays(day, count) {
  return fromMs(toMs(day) + count * MS_PER_DAY);
}

/** How many days `to` lies after `from`; negative when it lies before. */
export function daysBetween(from, to) {
  return Math.round((toMs(to) - toMs(from)) / MS_PER_DAY);
}

/**
 * A day keyed in for something that is going to happen: it has to lie between `earliest` and `latest`
 * days from the desk's today, both included.
 *
 * @param {object} desk
 * @param {unknown} value
 * @param {number} earliest days from today
 * @param {number} latest days from today
 * @returns {string}
 */
export function readDayWithin(desk, value, earliest, latest) {
  const day = parseDay(value);
  const ahead = daysBetween(deskDay(desk), day);
  if (ahead < earliest || ahead > latest) throw new ValidationError('DATE_OUT_OF_RANGE', `${day} is outside the allowed window`);
  return day;
}
