// Weights and money as whole numbers. See FORMAT.md, section 4.

// Grams in one unit.
const GRAMS_PER_UNIT = { g: 1, kg: 1000, t: 1000000, lb: 453.59237 };

/** The heaviest shipment the depot handles, in grams. */
export const MAX_GRAMS = 40000000;

export const isUnit = (unit) => Object.hasOwn(GRAMS_PER_UNIT, unit);

/**
 * Whole grams, rounded half up.
 * @param {string} numberText digits with an optional decimal part, e.g. "12.5"
 * @param {string} unit one of the units above
 * @returns {number}
 */
export function gramsFrom(numberText, unit) {
  return Math.round(Number(numberText) * GRAMS_PER_UNIT[unit]);
}

/**
 * Cents of an amount with at most two decimals.
 * @param {string} numberText e.g. "1250", "12.5" or "12.50"
 * @returns {number}
 */
export function centsFrom(numberText) {
  return Math.trunc(Number(numberText) * 100);
}
