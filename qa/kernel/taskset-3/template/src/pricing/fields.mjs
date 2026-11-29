// Small predicates shared by the card and request validation.
import { dec, isZero } from './decimal.mjs';

const UNSIGNED_DECIMAL = /^\d{1,12}(?:\.\d+)?$/;

/** Decimal text that is not negative and has at most `maxDecimals` decimals. */
export function isAmountText(value, maxDecimals) {
  if (typeof value !== 'string' || !UNSIGNED_DECIMAL.test(value)) return false;
  const point = value.indexOf('.');
  return point === -1 || value.length - point - 1 <= maxDecimals;
}

/** Like isAmountText, and greater than zero. */
export const isPositiveText = (value, maxDecimals) => isAmountText(value, maxDecimals) && !isZero(dec(value));

/** A percentage: not negative, up to four decimals. */
export const isPercentText = (value) => isAmountText(value, 4);

export const isNonEmptyString = (value) => typeof value === 'string' && value !== '';

export const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
