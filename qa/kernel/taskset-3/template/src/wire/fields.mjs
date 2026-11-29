// Fixed-width fields: filling, allocating and padding.
import { ValidationError } from '../util/errors.mjs';
import { MAX_BYTES, copyOf, plain, requireSize, requireText } from './bytes.mjs';

/**
 * A copy of `bytes` with [start .. end) filled with `value`: a byte value, text in `encoding`
 * (repeated as often as it fits, the last repetition cut off), or bytes (repeated likewise).
 * Positions and encoding are Buffer's, and so are the errors.
 * Throws ValidationError BAD_BYTES.
 */
export function fillBytes(bytes, value, start, end, encoding) {
  const buffer = copyOf(bytes);
  buffer.fill(value, start, end, encoding);
  return plain(buffer);
}

/**
 * `size` bytes, zero or filled with `fill` (see fillBytes).
 * Throws ValidationError TOO_LONG for more than MAX_BYTES, and what Buffer throws for a size it does not take.
 */
export function allocBytes(size, fill, encoding) {
  if (typeof size === 'number' && size > MAX_BYTES) throw new ValidationError('TOO_LONG', `At most ${MAX_BYTES} bytes`);
  return plain(Buffer.alloc(size, fill, encoding));
}

/**
 * `text` as a field of exactly `width` bytes: cut off when it is longer (in the middle of a
 * character if need be), otherwise padded with `pad` on the right, or on the left with align: 'right'.
 * options: { encoding = 'latin1', pad = ' ', align = 'left' }
 * Throws ValidationError BAD_TEXT / BAD_SIZE / BAD_ALIGN, and what Buffer throws for encoding and pad.
 */
export function padText(text, width, options = {}) {
  const { encoding = 'latin1', pad = ' ', align = 'left' } = options;
  requireText(text);
  requireSize(width);
  if (align !== 'left' && align !== 'right') throw new ValidationError('BAD_ALIGN', 'align must be "left" or "right"');
  const field = Buffer.alloc(width, pad, encoding);
  const body = Buffer.from(text, encoding);
  if (body.length >= width) body.copy(field, 0, 0, width);
  else body.copy(field, align === 'right' ? width - body.length : 0);
  return plain(field);
}
