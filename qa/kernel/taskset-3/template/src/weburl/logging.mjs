// Addresses that are safe to write to a log.
//
// Addresses carry secrets in three places: the user name and password, the query (tokens, signed
// links) and now and then the fragment. Logs keep none of them unless asked to.
import { format } from 'node:url';
import { ValidationError } from '../util/errors.mjs';
import { parse } from './parse.mjs';

/**
 * An address for the log: without user name and password, without fragment, and without query
 * unless options.keepQuery is true.
 *
 *   redactAddress('https://api:s3cret@carrier.example/v2/rates?token=abc#top')
 *   -> 'https://carrier.example/v2/rates'
 *
 * Throws ValidationError BAD_ADDRESS.
 */
export function redactAddress(address, options = {}) {
  const url = parse(address);
  return format(url, { auth: false, fragment: false, search: options.keepQuery === true });
}

const MASK = '***';

/**
 * An address for the log with the values of the named query parameters masked ('***') and the rest
 * of the query readable. Credentials and fragment are removed as in redactAddress.
 *
 *   maskParams('https://carrier.example/rates?zone=EU&token=abc', ['token'])
 *   -> 'https://carrier.example/rates?zone=EU&token=***'
 *
 * A parameter that occurs several times is masked once, in the place of its first occurrence.
 * Throws ValidationError BAD_ADDRESS, BAD_PARAM when `names` is not a list of text.
 */
export function maskParams(address, names) {
  const url = parse(address);
  if (!Array.isArray(names) || names.some((name) => typeof name !== 'string')) {
    throw new ValidationError('BAD_PARAM', 'A list of parameter names is required');
  }
  for (const name of names) {
    if (url.searchParams.has(name)) url.searchParams.set(name, MASK);
  }
  return format(url, { auth: false, fragment: false });
}

/** A short description of an address for log lines: 'https carrier.example:8443 /v2/rates'. */
export function describeAddress(address) {
  const url = parse(address);
  return [url.protocol.slice(0, -1), url.host === '' ? '-' : url.host, url.pathname === '' ? '-' : url.pathname].join(' ');
}
