// Text that came from a terminal (scanner consoles, carrier CLI tools) made safe for tickets.
import { stripVTControlCharacters } from 'node:util';
import { ValidationError } from '../util/errors.mjs';

/**
 * A text without terminal control sequences (colours, cursor movement, hyperlinks).
 *
 *   plainText('\u001b[31mFAILED\u001b[0m dock D7')   -> 'FAILED dock D7'
 *
 * Throws ValidationError BAD_TEXT when the argument is not text.
 */
export function plainText(text) {
  if (typeof text !== 'string') throw new ValidationError('BAD_TEXT', 'Text is required');
  return stripVTControlCharacters(text);
}

/** The lines of a terminal transcript without control sequences and without trailing spaces. Throws ValidationError BAD_TEXT. */
export function plainLines(text) {
  return plainText(text).split('\n').map((line) => line.trimEnd());
}
