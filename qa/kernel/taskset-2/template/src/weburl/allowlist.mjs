// Where the carrier client may connect.
//
// Outbound requests are limited to the addresses on an allow list that operations maintains per
// tenant. An entry is an address prefix: an origin, optionally followed by a path below which
// everything is allowed.
import { ValidationError } from '../util/errors.mjs';
import { parse } from './parse.mjs';

/**
 * An allow list entry in its stored form: { origin, path }.
 *
 *   allowEntry('HTTPS://API.Carrier.Example:443/v2')  -> { origin: 'https://api.carrier.example', path: '/v2/' }
 *
 * The path always ends with '/'. An entry must be an http or https address without credentials,
 * query and fragment; anything else is ValidationError BAD_ALLOW_ENTRY (BAD_ADDRESS when it cannot
 * be parsed at all).
 */
export function allowEntry(entry) {
  const url = parse(entry);
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username !== '' || url.password !== ''
    || url.search !== '' || url.hash !== '' || entry.includes('?') || entry.includes('#')) {
    throw new ValidationError('BAD_ALLOW_ENTRY', `Not an allow list entry: ${entry}`);
  }
  return Object.freeze({ origin: url.origin, path: url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/` });
}

/**
 * Whether an address is covered by an allow list (a list of entries as text).
 *
 * An address is covered by an entry when it has the entry's origin and its path is the entry's path
 * or lies below it; '/v2' covers '/v2', '/v2/' and '/v2/rates', not '/v20'. The address is compared
 * as it is parsed, so '/v2/../admin' is '/admin'. Addresses with credentials are never covered.
 *
 * Throws ValidationError BAD_ADDRESS for the address, BAD_ALLOW_ENTRY or BAD_ADDRESS for an entry,
 * BAD_ALLOW_LIST when `entries` is not a list.
 */
export function isAllowed(address, entries) {
  const url = parse(address);
  if (!Array.isArray(entries)) throw new ValidationError('BAD_ALLOW_LIST', 'A list of entries is required');
  const stored = entries.map(allowEntry);
  if (url.username !== '' || url.password !== '') return false;
  const path = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
  return stored.some((entry) => entry.origin === url.origin && path.startsWith(entry.path));
}

/**
 * The first entry of a list that covers an address, as it was written, or null.
 * Same errors as isAllowed.
 */
export function coveringEntry(address, entries) {
  if (!Array.isArray(entries)) throw new ValidationError('BAD_ALLOW_LIST', 'A list of entries is required');
  parse(address);
  entries.forEach(allowEntry);
  return entries.find((entry) => isAllowed(address, [entry])) ?? null;
}
