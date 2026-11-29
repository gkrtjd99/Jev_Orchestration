// References against patterns, presence and absence.
import assert from 'node:assert';
import { verdictOf } from './verdict.mjs';

/**
 * Checks that a reference (a booking number, a seal number) has the form the pattern describes.
 * @param {unknown} text
 * @param {RegExp} pattern
 * @param {unknown} [note]
 * @returns {{ ok: true } | { ok: false, finding: object }}
 */
export function checkReference(text, pattern, note) {
  return verdictOf(() => assert.match(text, pattern, note));
}

/**
 * Checks that a reference does NOT have the form the pattern describes (test bookings, voided
 * seals).
 * @param {unknown} text
 * @param {RegExp} pattern
 * @param {unknown} [note]
 * @returns {{ ok: true } | { ok: false, finding: object }}
 */
export function checkNoReference(text, pattern, note) {
  return verdictOf(() => assert.doesNotMatch(text, pattern, note));
}

/**
 * Checks that a value is present (truthy). Called with nothing at all it reports that, too.
 * @param {...unknown} args the value, optionally followed by a note
 * @returns {{ ok: true } | { ok: false, finding: object }}
 */
export function checkPresent(...args) {
  return verdictOf(() => assert.ok(...args));
}

/**
 * Checks that a callback-style step left no error behind: the value must be null or undefined.
 * @param {unknown} value
 * @returns {{ ok: true } | { ok: false, finding: object }}
 */
export function checkAbsent(value) {
  return verdictOf(() => assert.ifError(value));
}

/**
 * The finding for a failure a person flagged by hand.
 * @param {unknown} [note]
 * @returns {{ ok: false, finding: object }}
 */
export function flagFailure(note) {
  return verdictOf(() => (note === undefined ? assert.fail() : assert.fail(note)));
}
