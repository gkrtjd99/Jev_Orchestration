// Messages of the carrier exchange.
//
//   Name: value CR LF        header lines, ASCII
//   ...
//   CR LF
//   body
//
// Two headers describe the body: Charset (a label, see charset.mjs; utf-8 when missing) and
// Transfer (plain, base64 or hex; plain when missing). A base64 body is broken into lines of 76
// characters; bodies in utf-16le start with a byte order mark.
import { ValidationError } from '../util/errors.mjs';
import { charsetName } from './charset.mjs';
import { plain, requireText, view } from './bytes.mjs';

const BUFFER_ENCODING = Object.freeze({ 'utf-8': 'utf8', 'utf-16le': 'utf16le', 'windows-1252': 'latin1' });
const TRANSFERS = Object.freeze(['plain', 'base64', 'hex']);
const HEADER_NAME = /^[A-Za-z][A-Za-z0-9-]*$/;
const HEADER_VALUE = /^[\x20-\x7e]*$/;

/**
 * The bytes of a message { headers, text, charset = 'utf-8', transfer = 'plain' }. Charset and
 * Transfer headers are added after the given ones. Text is written in the Buffer encoding of the
 * character set; for windows-1252 that is latin1, so characters above U+00FF lose their high bits.
 * Throws ValidationError BAD_MESSAGE / BAD_HEADER / BAD_TRANSFER / UNSUPPORTED_CHARSET, and what TextDecoder throws for the label.
 */
export function buildCarrierMessage(message) {
  if (message === null || typeof message !== 'object') throw new ValidationError('BAD_MESSAGE', 'A message is expected');
  const { headers = {}, text = '', charset = 'utf-8', transfer = 'plain' } = message;
  requireText(text, 'BAD_MESSAGE');
  if (headers === null || typeof headers !== 'object') throw new ValidationError('BAD_MESSAGE', 'Headers must be a record');
  if (!TRANSFERS.includes(transfer)) throw new ValidationError('BAD_TRANSFER', 'Transfer is plain, base64 or hex');
  const name = charsetName(charset);
  const lines = [];
  for (const [key, value] of Object.entries(headers)) {
    if (!HEADER_NAME.test(key) || typeof value !== 'string' || !HEADER_VALUE.test(value)) throw new ValidationError('BAD_HEADER', `Header ${key}`);
    lines.push(`${key}: ${value}`);
  }
  lines.push(`Charset: ${name}`, `Transfer: ${transfer}`, '', '');
  let body = Buffer.from(text, BUFFER_ENCODING[name]);
  if (name === 'utf-16le') body = Buffer.concat([Buffer.from([0xff, 0xfe]), body]);
  if (transfer === 'base64') body = Buffer.from(body.toString('base64').replace(/.{76}(?=.)/g, '$&\r\n'), 'latin1');
  else if (transfer === 'hex') body = Buffer.from(body.toString('hex'), 'latin1');
  return plain(Buffer.concat([Buffer.from(lines.join('\r\n'), 'latin1'), body]));
}

/**
 * A message read back: { headers, text }. Header names are lower-cased and a repeated header keeps
 * its last value; lines without a colon are ignored. The body is decoded as the two headers say,
 * leniently (see armor.mjs and charset.mjs), and a byte order mark is dropped.
 * Throws ValidationError BAD_BYTES / NO_BODY (no empty line) / BAD_TRANSFER / UNSUPPORTED_CHARSET, and what TextDecoder throws for the label.
 */
export function parseCarrierMessage(bytes) {
  const buffer = view(bytes);
  const split = buffer.indexOf('\r\n\r\n', 0, 'latin1');
  if (split === -1) throw new ValidationError('NO_BODY', 'No empty line after the headers');
  const headers = {};
  for (const line of buffer.toString('latin1', 0, split).split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  const transfer = Object.hasOwn(headers, 'transfer') ? headers.transfer : 'plain';
  if (!TRANSFERS.includes(transfer)) throw new ValidationError('BAD_TRANSFER', 'Transfer is plain, base64 or hex');
  const name = charsetName(Object.hasOwn(headers, 'charset') ? headers.charset : 'utf-8');
  let body = buffer.subarray(split + 4);
  if (transfer !== 'plain') body = Buffer.from(body.toString('latin1'), transfer);
  return { headers, text: new TextDecoder(name).decode(body) };
}
