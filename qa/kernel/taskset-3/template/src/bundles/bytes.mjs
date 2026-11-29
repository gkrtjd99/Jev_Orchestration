// Internal: small helpers for byte strings.
import { ValidationError } from '../util/errors.mjs';

/**
 * The bytes of a Buffer or Uint8Array as a Buffer over the same memory. Anything else is a
 * ValidationError with the given code: the parsers of this subsystem read binary input only.
 */
export function view(bytes, code) {
  if (!(bytes instanceof Uint8Array)) throw new ValidationError(code, 'expected a Buffer or Uint8Array');
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** A 32-bit number as eight lower-case hexadecimal digits. */
export const hex32 = (value) => (value >>> 0).toString(16).padStart(8, '0');

/** How many bytes a payload has once it is written out: text counts as UTF-8. */
export function byteLength(data) {
  return typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength;
}

/** A 32-bit little-endian number as four bytes. */
export function u32le(value) {
  const out = Buffer.alloc(4);
  out.writeUInt32LE(value >>> 0, 0);
  return out;
}
