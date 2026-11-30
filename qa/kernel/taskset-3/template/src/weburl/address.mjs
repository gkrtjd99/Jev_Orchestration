// Addresses in parsed form.
//
// The depot keeps addresses as text. Code that needs one of the parts (the host of an endpoint, the
// path of a document link) asks for the parsed form here and gets a plain record of text fields.
import { ValidationError } from '../util/errors.mjs';
import { parse, parseRelative } from './parse.mjs';

/** The fields of a parsed address, in the order they are listed in exports and reports. */
export const ADDRESS_FIELDS = Object.freeze([
  'href', 'origin', 'protocol', 'username', 'password', 'host', 'hostname', 'port', 'pathname', 'search', 'hash',
]);

/**
 * The parsed form of an address:
 *
 *   parseAddress('HTTPS://Depot.Example:443/a/../b?x=1#top')
 *   -> { href: 'https://depot.example/b?x=1#top', origin: 'https://depot.example', protocol: 'https:',
 *        username: '', password: '', host: 'depot.example', hostname: 'depot.example', port: '',
 *        pathname: '/b', search: '?x=1', hash: '#top' }
 *
 * Every field is text; a part the address does not have is the empty string. With `base`, `address`
 * may be a relative reference. The record is frozen.
 *
 * Throws ValidationError BAD_ADDRESS when the address cannot be parsed, BAD_BASE when `base` is given
 * and is not an absolute address.
 */
export function parseAddress(address, base) {
  const url = base === undefined ? parse(address) : parseRelative(address, base);
  const record = {};
  for (const field of ADDRESS_FIELDS) record[field] = url[field];
  return Object.freeze(record);
}

/** Whether `address` (read against `base`, when one is given) can be parsed. Never throws. */
export function isAddress(address, base) {
  if (typeof address !== 'string') return false;
  if (base !== undefined && typeof base !== 'string') return false;
  return base === undefined ? URL.canParse(address) : URL.canParse(address, base);
}

/** The normal spelling of an address: what is stored and compared. Throws ValidationError BAD_ADDRESS. */
export function normalizeAddress(address) {
  return parse(address).href;
}

/**
 * Normal spellings of a list of addresses, for imports. Entries that cannot be parsed are reported
 * instead of thrown:
 *
 *   normalizeAll(['HTTP://A.example', 'nonsense'])
 *   -> { addresses: ['http://a.example/'], rejected: [{ index: 1, value: 'nonsense' }] }
 */
export function normalizeAll(addresses) {
  if (!Array.isArray(addresses)) throw new ValidationError('BAD_ADDRESS_LIST', 'A list of addresses is required');
  const accepted = [];
  const rejected = [];
  addresses.forEach((value, index) => {
    if (isAddress(value)) accepted.push(parse(value).href);
    else rejected.push({ index, value });
  });
  return { addresses: accepted, rejected };
}
