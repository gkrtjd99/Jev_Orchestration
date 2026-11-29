// Stock counts of two systems.
//
// A count sheet is a Map or a plain object: stock key -> count record. Keys of a Map may be
// composite (for instance [depot, sku] or { sku, lot }); two composite keys name the same stock
// when they are the same record. The floor scanners export numbers as text, so counts are
// compared with the "loose" rule unless the caller says otherwise.
import { isDeepStrictEqual } from 'node:util';
import { ruleNamed } from './checks.mjs';
import { isKeyed, refuse } from './errors.mjs';
import { discrepancy, verdictOf } from './verdict.mjs';

const isMap = (value) => value instanceof Map;
const entriesOf = (sheet) => (isMap(sheet) ? [...sheet.entries()] : Object.entries(sheet));

// The position of the entry for `key` among `entries`, or -1. Identical keys win over equal ones.
function positionOf(entries, key, taken) {
  let position = entries.findIndex(([candidate], index) => !taken.has(index) && Object.is(candidate, key));
  if (position === -1 && key !== null && typeof key === 'object') {
    position = entries.findIndex(([candidate], index) => !taken.has(index) && isDeepStrictEqual(candidate, key));
  }
  return position;
}

/**
 * Reconciles our count sheet with theirs.
 * @param {Map<unknown, unknown> | Record<string, unknown>} ours
 * @param {Map<unknown, unknown> | Record<string, unknown>} theirs
 * @param {{ rule?: string, note?: unknown }} [options] `rule` defaults to "loose"
 * @returns {{ clean: boolean, matched: unknown[],
 *   mismatched: Array<{ key: unknown, finding: object }>,
 *   missing: Array<{ key: unknown, finding: object }>,
 *   unexpected: Array<{ key: unknown, finding: object }> }}
 *   `matched` lists our keys whose counts agree; `mismatched` the ones whose counts differ;
 *   `missing` our keys they do not have (operator "missing"); `unexpected` their keys we do not
 *   have (operator "unexpected").
 * @throws ValidationError BAD_SHEET, BAD_OPTIONS, UNKNOWN_RULE
 */
export function reconcileCounts(ours, theirs, options = {}) {
  if (!isKeyed(ours) || !isKeyed(theirs)) refuse('BAD_SHEET');
  if (options === null || typeof options !== 'object') refuse('BAD_OPTIONS');
  const rule = ruleNamed(options.rule ?? 'loose');
  const { note } = options;
  const theirEntries = entriesOf(theirs);
  const taken = new Set();
  const report = { clean: true, matched: [], mismatched: [], missing: [], unexpected: [] };
  for (const [key, count] of entriesOf(ours)) {
    const position = positionOf(theirEntries, key, taken);
    if (position === -1) {
      report.missing.push({ key, finding: discrepancy('missing', count, undefined, note) });
      continue;
    }
    taken.add(position);
    const verdict = verdictOf(() => rule(count, theirEntries[position][1], note));
    if (verdict.ok) report.matched.push(key);
    else report.mismatched.push({ key, finding: verdict.finding });
  }
  theirEntries.forEach(([key, count], index) => {
    if (!taken.has(index)) report.unexpected.push({ key, finding: discrepancy('unexpected', undefined, count, note) });
  });
  report.clean = report.mismatched.length === 0 && report.missing.length === 0 && report.unexpected.length === 0;
  return report;
}

/**
 * The keys of a count sheet that occur more than once as composite keys (equal but not
 * identical), each with the positions it occurs at. A plain-object sheet never has any.
 * @param {Map<unknown, unknown> | Record<string, unknown>} sheet
 * @returns {Array<{ key: unknown, positions: number[] }>}
 * @throws ValidationError BAD_SHEET
 */
export function duplicateKeys(sheet) {
  if (!isKeyed(sheet)) refuse('BAD_SHEET');
  const keys = entriesOf(sheet).map(([key]) => key);
  const seen = new Set();
  const duplicates = [];
  keys.forEach((key, index) => {
    if (seen.has(index)) return;
    const positions = [index];
    for (let later = index + 1; later < keys.length; later += 1) {
      if (!seen.has(later) && isDeepStrictEqual(key, keys[later])) { positions.push(later); seen.add(later); }
    }
    if (positions.length > 1) duplicates.push({ key, positions });
  });
  return duplicates;
}
