// Units of quantity. Each unit belongs to a dimension and has an exact factor to the base unit of that
// dimension. See docs/data-formats.md, "Quantities and units".
import { ValidationError } from '../util/errors.mjs';
import { exact, over, times, toPlain } from './exact.mjs';

const UNITS = Object.freeze({
  KG: { dimension: 'mass', factor: '1' },
  G: { dimension: 'mass', factor: '0.001' },
  T: { dimension: 'mass', factor: '1000' },
  LB: { dimension: 'mass', factor: '0.4536' },
  EA: { dimension: 'count', factor: '1' },
  DZ: { dimension: 'count', factor: '12' },
  TH: { dimension: 'count', factor: '1000' },
  L: { dimension: 'volume', factor: '1' },
  ML: { dimension: 'volume', factor: '0.001' },
  HL: { dimension: 'volume', factor: '100' },
  M: { dimension: 'length', factor: '1' },
  CM: { dimension: 'length', factor: '0.01' },
});

const BASE_UNITS = Object.freeze({ mass: 'KG', count: 'EA', volume: 'L', length: 'M' });

export const isUnit = (unit) => typeof unit === 'string' && Object.hasOwn(UNITS, unit);

function lookup(unit) {
  if (!isUnit(unit)) throw new ValidationError('UNKNOWN_UNIT', `unknown unit: ${String(unit)}`);
  return UNITS[unit];
}

/** 'mass', 'count', 'volume' or 'length'. @throws {ValidationError} UNKNOWN_UNIT */
export const dimensionOf = (unit) => lookup(unit).dimension;

/** The base unit of the dimension of `unit`: KG, EA, L or M. */
export const baseUnitOf = (unit) => BASE_UNITS[lookup(unit).dimension];

export const isMassUnit = (unit) => isUnit(unit) && UNITS[unit].dimension === 'mass';

/**
 * A quantity in the base unit of its dimension, exactly.
 * @param {{value: string, unit: string}} quantity
 * @returns {{value: string, unit: string}} the value is the shortest exact decimal text
 */
export function toBase(quantity) {
  const { factor, dimension } = lookup(quantity.unit);
  return { value: toPlain(times(exact(quantity.value), exact(factor))), unit: BASE_UNITS[dimension] };
}

/**
 * A weight in kilograms, as the shortest exact decimal text.
 * @throws {ValidationError} UNIT_MISMATCH when the quantity is not a weight
 */
export function toKilograms(quantity) {
  if (lookup(quantity.unit).dimension !== 'mass') {
    throw new ValidationError('UNIT_MISMATCH', `${quantity.unit} is not a unit of weight`);
  }
  return toBase(quantity).value;
}

/**
 * How many `unit` a quantity is, as an exact value (it need not have a finite decimal expansion).
 * @param {{value: string, unit: string}} quantity
 * @param {string} unit
 * @throws {ValidationError} UNIT_MISMATCH when the two units measure different things
 */
export function quantityIn(quantity, unit) {
  const from = lookup(quantity.unit);
  const to = lookup(unit);
  return over(times(exact(quantity.value), exact(from.factor)), exact(to.factor));
}
