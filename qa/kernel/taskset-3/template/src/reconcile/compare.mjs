// Yes/no answers. These never throw for a difference and never produce a finding; use
// checks.mjs when the difference has to be reported.
import { isDeepStrictEqual } from 'node:util';
import { RULES } from './rules.mjs';
import { isDiscrepancy } from './verdict.mjs';

const holds = (rule, left, right) => {
  try {
    rule(left, right);
  } catch (error) {
    if (!isDiscrepancy(error)) throw error;
    return false;
  }
  return true;
};

/**
 * True when the two records are deeply equal, types and prototypes included.
 * @param {unknown} left
 * @param {unknown} right
 * @returns {boolean}
 */
export function sameRecord(left, right) {
  return isDeepStrictEqual(left, right);
}

/**
 * True when the two records are deeply equal with `==` on the leaves. This is the comparison
 * for systems that export numbers as text.
 * @param {unknown} left
 * @param {unknown} right
 * @returns {boolean}
 */
export function sameRecordLoosely(left, right) {
  return holds(RULES.loose, left, right);
}

/**
 * True when the two records are deeply equal apart from their prototypes.
 * @param {unknown} left
 * @param {unknown} right
 * @returns {boolean}
 */
export function sameShape(left, right) {
  return isDeepStrictEqual(left, right, true);
}

/**
 * True when the record contains everything the expectation states. The record may have more.
 * @param {unknown} record
 * @param {unknown} expectation
 * @returns {boolean}
 */
export function containsExpectation(record, expectation) {
  return holds(RULES.contains, record, expectation);
}

/**
 * The index of the first candidate that is the same record as `wanted`, or -1.
 * @param {unknown[]} candidates
 * @param {unknown} wanted
 * @returns {number}
 */
export function indexOfRecord(candidates, wanted) {
  if (!Array.isArray(candidates)) return -1;
  return candidates.findIndex((candidate) => isDeepStrictEqual(candidate, wanted));
}
