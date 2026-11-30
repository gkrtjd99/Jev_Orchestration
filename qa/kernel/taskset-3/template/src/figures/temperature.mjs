// Set points and readings of refrigerated containers. The depot keeps degrees Celsius.
import { ValidationError } from '../util/errors.mjs';
import { figure, text } from './guard.mjs';

export const TEMPERATURE_SCALES = Object.freeze(['C', 'F', 'K']);
const TEMPERATURE_TEXT = /^(.*?)\s*([CFK])\s*$/;

/** A temperature as printed: '-18.0 C', '-0.4 F', '255.15 K'. */
export function formatTemperature(celsius, scale = 'C') {
  figure(celsius);
  if (!TEMPERATURE_SCALES.includes(text(scale))) throw new ValidationError('UNKNOWN_SCALE', 'Unknown temperature scale');
  if (scale === 'F') return `${((celsius * 9) / 5 + 32).toFixed(1)} F`;
  if (scale === 'K') return `${(celsius + 273.15).toFixed(2)} K`;
  return `${celsius.toFixed(1)} C`;
}

/** A temperature as typed ('-18 C', '0.5F', '255.15 K') in degrees Celsius. */
export function readTemperature(source) {
  const match = TEMPERATURE_TEXT.exec(text(source));
  if (!match) throw new ValidationError('UNREADABLE_TEMPERATURE', 'Not a temperature');
  const reading = Number(match[1]);
  if (Number.isNaN(reading)) throw new ValidationError('UNREADABLE_TEMPERATURE', 'Not a temperature');
  if (match[2] === 'F') return ((reading - 32) * 5) / 9;
  if (match[2] === 'K') return reading - 273.15;
  return reading;
}
