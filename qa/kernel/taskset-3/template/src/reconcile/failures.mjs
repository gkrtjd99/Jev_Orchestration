// Does a failing step fail the way it should?
//
// Import steps, carrier calls and postings are expected to fail in known ways: with an error of
// a certain class, with a message that matches a pattern, with certain fields (code, status),
// or in a way only a function of the caller can judge. The expectation is handed to the platform
// as it is; see the platform's rules for what each form means.
import assert from 'node:assert';
import { refuse } from './errors.mjs';
import { isDiscrepancy, verdictOf, verdictOfAsync } from './verdict.mjs';

/**
 * Runs the step and checks that it throws, and throws what is expected.
 * @param {() => unknown} step
 * @param {...unknown} expectation nothing, an error class, a pattern, an object of fields, a
 *   function that judges the error, optionally followed by a note; or only a note
 * @returns {{ ok: true } | { ok: false, finding: object }}
 */
export function checkFailure(step, ...expectation) {
  return verdictOf(() => assert.throws(step, ...expectation));
}

/**
 * Runs the step and checks that it does not throw (or does not throw what is described).
 * An error the description does not cover is thrown on.
 * @param {() => unknown} step
 * @param {...unknown} expectation
 * @returns {{ ok: true } | { ok: false, finding: object }}
 */
export function checkNoFailure(step, ...expectation) {
  return verdictOf(() => assert.doesNotThrow(step, ...expectation));
}

/**
 * checkFailure for steps that finish later: the step is a promise or a function returning one.
 * @param {Promise<unknown> | (() => Promise<unknown>)} step
 * @param {...unknown} expectation
 * @returns {Promise<{ ok: true } | { ok: false, finding: object }>}
 */
export function checkRejection(step, ...expectation) {
  return verdictOfAsync(() => assert.rejects(step, ...expectation));
}

/**
 * checkNoFailure for steps that finish later.
 * @param {Promise<unknown> | (() => Promise<unknown>)} step
 * @param {...unknown} expectation
 * @returns {Promise<{ ok: true } | { ok: false, finding: object }>}
 */
export function checkNoRejection(step, ...expectation) {
  return verdictOfAsync(() => assert.doesNotReject(step, ...expectation));
}

/**
 * True when an error that was already caught is what the expectation describes.
 * @param {unknown} error the caught value
 * @param {unknown} expectation an error class, a pattern, an object of fields or a function
 * @returns {boolean}
 */
export function matchesFailure(error, expectation) {
  try {
    assert.throws(() => { throw error; }, expectation);
  } catch (problem) {
    if (!isDiscrepancy(problem)) throw problem;
    return false;
  }
  return true;
}

/**
 * The label of the first entry of the table whose expectation the caught error meets, or null.
 * @param {unknown} error
 * @param {Array<[string, unknown]>} table [label, expectation] pairs, most specific first
 * @returns {string | null}
 * @throws ValidationError BAD_TABLE
 */
export function classifyFailure(error, table) {
  if (!Array.isArray(table) || !table.every((entry) => Array.isArray(entry) && typeof entry[0] === 'string')) refuse('BAD_TABLE');
  for (const [label, expectation] of table) {
    if (matchesFailure(error, expectation)) return label;
  }
  return null;
}
