// Parcel references: the number on the desk label, "DSK-" and six digits.
import { ValidationError } from '../util/errors.mjs';

const REF = /^DSK-\d{6}$/;

/** How many parcels one command may name. A trolley takes twenty. */
export const MAX_BATCH = 20;

/** The reference of the n-th parcel the desk took in. */
export function formatRef(number) {
  return `DSK-${String(number).padStart(6, '0')}`;
}

/**
 * A reference as it is typed or scanned. Hand scanners send lower case and stray blanks, so both are
 * forgiven; everything behind this function sees the label form only.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function parseRef(value) {
  if (typeof value !== 'string') throw new ValidationError('INVALID_REF', 'a parcel reference is text');
  const ref = value.trim().toUpperCase();
  if (!REF.test(ref)) throw new ValidationError('INVALID_REF', `not a parcel reference: ${value}`);
  return ref;
}

/**
 * The references of a command that works on several parcels at once.
 *
 * The caller's list is left alone. What comes back is a new list in ascending order; a command works
 * through its parcels in that order whatever order they were scanned in, so that the same trolley gives
 * the same journal. Naming a parcel twice is a mistake of the operator and is not silently repaired.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
export function parseRefs(value) {
  if (!Array.isArray(value) || value.length === 0) throw new ValidationError('INVALID_REFS', 'refs is a list with at least one parcel reference');
  if (value.length > MAX_BATCH) throw new ValidationError('TOO_MANY_REFS', `at most ${MAX_BATCH} parcels per command`);
  const refs = value.map(parseRef);
  if (new Set(refs).size !== refs.length) throw new ValidationError('DUPLICATE_REF', 'a parcel is named twice');
  return refs.sort();
}
