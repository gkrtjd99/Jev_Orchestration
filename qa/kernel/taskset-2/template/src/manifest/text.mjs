// Turning an upload into text. See FORMAT.md, section 1.
import { ValidationError } from '../util/errors.mjs';

// A fatal decoder throws on malformed input instead of inserting U+FFFD.
const utf8 = new TextDecoder('utf-8', { fatal: true });

function decode(bytes) {
  try {
    return utf8.decode(bytes);
  } catch {
    throw new ValidationError('INVALID_ENCODING', 'The manifest is not valid UTF-8');
  }
}

/**
 * The manifest as text, without the byte order mark.
 * @param {string | Uint8Array} input what was uploaded: text, or the bytes of a UTF-8 file
 * @returns {string}
 */
export function toText(input) {
  // trimStart() takes the byte order mark as well: U+FEFF is white space to JavaScript.
  if (typeof input === 'string') return input.trimStart();
  if (input instanceof Uint8Array) return decode(input).trimStart();
  throw new ValidationError('INVALID_INPUT', 'A manifest is a string or a Uint8Array');
}
