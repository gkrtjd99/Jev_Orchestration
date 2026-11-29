// References relative to a base, and redirect chains.
//
// Carrier portals answer with relative links all the time ('../label.pdf', '?page=2', '//cdn.../x'),
// and their redirects are relative more often than not. Everything is resolved the way a browser
// resolves it.
import { ValidationError } from '../util/errors.mjs';
import { parse, parseRelative } from './parse.mjs';

/**
 * `reference` resolved against `base`, as an absolute address in its normal spelling.
 *
 *   resolveReference('../label.pdf?copy=2', 'https://portal.example/shipments/77/view')
 *   -> 'https://portal.example/shipments/label.pdf?copy=2'
 *
 * Throws ValidationError BAD_BASE when the base is not an absolute address and BAD_REFERENCE when the
 * reference cannot be resolved against it.
 */
export function resolveReference(reference, base) {
  return parseRelative(reference, base, 'BAD_REFERENCE').href;
}

/**
 * Every reference of a page resolved against the page's address. A reference that cannot be resolved
 * is kept in the result with `address: null`, so the caller can report it by position.
 *
 * Throws ValidationError BAD_BASE for a bad base and BAD_REFERENCE_LIST when `references` is not a list.
 */
export function resolveAll(base, references) {
  parse(base, 'BAD_BASE');
  if (!Array.isArray(references)) throw new ValidationError('BAD_REFERENCE_LIST', 'A list of references is required');
  return references.map((reference) => {
    try {
      return { reference, address: parseRelative(reference, base, 'BAD_REFERENCE').href };
    } catch {
      return { reference, address: null };
    }
  });
}

const DEFAULT_MAX_HOPS = 5;

/**
 * Where a chain of redirects ends.
 *
 * `start` is the address that was requested, `locations` the Location values of the redirect
 * responses in the order they were received. Each location is resolved against the address before
 * it. The rules the carrier client follows:
 *
 *   * a location without a fragment keeps the fragment of the address before it;
 *   * a redirect may only lead to http or https (BAD_REDIRECT);
 *   * a redirect from https to http is refused (INSECURE_REDIRECT) unless options.allowDowngrade;
 *   * when a redirect leaves the origin, the user name and password are not carried along;
 *   * more than options.maxHops redirects (default 5) is TOO_MANY_REDIRECTS.
 *
 * Returns { address, hops } where hops are the addresses visited after `start`, in order.
 * Throws ValidationError with the codes above, BAD_ADDRESS for `start`, BAD_REDIRECT for a location
 * that cannot be resolved, BAD_LOCATION_LIST when `locations` is not a list.
 */
export function followRedirects(start, locations, options = {}) {
  let current = parse(start);
  if (!Array.isArray(locations)) throw new ValidationError('BAD_LOCATION_LIST', 'A list of locations is required');
  const maxHops = options.maxHops ?? DEFAULT_MAX_HOPS;
  if (locations.length > maxHops) throw new ValidationError('TOO_MANY_REDIRECTS', `More than ${maxHops} redirects`);
  const hops = [];
  for (const location of locations) {
    const next = parseRelative(location, current.href, 'BAD_REDIRECT');
    if (next.protocol !== 'http:' && next.protocol !== 'https:') {
      throw new ValidationError('BAD_REDIRECT', `Redirect to ${next.protocol} is not followed`);
    }
    if (current.protocol === 'https:' && next.protocol === 'http:' && options.allowDowngrade !== true) {
      throw new ValidationError('INSECURE_REDIRECT', 'Redirect from https to http');
    }
    if (next.hash === '' && current.hash !== '') next.hash = current.hash;
    if (next.origin !== current.origin) {
      next.username = '';
      next.password = '';
    }
    hops.push(next.href);
    current = next;
  }
  return { address: current.href, hops };
}
