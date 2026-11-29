// Binary data as text: hexadecimal, base64, and the strict ASCII armor of the carrier portals.
//
// There are two families. The Buffer encodings (hex, base64, base64url) read whatever they are
// given and never fail. The armor functions are the web platform's btoa and atob: they reject what
// is not exactly right, and the portals rely on that.
import { ValidationError } from '../util/errors.mjs';
import { plain, requireText, view } from './bytes.mjs';

/** Lower-case hexadecimal digits of the bytes. Throws ValidationError BAD_BYTES. */
export function toHex(bytes) {
  return view(bytes).toString('hex');
}

/** The bytes of hexadecimal text, up to the first pair that is not two digits. Throws ValidationError BAD_TEXT. */
export function fromHex(text) {
  return plain(Buffer.from(requireText(text), 'hex'));
}

/** Like fromHex, but text that is not hexadecimal digits from start to end is ValidationError BAD_HEX. */
export function parseHex(text) {
  const buffer = Buffer.from(requireText(text), 'hex');
  if (buffer.length * 2 !== text.length) throw new ValidationError('BAD_HEX', 'Hexadecimal digits in pairs are expected');
  return plain(buffer);
}

/**
 * Base64 of the bytes. options: { urlSafe = false, lineLength = 0 }; the URL-safe form has no
 * padding, and a line length above 0 breaks the text into lines of that many characters joined by CR LF.
 * Throws ValidationError BAD_BYTES / BAD_LINE_LENGTH.
 */
export function toBase64(bytes, options = {}) {
  const { urlSafe = false, lineLength = 0 } = options;
  if (!Number.isInteger(lineLength) || lineLength < 0) throw new ValidationError('BAD_LINE_LENGTH', 'The line length must be a whole number, 0 or more');
  const text = view(bytes).toString(urlSafe ? 'base64url' : 'base64');
  if (lineLength === 0) return text;
  const lines = [];
  for (let at = 0; at < text.length; at += lineLength) lines.push(text.slice(at, at + lineLength));
  return lines.join('\r\n');
}

/** The bytes of base64 text in either alphabet, read as leniently as Buffer reads it. Throws ValidationError BAD_TEXT. */
export function fromBase64(text) {
  return plain(Buffer.from(requireText(text), 'base64'));
}

/** Armor: the argument, as text of characters up to U+00FF, in base64. Throws what btoa throws. */
export function armor(text) {
  return btoa(text);
}

/** Armor removed: the text behind strict base64. Throws what atob throws. */
export function dearmor(text) {
  return atob(text);
}

/** Armor of a byte value. Throws ValidationError BAD_BYTES. */
export function armorBytes(bytes) {
  return btoa(view(bytes).toString('latin1'));
}

/** The byte value behind armor. Throws what atob throws. */
export function dearmorBytes(text) {
  return plain(Buffer.from(atob(text), 'latin1'));
}
