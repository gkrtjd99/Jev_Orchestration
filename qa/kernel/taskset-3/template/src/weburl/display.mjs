// Addresses for people.
//
// Lists and labels show a link in a short, readable form: no scheme, no credentials, no query
// values, escapes resolved where that is safe.
import { ValidationError } from '../util/errors.mjs';
import { parse } from './parse.mjs';

function readable(segment) {
  try {
    const text = decodeURIComponent(segment);
    return /[\u0000-\u001f\u007f/\\]/.test(text) ? segment : text;
  } catch {
    return segment;
  }
}

/**
 * The parts of an address as they are shown: { host, segments, parameters, fragment }.
 *
 *   displayParts('https://www.carrier.example:8443/track/JD%200146/?lang=en&ref#status')
 *   -> { host: 'carrier.example:8443', segments: ['track', 'JD 0146'], parameters: ['lang', 'ref'], fragment: 'status' }
 *
 *   host        host and port, without a leading 'www.'
 *   segments    the non-empty parts of the path; an escape is resolved unless the result would
 *               contain a control character, a slash or a backslash, or cannot be read
 *   parameters  the distinct parameter names, in order of first appearance
 *   fragment    the fragment without '#', escapes resolved when they can be read; null when absent
 *
 * Only for addresses with a host. Throws ValidationError BAD_ADDRESS, NO_DISPLAY_FORM otherwise.
 */
export function displayParts(address) {
  const url = parse(address);
  if (url.host === '') throw new ValidationError('NO_DISPLAY_FORM', `Not an address with a host: ${url.protocol}`);
  let fragment = null;
  if (url.hash !== '') {
    fragment = url.hash.slice(1);
    try { fragment = decodeURIComponent(fragment); } catch { /* shown as written */ }
  }
  return {
    host: url.host.startsWith('www.') ? url.host.slice(4) : url.host,
    segments: url.pathname.split('/').filter((segment) => segment !== '').map(readable),
    parameters: [...new Set(url.searchParams.keys())],
    fragment,
  };
}

/**
 * One line for a list: 'carrier.example:8443 > track > JD 0146 ?lang&ref'.
 * With `max`, a longer line is cut to max characters, the last of which is '…'.
 */
export function displayLine(address, max) {
  const parts = displayParts(address);
  let line = [parts.host, ...parts.segments].join(' > ');
  if (parts.parameters.length > 0) line += ` ?${parts.parameters.join('&')}`;
  if (max !== undefined) {
    if (!Number.isInteger(max) || max < 2) throw new ValidationError('BAD_LENGTH', 'The length is a whole number from 2');
    if (line.length > max) line = `${line.slice(0, max - 1)}…`;
  }
  return line;
}
