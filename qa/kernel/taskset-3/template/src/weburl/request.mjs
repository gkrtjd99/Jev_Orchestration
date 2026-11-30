// What the carrier client needs to open a connection.
//
// The client is built on the platform's http and https modules, which take a record of options
// rather than an address.
import { urlToHttpOptions } from 'node:url';
import { ValidationError } from '../util/errors.mjs';
import { DEFAULT_PORTS, parse } from './parse.mjs';

/**
 * The connection options for an http or https address:
 *
 *   requestOptions('https://api:s3cret@carrier.example/v2/rates?zone=EU#top')
 *   -> { protocol: 'https:', hostname: 'carrier.example', port: 443, path: '/v2/rates?zone=EU',
 *        auth: 'api:s3cret', headers: { host: 'carrier.example' } }
 *
 *   hostname  the host as a socket wants it: an IPv6 address without its brackets
 *   port      a number, the default of the protocol when the address names none
 *   path      path and query, as they go on the request line
 *   auth      'user:password' in clear text; absent when the address has neither
 *   headers   the Host header: the host as the address spells it, with the port when it names one
 *
 * Throws ValidationError BAD_ADDRESS, NOT_A_WEB_LINK for other protocols, BAD_CREDENTIALS when the
 * user name or password is not text once its escapes are resolved. The record is not frozen: the
 * client adds to it.
 */
export function requestOptions(address) {
  const url = parse(address);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ValidationError('NOT_A_WEB_LINK', `The carrier client speaks http and https: ${url.protocol}`);
  }
  let options;
  try {
    options = urlToHttpOptions(url);
  } catch {
    throw new ValidationError('BAD_CREDENTIALS', 'The credentials of the address cannot be read');
  }
  const result = {
    protocol: options.protocol,
    hostname: options.hostname,
    port: options.port ?? DEFAULT_PORTS[url.protocol],
    path: options.path,
  };
  if (options.auth !== undefined) result.auth = options.auth;
  result.headers = { host: url.host };
  return result;
}

/**
 * The request line target and the authority of an address, for the request log:
 *   requestTarget('https://carrier.example:8443/v2/rates?zone=EU#top')
 *   -> { authority: 'carrier.example:8443', target: '/v2/rates?zone=EU' }
 */
export function requestTarget(address) {
  const url = parse(address);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ValidationError('NOT_A_WEB_LINK', `The carrier client speaks http and https: ${url.protocol}`);
  }
  return { authority: url.host, target: `${url.pathname}${url.search}` };
}
