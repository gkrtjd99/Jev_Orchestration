// Finding markers in a byte stream.
//
// A marker is a byte value, text in an encoding, or bytes. Start positions are Buffer's: negative
// ones count from the end, and anything that is not a number means "from the start" (or, searching
// backwards, "from the end").
import { ValidationError } from '../util/errors.mjs';
import { plain, view } from './bytes.mjs';

/** Position of the first `value` at or after `from`, -1 when there is none. Throws ValidationError BAD_BYTES and Buffer's errors. */
export function indexOfBytes(bytes, value, from, encoding) {
  return view(bytes).indexOf(value, from, encoding);
}

/** Position of the last `value` that starts at or before `from`, -1 when there is none. */
export function lastIndexOfBytes(bytes, value, from, encoding) {
  return view(bytes).lastIndexOf(value, from, encoding);
}

/** True when `value` occurs at or after `from`. */
export function includesBytes(bytes, value, from, encoding) {
  return view(bytes).includes(value, from, encoding);
}

// A separator as bytes: text in an encoding, or bytes. It must not be empty.
function separatorOf(separator, encoding) {
  const needle = typeof separator === 'string' ? Buffer.from(separator, encoding) : view(separator, 'BAD_SEPARATOR');
  if (needle.length === 0) throw new ValidationError('BAD_SEPARATOR', 'A separator must not be empty');
  return needle;
}

/**
 * The pieces of `bytes` between occurrences of `separator` (text in `encoding`, or bytes), in order.
 * There is always one piece more than there are separators; pieces may be empty.
 * Throws ValidationError BAD_BYTES / BAD_SEPARATOR, and what Buffer throws for the encoding.
 */
export function splitBytes(bytes, separator, encoding) {
  const buffer = view(bytes);
  const needle = separatorOf(separator, encoding);
  const pieces = [];
  let from = 0;
  for (let at = buffer.indexOf(needle, from); at !== -1; at = buffer.indexOf(needle, from)) {
    pieces.push(plain(buffer.subarray(from, at)));
    from = at + needle.length;
  }
  pieces.push(plain(buffer.subarray(from)));
  return pieces;
}

/** How often `separator` occurs in `bytes`, not counting overlapping occurrences. Throws like splitBytes. */
export function countBytes(bytes, separator, encoding) {
  const buffer = view(bytes);
  const needle = separatorOf(separator, encoding);
  let count = 0;
  for (let at = buffer.indexOf(needle, 0); at !== -1; at = buffer.indexOf(needle, at + needle.length)) count += 1;
  return count;
}
