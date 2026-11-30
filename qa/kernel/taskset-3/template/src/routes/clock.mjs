// Clock helpers of the route planner.
//
// Inside the planner every time is a whole number of minutes counted from midnight of the day on
// which the vehicle leaves the depot: 510 is 08:30, 1439 is 23:59 and 1470 is 00:30 on the following
// day. Runs may go on past midnight, so these numbers are not limited to one day.
//
// Dispatch enters times of day as 'HH:mm' text (24-hour clock). They are parsed here, and the lines
// of the driver's itinerary are formatted here.
import { ValidationError } from '../util/errors.mjs';

/** Minutes in a day. */
export const DAY = 24 * 60;

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * 'HH:mm' -> minutes after midnight (0..1439).
 * Anything else throws ValidationError with the given code.
 */
export function parseClock(text, code = 'INVALID_TIME') {
  const match = typeof text === 'string' ? CLOCK.exec(text) : null;
  if (!match) throw new ValidationError(code, `Not a time of day: ${String(text)}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** The minute of the day (0..1439) of a planner time, whatever day it falls on. */
export const minuteOfDay = (minutes) => ((minutes % DAY) + DAY) % DAY;

const two = (value) => String(value).padStart(2, '0');

/**
 * A planner time as itinerary text: '08:30', and '00:30+1' for a time on the day after departure
 * ('+2' for the day after that, and so on).
 */
export function formatClock(minutes) {
  const minute = minuteOfDay(minutes);
  const days = Math.floor(minutes / DAY);
  const text = `${two(Math.floor(minute / 60))}:${two(minute % 60)}`;
  return days > 0 ? `${text}+${days}` : text;
}
