// Argument checks shared by the billing modules.
import { ValidationError } from '../util/errors.mjs';

/** A whole number of at least 1 (instalments, parts, periods). Throws ValidationError BAD_COUNT. */
export function requireCount(value, label) {
  if (!Number.isInteger(value) || value < 1) {
    throw new ValidationError('BAD_COUNT', `${label} must be a whole number of at least 1`);
  }
  return value;
}

/** A whole number of at least 0 (days, basis points). Throws ValidationError BAD_COUNT. */
export function requireWhole(value, label) {
  if (!Number.isInteger(value) || value < 0) {
    throw new ValidationError('BAD_COUNT', `${label} must be a whole number that is not negative`);
  }
  return value;
}

/** An array. Throws ValidationError BAD_LIST. */
export function requireList(value, label) {
  if (!Array.isArray(value)) throw new ValidationError('BAD_LIST', `${label} must be a list`);
  return value;
}

/** An array with at least one element. Throws ValidationError BAD_LIST. */
export function requireFilledList(value, label) {
  if (requireList(value, label).length === 0) throw new ValidationError('BAD_LIST', `${label} must not be empty`);
  return value;
}

/** A plain object. Throws ValidationError BAD_RECORD. */
export function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError('BAD_RECORD', `${label} must be an object`);
  }
  return value;
}

/** A non-empty string (identifiers, account names). Throws ValidationError BAD_TEXT. */
export function requireText(value, label) {
  if (typeof value !== 'string' || value === '') throw new ValidationError('BAD_TEXT', `${label} must be text`);
  return value;
}

/** Orders text by code unit, the order identifiers are listed in everywhere. */
export const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
