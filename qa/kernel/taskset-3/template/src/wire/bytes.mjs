// Internal: byte values as the subsystem takes them from callers and hands them back.
//
// Not part of the public API (see README.md). Inside the subsystem bytes are Buffers; no Buffer ever
// leaves it. Callers give a Uint8Array or a list of byte values and get a plain Uint8Array of their own.
import { ValidationError } from '../util/errors.mjs';

/** The largest buffer a function of this subsystem builds on request, in bytes. */
export const MAX_BYTES = 1 << 20;

const isByteList = (value) => Array.isArray(value) && value.every((item) => Number.isInteger(item) && item >= 0 && item <= 255);

/**
 * The caller's bytes as a Buffer, without copying a Uint8Array. For reading only.
 * Throws ValidationError(code) for anything that is not a Uint8Array or a list of whole numbers 0 to 255.
 */
export function view(input, code = 'BAD_BYTES') {
  if (input instanceof Uint8Array) return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (isByteList(input)) return Buffer.from(input);
  throw new ValidationError(code, 'Bytes must be a Uint8Array or a list of byte values');
}

/** A Buffer holding a private copy of the caller's bytes, for the functions that change bytes. */
export function copyOf(input, code = 'BAD_BYTES') {
  return Buffer.from(view(input, code));
}

/** What callers get back: a plain Uint8Array that shares nothing with the Buffer it is made from. */
export function plain(buffer) {
  return new Uint8Array(buffer);
}

/** Throws ValidationError(code) unless `text` is a string. */
export function requireText(text, code = 'BAD_TEXT') {
  if (typeof text !== 'string') throw new ValidationError(code, 'Text must be a string');
  return text;
}

/** Throws ValidationError(code) unless `size` is a whole number from 0 to MAX_BYTES. */
export function requireSize(size, code = 'BAD_SIZE') {
  if (!Number.isInteger(size) || size < 0 || size > MAX_BYTES) throw new ValidationError(code, `A size must be a whole number from 0 to ${MAX_BYTES}`);
  return size;
}
