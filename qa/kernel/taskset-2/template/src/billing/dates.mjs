// Calendar days. Billing only ever needs whole days between two dates.
import { ValidationError } from '../util/errors.mjs';

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86400000;

/** The number of the day since 1970-01-01. Throws ValidationError BAD_DATE for anything but a real date. */
export function dayNumber(text) {
  const match = typeof text === 'string' ? DATE.exec(text) : null;
  if (!match) throw new ValidationError('BAD_DATE', `Not a date: ${String(text)}`);
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const back = new Date(time);
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) {
    throw new ValidationError('BAD_DATE', `Not a date: ${text}`);
  }
  return Math.round(time / MS_PER_DAY);
}

/** Whole days from `from` to `to`; negative when `to` is the earlier date. */
export function daysBetween(from, to) {
  return dayNumber(to) - dayNumber(from);
}
