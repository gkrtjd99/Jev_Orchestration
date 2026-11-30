// Text that arrives in pieces over a serial or socket link.
//
// A piece may end in the middle of a character. Node's StringDecoder holds such a character back
// until it is complete; these functions say what each piece yields, in any Buffer encoding.
import { StringDecoder } from 'node:string_decoder';
import { ValidationError } from '../util/errors.mjs';
import { view } from './bytes.mjs';

const requireChunks = (chunks) => {
  if (!Array.isArray(chunks)) throw new ValidationError('BAD_LIST', 'A list of byte values is expected');
  return chunks;
};

/**
 * What each piece of a stream yields in `encoding` (utf8 when left out), and what is left when the
 * stream ends: { pieces, rest }.
 * Throws ValidationError BAD_LIST / BAD_BYTES, and what StringDecoder throws for the encoding.
 */
export function decodeStream(chunks, encoding) {
  requireChunks(chunks);
  const decoder = new StringDecoder(encoding);
  const pieces = chunks.map((chunk) => decoder.write(view(chunk)));
  return { pieces, rest: decoder.end() };
}

/** The whole text of a stream that arrived in pieces. Throws like decodeStream. */
export function joinStream(chunks, encoding) {
  const { pieces, rest } = decodeStream(chunks, encoding);
  return pieces.join('') + rest;
}

/** The normal name of an encoding as the stream functions know it. Throws what StringDecoder throws. */
export function streamEncoding(encoding) {
  return new StringDecoder(encoding).encoding;
}

/**
 * The lines of a stream that arrived in pieces: { lines, rest }. A line ends with LF; a CR before
 * it is dropped. `rest` is the text after the last line end.
 * Throws like decodeStream.
 */
export function streamLines(chunks, encoding) {
  requireChunks(chunks);
  const decoder = new StringDecoder(encoding);
  const lines = [];
  let open = '';
  const take = (text) => {
    const parts = (open + text).split('\n');
    open = parts.pop();
    for (const part of parts) lines.push(part.endsWith('\r') ? part.slice(0, -1) : part);
  };
  for (const chunk of chunks) take(decoder.write(view(chunk)));
  take(decoder.end());
  return { lines, rest: open };
}
