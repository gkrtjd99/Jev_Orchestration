// Differences into verdicts and findings.
//
// The platform reports a difference by throwing an error whose code is ERR_ASSERTION. A verdict
// is what callers of this subsystem get instead; the error's message and rendered difference stay
// behind.
import { AssertionError } from 'node:assert';

/** The fields of a finding, in the order they are written. */
export const FINDING_FIELDS = Object.freeze(['name', 'code', 'generatedMessage', 'operator', 'actual', 'expected']);

/**
 * True when the error reports a difference (as opposed to a misuse or a caller's own failure).
 * @param {unknown} error
 * @returns {boolean}
 */
export const isDiscrepancy = (error) => error instanceof Error && error.code === 'ERR_ASSERTION';

/**
 * The finding for an error that reports a difference. `actual` and `expected` are the compared
 * values themselves.
 * @param {Error} error
 * @returns {{ name: string, code: string, generatedMessage: boolean, operator: string, actual: unknown, expected: unknown }}
 */
export function findingOf(error) {
  const finding = {};
  for (const field of FINDING_FIELDS) finding[field] = error[field];
  return finding;
}

/**
 * Runs a check and turns its outcome into a verdict. Errors that do not report a difference
 * are passed on.
 * @param {() => void} check
 * @returns {{ ok: true } | { ok: false, finding: object }}
 */
export function verdictOf(check) {
  try {
    check();
  } catch (error) {
    if (!isDiscrepancy(error)) throw error;
    return { ok: false, finding: findingOf(error) };
  }
  return { ok: true };
}

/**
 * verdictOf for checks that finish later.
 * @param {() => Promise<void>} check
 * @returns {Promise<{ ok: true } | { ok: false, finding: object }>}
 */
export async function verdictOfAsync(check) {
  try {
    await check();
  } catch (error) {
    if (!isDiscrepancy(error)) throw error;
    return { ok: false, finding: findingOf(error) };
  }
  return { ok: true };
}

/**
 * A finding that no comparison produced: an entry one side has and the other lacks.
 * @param {string} operator what went wrong, e.g. "missing"
 * @param {unknown} actual
 * @param {unknown} expected
 * @param {unknown} [note] a remark for the people reading the report
 * @returns {object}
 */
export function discrepancy(operator, actual, expected, note) {
  return findingOf(new AssertionError({ operator, actual, expected, message: note }));
}
