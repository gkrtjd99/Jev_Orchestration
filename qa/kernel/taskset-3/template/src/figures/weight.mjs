// Weights. The depot keeps kilograms; documents show the unit the customer asked for.
import { ValidationError } from '../util/errors.mjs';
import { figure, text } from './guard.mjs';

/** Per unit: how many of it make a kilogram, and the decimals it is printed with. */
const UNITS = Object.freeze({
  kg: Object.freeze({ perKilogram: 1, places: 3 }),
  g: Object.freeze({ perKilogram: 1000, places: 0 }),
  t: Object.freeze({ perKilogram: 0.001, places: 3 }),
  lb: Object.freeze({ perKilogram: 2.2046226218, places: 1 }),
});
export const WEIGHT_UNITS = Object.freeze(Object.keys(UNITS));

const WEIGHT_TEXT = /^(.*?)\s*(kg|g|t|lb)\s*$/;

/** A weight in kilograms as printed in the given unit: '1250.500 kg', '2756.9 lb'. */
export function formatWeight(kilograms, unit = 'kg') {
  figure(kilograms);
  if (!WEIGHT_UNITS.includes(text(unit))) throw new ValidationError('UNKNOWN_UNIT', 'Unknown weight unit');
  const { perKilogram, places } = UNITS[unit];
  return `${(kilograms * perKilogram).toFixed(places)} ${unit}`;
}

/** A weight as typed ('1250.5 kg', '2.5t', '1e3 g') in kilograms. */
export function readWeight(source) {
  const match = WEIGHT_TEXT.exec(text(source));
  if (!match) throw new ValidationError('UNREADABLE_WEIGHT', 'Not a weight');
  const amount = Number(match[1]);
  if (Number.isNaN(amount)) throw new ValidationError('UNREADABLE_WEIGHT', 'Not a weight');
  return amount / UNITS[match[2]].perKilogram;
}
