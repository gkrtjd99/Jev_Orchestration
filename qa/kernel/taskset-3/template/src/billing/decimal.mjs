// Decimal text that is not an amount of money: quantities, rates, percentages, weights.
import { ValidationError } from '../util/errors.mjs';
import { roundTo } from './rounding.mjs';

const DECIMAL = /^-?\d+(?:\.\d+)?$/;

/**
 * Reads decimal text: an optional minus sign, digits, and optionally a point and more digits, as many as
 * the caller likes. Throws ValidationError BAD_NUMBER for anything else.
 * @param {string} text
 * @param {string} [label]  what the number is, for the message
 * @returns {number}
 */
export function parseDecimal(text, label = 'number') {
  if (typeof text !== 'string' || !DECIMAL.test(text)) {
    throw new ValidationError('BAD_NUMBER', `${label} is not a decimal number: ${String(text)}`);
  }
  return Number(text);
}

/** A decimal that must not be negative (quantities, rates, weights). Throws ValidationError BAD_NUMBER. */
export function parsePositive(text, label = 'number') {
  const value = parseDecimal(text, label);
  if (value < 0) throw new ValidationError('BAD_NUMBER', `${label} must not be negative: ${text}`);
  return value;
}

/** A percentage from 0 to 100, both included. Throws ValidationError BAD_NUMBER. */
export function parsePercent(text, label = 'percentage') {
  const value = parsePositive(text, label);
  if (value > 100) throw new ValidationError('BAD_NUMBER', `${label} must not be more than 100: ${text}`);
  return value;
}

/**
 * Writes a number as plain decimal text without an exponent and without trailing zeros: '12', '0.3',
 * '-4.125'. Zero is '0'.
 * @param {number} value
 * @returns {string}
 */
export function formatDecimal(value) {
  const clean = Number(value.toPrecision(15));
  return String(clean === 0 ? 0 : clean);
}

/**
 * Writes a number with exactly `places` decimals, rounded half-up. Zero is written without a sign.
 * @param {number} value
 * @param {number} places
 * @returns {string}
 */
export function fixedDecimal(value, places) {
  const rounded = roundTo(value, places, 'half-up');
  return (rounded === 0 ? 0 : rounded).toFixed(places);
}
