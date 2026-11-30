// Signed links.
//
// Label and proof-of-delivery downloads are handed out as links that carry an expiry and a
// signature. The signature itself is made by the key service; this module produces the exact text
// that is signed and puts the signature on the link. Both sides must arrive at the same text, byte
// for byte, whatever spelling the link came in.
import { ValidationError } from '../util/errors.mjs';
import { parse } from './parse.mjs';

/** The query parameters that belong to the signature and are never part of the signed text. */
export const SIGNATURE_PARAMS = Object.freeze(['sig', 'sigalg']);

function unsigned(address) {
  const url = parse(address);
  if (url.protocol !== 'https:') throw new ValidationError('NOT_SIGNABLE', `Only https links are signed: ${url.protocol}`);
  if (url.username !== '' || url.password !== '') throw new ValidationError('NOT_SIGNABLE', 'Links with credentials are not signed');
  for (const name of SIGNATURE_PARAMS) url.searchParams.delete(name);
  url.hash = '';
  return url;
}

/**
 * The text that is signed for a link and a method. Four lines, joined by '\n':
 *
 *   the method in upper case
 *   the host, with the port when the link names one
 *   the path
 *   the query: every parameter except the signature's own, sorted by name, as a query string
 *
 *   signingText('https://dl.depot.example/labels/77.pdf?expires=1700000000&copy=2&sig=abc')
 *   -> 'GET\ndl.depot.example\n/labels/77.pdf\ncopy=2&expires=1700000000'
 *
 * Throws ValidationError BAD_ADDRESS, NOT_SIGNABLE for links that are not https or carry credentials,
 * BAD_METHOD for a method that is not a word of letters.
 */
export function signingText(address, method = 'GET') {
  if (typeof method !== 'string' || !/^[A-Za-z]+$/.test(method)) throw new ValidationError('BAD_METHOD', 'A request method is required');
  const url = unsigned(address);
  url.searchParams.sort();
  return [method.toUpperCase(), url.host, url.pathname, url.searchParams.toString()].join('\n');
}

/**
 * The link with a signature: any earlier signature and the fragment are removed, `expires` is set
 * when given (seconds since the epoch), and `sig` (and `sigalg`, when given) are added at the end.
 *
 * Throws ValidationError BAD_ADDRESS, NOT_SIGNABLE, BAD_SIGNATURE for a signature that is not
 * non-empty text, BAD_EXPIRY for an expiry that is not a whole number of seconds.
 */
export function signLink(address, signature, options = {}) {
  const url = unsigned(address);
  if (typeof signature !== 'string' || signature === '') throw new ValidationError('BAD_SIGNATURE', 'A signature is required');
  if (options.expires !== undefined) {
    if (!Number.isInteger(options.expires) || options.expires < 0) throw new ValidationError('BAD_EXPIRY', 'The expiry is a whole number of seconds');
    url.searchParams.set('expires', String(options.expires));
  }
  if (typeof options.algorithm === 'string') url.searchParams.append('sigalg', options.algorithm);
  url.searchParams.append('sig', signature);
  return url.href;
}

/**
 * The signature data of a link: { signature, algorithm, expires }.
 * signature and algorithm are null when absent; with several `sig` parameters the last one counts.
 * expires is a number, or null when absent or not a whole number.
 */
export function signatureOf(address) {
  const params = parse(address).searchParams;
  const signatures = params.getAll('sig');
  const expires = params.get('expires');
  return {
    signature: signatures.length === 0 ? null : signatures[signatures.length - 1],
    algorithm: params.get('sigalg'),
    expires: expires !== null && /^\d{1,15}$/.test(expires) ? Number(expires) : null,
  };
}
