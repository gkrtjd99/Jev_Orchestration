// Commodity codes of the Harmonized System and the prefix tables that refer to them.
// See docs/data-formats.md, "Commodity codes".
import { ValidationError } from '../util/errors.mjs';

const SEPARATORS = /[.\s]/g;

const invalid = (what, value) => new ValidationError('INVALID_HS_CODE', `not a ${what}: ${String(value)}`);

function digitsOf(text, what) {
  if (typeof text !== 'string') throw invalid(what, text);
  const digits = text.replace(SEPARATORS, '');
  if (!/^\d+$/.test(digits)) throw invalid(what, text);
  return digits;
}

function checkChapter(digits, what, original) {
  const chapter = Number(digits.slice(0, 2));
  if (chapter < 1 || chapter > 97) throw invalid(what, original);
}

/**
 * A commodity code as digits only: "8471.30.0000" and "8471 30 0000" become "8471300000".
 * A code has 6, 8 or 10 digits and starts with a chapter the office uses.
 * @throws {ValidationError} INVALID_HS_CODE
 */
export function normalizeHs(code) {
  const digits = digitsOf(code, 'commodity code');
  if (![6, 8, 10].includes(digits.length)) throw invalid('commodity code', code);
  checkChapter(digits, 'commodity code', code);
  return digits;
}

/**
 * A prefix of a table (tariff, excise, restrictions ...) as digits only. A prefix has 2, 4, 6, 8 or 10 digits.
 * @throws {ValidationError} INVALID_HS_CODE
 */
export function normalizePrefix(prefix) {
  const digits = digitsOf(prefix, 'commodity code prefix');
  if (digits.length < 2 || digits.length > 10 || digits.length % 2 !== 0) throw invalid('commodity code prefix', prefix);
  checkChapter(digits, 'commodity code prefix', prefix);
  return digits;
}

/** The two digits of the chapter, e.g. "84". */
export const chapterOf = (code) => normalizeHs(code).slice(0, 2);

/** True when the code falls under the prefix. Both may be written with dots. */
export const matchesPrefix = (code, prefix) => normalizeHs(code).startsWith(normalizePrefix(prefix));

/** Every entry whose `prefix` covers the code, in the order of the table. */
export const allMatching = (entries, code) => entries.filter((entry) => matchesPrefix(code, entry.prefix));

/**
 * The entry with the longest `prefix` that covers the code, or null when none does. The order of the table
 * does not matter, except that of several entries with the same prefix the first one in the table is taken.
 */
export function mostSpecific(entries, code) {
  let found = null;
  for (const entry of allMatching(entries, code)) {
    if (found === null || entry.prefix.length > found.prefix.length) found = entry;
  }
  return found;
}
