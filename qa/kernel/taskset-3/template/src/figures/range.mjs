// Ranges and tolerances: weight brackets of a tariff, the tolerance of a weighbridge reading.
import { ValidationError } from '../util/errors.mjs';
import { figure, optionalCount, text } from './guard.mjs';

/** A range with `places` decimals on both ends (two when left out): '12.50 - 13.75'. */
export function formatRange(low, high, places = 2) {
  figure(low);
  figure(high);
  optionalCount(places);
  if (low > high) throw new ValidationError('EMPTY_RANGE', 'The range is empty');
  return `${low.toFixed(places)} - ${high.toFixed(places)}`;
}

/** A reading with its tolerance: the reading in `digits` significant digits (three when left out), the tolerance in the scientific form. */
export function formatTolerance(reading, tolerance, digits = 3) {
  figure(reading);
  figure(tolerance);
  optionalCount(digits);
  return `${reading.toPrecision(digits)} +/- ${Math.abs(tolerance).toExponential(1)}`;
}

/** A range as typed, '12.5 - 13.75' or '12.5..13.75', as [low, high]. */
export function readRange(source) {
  const ends = text(source).split(/\s+-\s+|\.\./);
  if (ends.length !== 2) throw new ValidationError('UNREADABLE_RANGE', 'Not a range');
  const low = Number(ends[0]);
  const high = Number(ends[1]);
  if (Number.isNaN(low) || Number.isNaN(high)) throw new ValidationError('UNREADABLE_RANGE', 'Not a range');
  return [low, high];
}
