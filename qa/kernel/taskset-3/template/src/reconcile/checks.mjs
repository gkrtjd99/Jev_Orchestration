// Checks that report: one pair, a table of pairs, one record against a list of expectations.
import { refuse } from './errors.mjs';
import { RULES } from './rules.mjs';
import { verdictOf } from './verdict.mjs';

/**
 * The rule with the given name.
 * @param {unknown} name
 * @returns {(...args: unknown[]) => void}
 * @throws ValidationError UNKNOWN_RULE
 */
export function ruleNamed(name) {
  if (typeof name !== 'string' || !Object.hasOwn(RULES, name)) refuse('UNKNOWN_RULE');
  return RULES[name];
}

/**
 * Checks one pair of records.
 * @param {unknown} actual what our system has
 * @param {unknown} expected what the other system says
 * @param {{ rule?: string, note?: unknown }} [options] `rule` defaults to "strict". `note` is
 *   handed to the platform as the message of the difference; a note that is itself an error is
 *   thrown instead of the difference.
 * @returns {{ ok: true } | { ok: false, finding: object }}
 * @throws ValidationError BAD_OPTIONS, UNKNOWN_RULE
 */
export function checkRecords(actual, expected, options = {}) {
  if (options === null || typeof options !== 'object') refuse('BAD_OPTIONS');
  const rule = ruleNamed(options.rule ?? 'strict');
  const { note } = options;
  return verdictOf(() => rule(actual, expected, note));
}

/**
 * Checks a table of rows with one rule. A row is the list of arguments of one check, as the
 * import sheet has them: [actual, expected] or [actual, expected, note]. Rows are passed to the
 * rule as they are, so a row that is too short fails the way the platform makes it fail.
 * @param {string} ruleName
 * @param {unknown[][]} rows
 * @returns {Array<{ ok: true } | { ok: false, finding: object }>}
 * @throws ValidationError UNKNOWN_RULE, BAD_ROWS
 */
export function checkAll(ruleName, rows) {
  const rule = ruleNamed(ruleName);
  if (!Array.isArray(rows) || !rows.every(Array.isArray)) refuse('BAD_ROWS');
  return rows.map((row) => verdictOf(() => rule(...row)));
}

/**
 * Checks one record against a list of expectations and sorts their labels into passed and
 * failed.
 * @param {unknown} record
 * @param {Array<{ label: string, expected: unknown, rule?: string, note?: unknown }>} expectations
 *   `rule` defaults to "contains".
 * @returns {{ ok: boolean, passed: string[], failed: Array<{ label: string, finding: object }> }}
 * @throws ValidationError BAD_EXPECTATIONS, UNKNOWN_RULE
 */
export function auditRecord(record, expectations) {
  if (!Array.isArray(expectations)) refuse('BAD_EXPECTATIONS');
  const passed = [];
  const failed = [];
  for (const expectation of expectations) {
    if (expectation === null || typeof expectation !== 'object' || typeof expectation.label !== 'string') refuse('BAD_EXPECTATIONS');
    const verdict = checkRecords(record, expectation.expected, { rule: expectation.rule ?? 'contains', note: expectation.note });
    if (verdict.ok) passed.push(expectation.label);
    else failed.push({ label: expectation.label, finding: verdict.finding });
  }
  return { ok: failed.length === 0, passed, failed };
}
