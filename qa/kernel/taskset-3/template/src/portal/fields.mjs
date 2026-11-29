// Readers for the values a record is made of. Each returns the value in the form it is stored in, or throws
// a ValidationError with the code it was given.
import { ValidationError } from './errors.mjs';

const fail = (code) => { throw new ValidationError(code); };
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The input of a create or an update: a plain object with none but the listed fields. */
export function expectFields(input, allowed) {
  if (!isPlainObject(input)) fail('INVALID_INPUT');
  for (const name of Object.keys(input)) {
    if (!allowed.includes(name)) fail('UNKNOWN_FIELD');
  }
}

/** The version a caller last saw: a positive whole number. */
export function readVersion(value) {
  if (!Number.isInteger(value) || value < 1) fail('INVALID_VERSION');
  return value;
}

/** A name or label: composed form, runs of white space become one space, none at the ends, 1 to `max` characters. */
export function cleanText(value, code, { max = 120 } = {}) {
  if (typeof value !== 'string') fail(code);
  const text = value.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (text.length === 0 || text.length > max) fail(code);
  return text;
}

/** A code people type or scan: white space around it is dropped and letters are upper-cased before it is matched. */
export function cleanCode(value, pattern, code) {
  if (typeof value !== 'string') fail(code);
  const text = value.trim().toUpperCase();
  if (!pattern.test(text)) fail(code);
  return text;
}

const MAX_NOTES_LENGTH = 2000;

/** Free text that may be left out: null when it is absent or blank. */
export function cleanNotes(value, code) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') fail(code);
  const text = value.normalize('NFC').trim();
  if (text.length > MAX_NOTES_LENGTH) fail(code);
  return text.length === 0 ? null : text;
}

const TAG = /^[a-z0-9][a-z0-9-]{0,23}$/;
const MAX_TAGS = 8;

export function cleanTag(value, code) {
  if (typeof value !== 'string') fail(code);
  const tag = value.trim().toLowerCase();
  if (!TAG.test(tag)) fail(code);
  return tag;
}

/** A set of tags: each one cleaned, repeats dropped, in ascending order. */
export function cleanTags(value, code) {
  if (!Array.isArray(value)) fail(code);
  const tags = [...new Set(value.map((entry) => cleanTag(entry, code)))].sort();
  if (tags.length > MAX_TAGS) fail(code);
  return tags;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar day, "YYYY-MM-DD". The day has to exist. */
export function cleanDate(value, code) {
  const match = typeof value === 'string' ? DATE.exec(value) : null;
  if (match === null) fail(code);
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1000 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) fail(code);
  return value;
}

export const cleanOptionalDate = (value, code) => (value === undefined || value === null ? null : cleanDate(value, code));

/** One of a fixed list of values, exactly as listed. */
export function cleanEnum(value, allowed, code) {
  if (!allowed.includes(value)) fail(code);
  return value;
}

/** The id of another record. Whether that record exists is not this reader's business. */
export function cleanId(value, code) {
  if (typeof value !== 'string' || value.length === 0) fail(code);
  return value;
}

export const cleanOptionalId = (value, code) => (value === undefined || value === null ? null : cleanId(value, code));

export function cleanInteger(value, code, { min, max }) {
  if (!Number.isInteger(value) || value < min || value > max) fail(code);
  return value;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function cleanEmail(value, code) {
  if (typeof value !== 'string') fail(code);
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) fail(code);
  return email;
}
