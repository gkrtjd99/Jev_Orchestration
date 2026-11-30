// Character sets of carrier messages, by the labels the carriers put into their headers.
//
// Labels are those of the Encoding Standard, read as TextDecoder reads them (any case, white space
// around them). The depot accepts three character sets: utf-8, utf-16le and windows-1252, the last
// one also under its labels latin1, iso-8859-1 and ascii.
import { ValidationError } from '../util/errors.mjs';
import { plain, requireSize, view } from './bytes.mjs';

/** The character sets the depot accepts, by their standard names. */
export const SUPPORTED_CHARSETS = Object.freeze(['utf-8', 'utf-16le', 'windows-1252']);

function decoderFor(options) {
  const { charset = 'utf-8', fatal = false, ignoreBOM = false } = options;
  const decoder = new TextDecoder(charset, { fatal, ignoreBOM });
  if (!SUPPORTED_CHARSETS.includes(decoder.encoding)) throw new ValidationError('UNSUPPORTED_CHARSET', `The depot does not take ${decoder.encoding}`);
  return decoder;
}

/**
 * The standard name of the character set a label stands for.
 * Throws what TextDecoder throws for a label that is none, and ValidationError UNSUPPORTED_CHARSET
 * for a character set the depot does not accept.
 */
export function charsetName(label) {
  return decoderFor({ charset: label }).encoding;
}

/**
 * What a decoder made with these options reports about itself: { charset, fatal, ignoreBOM }.
 * Throws like charsetName.
 */
export function charsetInfo(options = {}) {
  const decoder = decoderFor(options);
  return { charset: decoder.encoding, fatal: decoder.fatal, ignoreBOM: decoder.ignoreBOM };
}

/**
 * The text of `bytes`. options: { charset = 'utf-8', fatal = false, ignoreBOM = false }.
 * Without `fatal`, bytes that are not text in the character set become U+FFFD; with it they are
 * TextDecoder's error. A byte order mark at the start is dropped unless `ignoreBOM` is set.
 * Throws ValidationError BAD_BYTES / UNSUPPORTED_CHARSET, and what TextDecoder throws.
 */
export function decodeBytes(bytes, options = {}) {
  const decoder = decoderFor(options);
  return decoder.decode(view(bytes));
}

/**
 * The text of a message that arrives in pieces: { pieces, text }. `pieces` holds what each piece
 * yields as it arrives (a character cut by the end of a piece is yielded with the piece that
 * completes it) followed by what the end of the stream yields; `text` is all of it.
 * Throws ValidationError BAD_LIST / BAD_BYTES / UNSUPPORTED_CHARSET, and what TextDecoder throws.
 */
export function decodeChunks(chunks, options = {}) {
  if (!Array.isArray(chunks)) throw new ValidationError('BAD_LIST', 'A list of byte values is expected');
  const decoder = decoderFor(options);
  const pieces = chunks.map((chunk) => decoder.decode(view(chunk), { stream: true }));
  pieces.push(decoder.decode());
  return { pieces, text: pieces.join('') };
}

/** The UTF-8 bytes of the argument as text, as TextEncoder writes them (a lone surrogate becomes U+FFFD). */
export function encodeUtf8(text) {
  return plain(new TextEncoder().encode(text));
}

/**
 * UTF-8 into a field of `capacity` bytes, whole characters only: { bytes, read, written }, `read`
 * counting the UTF-16 code units taken from `text` and `bytes` being the `written` bytes.
 * Throws ValidationError BAD_SIZE, and what TextEncoder throws for a text that is not a string.
 */
export function encodeUtf8Into(text, capacity) {
  const field = new Uint8Array(requireSize(capacity));
  const { read, written } = new TextEncoder().encodeInto(text, field);
  return { bytes: field.slice(0, written), read, written };
}

/**
 * The character set a byte order mark announces: 'utf-8', 'utf-16le', or null when the bytes start
 * with neither mark. Throws ValidationError BAD_BYTES.
 */
export function sniffCharset(bytes) {
  const buffer = view(bytes);
  if (buffer.length >= 3 && buffer.readUInt16BE(0) === 0xefbb && buffer.readUInt8(2) === 0xbf) return 'utf-8';
  if (buffer.length >= 2 && buffer.readUInt16LE(0) === 0xfeff) return 'utf-16le';
  return null;
}
