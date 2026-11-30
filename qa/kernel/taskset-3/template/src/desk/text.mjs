// Free text that operators type: notes on a command and names of people.
import { ValidationError } from '../util/errors.mjs';

/** Longest note, counted in characters as a person counts them (code points), after tidying. */
export const MAX_NOTE = 280;
/** Longest name of a person. */
export const MAX_NAME = 80;

/** Composed form, runs of white space as one blank, no blanks at the ends. */
function tidy(text) {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

const length = (text) => [...text].length;

/**
 * The note of a command. Every command takes one and none requires it.
 *
 * A note that is missing, null or blank is no note: null. Otherwise the tidied text is what goes into
 * the journal, so that the same remark typed twice reads the same.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function readNote(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new ValidationError('INVALID_NOTE', 'a note is text');
  const note = tidy(value);
  if (length(note) > MAX_NOTE) throw new ValidationError('NOTE_TOO_LONG', `a note has at most ${MAX_NOTE} characters`);
  return note === '' ? null : note;
}

/**
 * The name of a person as it stands on an identity document.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function readName(value) {
  if (typeof value !== 'string') throw new ValidationError('INVALID_NAME', 'a name is text');
  const name = tidy(value);
  if (name === '' || length(name) > MAX_NAME) throw new ValidationError('INVALID_NAME', `a name has 1 to ${MAX_NAME} characters`);
  return name;
}
