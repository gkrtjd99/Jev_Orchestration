// Text fields: text into bytes and bytes into text, in the encodings the links use.
//
// Encodings are named as Node names them: utf8 (the default), utf16le / ucs2, latin1 / binary, ascii,
// hex, base64 and base64url, in any spelling Node accepts. The partners of the depot are not careful:
// scanners send half characters, carriers pad base64 as they please. Reading is therefore as lenient as
// Buffer is, and exactly as lenient, because both ends of a link have to agree on what a field holds.
import { isAscii, isUtf8 } from 'node:buffer';
import { copyOf, plain, requireSize, requireText, view } from './bytes.mjs';

/**
 * The bytes of `text` in `encoding`.
 * Throws ValidationError BAD_TEXT when `text` is not a string, and what Buffer throws for the encoding.
 */
export function encodeText(text, encoding) {
  return plain(Buffer.from(requireText(text), encoding));
}

/**
 * The text of bytes[start .. end) in `encoding`; the whole of `bytes` when the positions are left out.
 * Throws ValidationError BAD_BYTES, and what Buffer throws for the encoding.
 */
export function decodeText(bytes, encoding, start, end) {
  return view(bytes).toString(encoding, start, end);
}

/** How many bytes `text` takes in `encoding`, as Buffer counts them. Throws ValidationError BAD_TEXT. */
export function textByteLength(text, encoding) {
  return Buffer.byteLength(requireText(text), encoding);
}

/** True when `name` names an encoding. */
export function isKnownEncoding(name) {
  return Buffer.isEncoding(name);
}

/** `text` read in encoding `from` and written out in encoding `to` (for example hex to base64). */
export function recodeText(text, from, to) {
  return Buffer.from(requireText(text), from).toString(to);
}

/** True when the bytes are well-formed UTF-8. Throws ValidationError BAD_BYTES. */
export function isWellFormedUtf8(bytes) {
  return isUtf8(view(bytes));
}

/** True when no byte has its high bit set. Throws ValidationError BAD_BYTES. */
export function isSevenBit(bytes) {
  return isAscii(view(bytes));
}

/**
 * As much of `text` as fits into `maxBytes` bytes in `encoding`, never cutting a character in two:
 * { bytes, text, written } with the bytes, the text they read back as, and their number.
 * Throws ValidationError BAD_TEXT / BAD_SIZE, and what Buffer throws for the encoding.
 */
export function fitText(text, maxBytes, encoding) {
  requireText(text);
  const buffer = Buffer.alloc(requireSize(maxBytes));
  const written = buffer.write(text, 0, maxBytes, encoding);
  return { bytes: plain(buffer.subarray(0, written)), text: buffer.toString(encoding, 0, written), written };
}

/**
 * Writes `text` into a copy of `bytes` at `offset`, using at most `length` bytes, in `encoding`:
 * { bytes, written }. Offset, length and encoding are Buffer's: they may be left out, and what Buffer
 * rejects is rejected with its error.
 * Throws ValidationError BAD_BYTES / BAD_TEXT.
 */
export function writeText(bytes, text, offset, length, encoding) {
  const buffer = copyOf(bytes);
  const written = buffer.write(requireText(text), offset, length, encoding);
  return { bytes: plain(buffer), written };
}
