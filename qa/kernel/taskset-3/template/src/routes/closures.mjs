// Daily road closures.
//
// A closure is { from: 'HH:mm', to: 'HH:mm' } and repeats every day: bridges that are raised for
// shipping, school streets, night works. The rules:
//
//   * A road may not be ENTERED from `from` (that minute included) until `to` (that minute is open
//     again). A vehicle that entered the road before the closure began drives on and finishes it.
//   * `from` later than `to` is a closure that runs past midnight: 22:00 to 05:00 closes the road
//     from ten in the evening until five the next morning.
//   * Closures repeat every day, so they apply in the same way on the day after departure and on
//     every later day of a long run.
//   * A road may list several closures, and they may touch or overlap (21:00 to 23:00 for cleaning
//     and 23:00 to 04:30 for night works).
//   * A vehicle that finds a road closed may wait at the junction. It enters at the first minute at
//     which none of the road's closures applies.
//
// Closures are stored as minutes of the day: { from: 1320, to: 300 }.
import { ValidationError } from '../util/errors.mjs';
import { DAY, parseClock } from './clock.mjs';

/**
 * Validates the `closures` of a road and returns them as minutes of the day.
 * A road that would be closed around the clock is rejected: it could never be used.
 */
export function normalizeClosures(list, roadId) {
  if (list === undefined) return Object.freeze([]);
  if (!Array.isArray(list)) throw new ValidationError('INVALID_ROAD', `Road ${roadId}: closures must be a list`);
  const closures = list.map((raw) => {
    if (raw === null || typeof raw !== 'object') throw new ValidationError('INVALID_ROAD', `Road ${roadId}: bad closure`);
    const from = parseClock(raw.from, 'INVALID_ROAD');
    const to = parseClock(raw.to, 'INVALID_ROAD');
    if (from === to) throw new ValidationError('INVALID_ROAD', `Road ${roadId}: a closure must start and end at different times`);
    return Object.freeze({ from, to });
  });
  const shut = new Uint8Array(DAY);
  for (const { from, to } of closures) {
    for (let minute = from; minute !== to; minute = (minute + 1) % DAY) shut[minute] = 1;
  }
  if (closures.length > 0 && shut.every((flag) => flag === 1)) {
    throw new ValidationError('INVALID_ROAD', `Road ${roadId} is closed around the clock`);
  }
  return Object.freeze(closures);
}

/** True when the closure applies at the given minute of the day (0..1439). */
export function closedAt(closure, minute) {
  return minute >= closure.from && minute < closure.to;
}

/**
 * The first planner time at or after `time` at which a road with these closures may be entered.
 * Equal to `time` when the road is open then.
 */
export function entryTime(closures, time) {
  for (const closure of closures) {
    if (closedAt(closure, time)) return closure.to;
  }
  return time;
}
