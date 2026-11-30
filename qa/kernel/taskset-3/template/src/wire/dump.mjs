// Bytes made readable for the link log.
import { isUtf8 } from 'node:buffer';
import { ValidationError } from '../util/errors.mjs';
import { view } from './bytes.mjs';

const printable = (text) => text.replace(/[^\x20-\x7e]/g, '.');

/**
 * The classic dump, one line per `width` bytes (16 unless given):
 *   00000010  48 41 52 42 4f 52                                |HARBOR|
 * eight hexadecimal digits of offset, the bytes, and their ASCII form with a dot for everything
 * that is not printable.
 * Throws ValidationError BAD_BYTES / BAD_WIDTH (width must be a whole number from 1 to 64).
 */
export function hexDump(bytes, options = {}) {
  const { width = 16 } = options;
  if (!Number.isInteger(width) || width < 1 || width > 64) throw new ValidationError('BAD_WIDTH', 'The width must be a whole number from 1 to 64');
  const buffer = view(bytes);
  const lines = [];
  for (let at = 0; at < buffer.length; at += width) {
    const row = buffer.subarray(at, at + width);
    const offset = Buffer.alloc(4);
    offset.writeUInt32BE(at, 0);
    const pairs = row.toString('hex').replace(/../g, '$& ').trimEnd();
    lines.push(`${offset.toString('hex')}  ${pairs.padEnd(width * 3 - 1)}  |${printable(row.toString('latin1'))}|`);
  }
  return lines;
}

/**
 * A summary for the log: { length, hex, base64, ascii, text }. `ascii` is the 7-bit reading with
 * dots for what is not printable; `text` is the UTF-8 reading, or null when the bytes are not well-formed UTF-8.
 * Throws ValidationError BAD_BYTES.
 */
export function describeBytes(bytes) {
  const buffer = view(bytes);
  return {
    length: buffer.length,
    hex: buffer.toString('hex'),
    base64: buffer.toString('base64'),
    ascii: printable(buffer.toString('ascii')),
    text: isUtf8(buffer) ? buffer.toString('utf8') : null,
  };
}
