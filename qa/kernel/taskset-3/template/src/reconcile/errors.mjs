// Refusing unusable input. Differences between records are never refused: they are findings
// (see verdict.mjs).
import { ValidationError } from '../util/errors.mjs';

/**
 * Throws a ValidationError with the given code.
 * @param {string} code
 * @returns {never}
 */
export function refuse(code) {
  throw new ValidationError(code);
}

/** True for values that can carry keyed entries: non-null objects that are not arrays. */
export const isKeyed = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
