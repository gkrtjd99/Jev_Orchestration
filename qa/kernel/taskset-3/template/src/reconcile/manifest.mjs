// Manifest lines regardless of order.
//
// The carrier's manifest and the dock's manifest list the same consignments in whatever order
// each system likes. Two manifests agree when their lines can be paired off one to one.
import { isDeepStrictEqual } from 'node:util';
import { containsExpectation, sameRecordLoosely } from './compare.mjs';
import { refuse } from './errors.mjs';

const COMPARISONS = Object.freeze({
  strict: (left, right) => isDeepStrictEqual(left, right),
  shape: (left, right) => isDeepStrictEqual(left, right, true),
  loose: sameRecordLoosely,
});

/**
 * Pairs the lines of two manifests. Every line of the left manifest, in order, is paired with
 * the first line of the right manifest that is the same and not yet paired.
 * @param {unknown[]} left
 * @param {unknown[]} right
 * @param {{ comparison?: 'strict' | 'shape' | 'loose' }} [options] defaults to "strict"
 * @returns {{ same: boolean, pairs: Array<[number, number]>, onlyLeft: number[], onlyRight: number[] }}
 *   positions of the paired lines, and of the lines only one side has
 * @throws ValidationError BAD_MANIFEST, BAD_COMPARISON
 */
export function reconcileManifests(left, right, options = {}) {
  if (!Array.isArray(left) || !Array.isArray(right)) refuse('BAD_MANIFEST');
  const name = options?.comparison ?? 'strict';
  if (typeof name !== 'string' || !Object.hasOwn(COMPARISONS, name)) refuse('BAD_COMPARISON');
  const same = COMPARISONS[name];
  const taken = new Array(right.length).fill(false);
  const pairs = [];
  const onlyLeft = [];
  for (let i = 0; i < left.length; i += 1) {
    let partner = -1;
    for (let j = 0; j < right.length && partner === -1; j += 1) {
      if (!taken[j] && same(left[i], right[j])) partner = j;
    }
    if (partner === -1) onlyLeft.push(i);
    else { taken[partner] = true; pairs.push([i, partner]); }
  }
  const onlyRight = [];
  taken.forEach((used, j) => { if (!used) onlyRight.push(j); });
  return { same: onlyLeft.length === 0 && onlyRight.length === 0, pairs, onlyLeft, onlyRight };
}

/**
 * Drops the records that repeat an earlier one.
 * @param {unknown[]} records
 * @returns {{ records: unknown[], dropped: number[] }} the records kept (the very objects, in
 *   order) and the positions of the ones dropped
 * @throws ValidationError BAD_MANIFEST
 */
export function dedupeRecords(records) {
  if (!Array.isArray(records)) refuse('BAD_MANIFEST');
  const kept = [];
  const dropped = [];
  records.forEach((record, index) => {
    if (kept.some((earlier) => isDeepStrictEqual(earlier, record))) dropped.push(index);
    else kept.push(record);
  });
  return { records: kept, dropped };
}

/**
 * The position of the first line that contains everything the expectation states, or -1.
 * @param {unknown[]} lines
 * @param {unknown} expectation
 * @returns {number}
 * @throws ValidationError BAD_MANIFEST
 */
export function findLine(lines, expectation) {
  if (!Array.isArray(lines)) refuse('BAD_MANIFEST');
  for (let index = 0; index < lines.length; index += 1) {
    if (containsExpectation(lines[index], expectation)) return index;
  }
  return -1;
}
