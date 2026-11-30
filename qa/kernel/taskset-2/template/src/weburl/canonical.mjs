// One spelling per link.
//
// Customers paste the same link in many spellings: with and without tracking parameters, with the
// parameters in another order, with a fragment, with 'http' where the site only serves 'https'.
// The canonical form is what the depot compares and de-duplicates on.
import { ValidationError } from '../util/errors.mjs';
import { parse } from './parse.mjs';
import { withoutTracking } from './params.mjs';

/**
 * The canonical form of an http or https link. In this order:
 *
 *   1. with options.forceHttps, an http link becomes https;
 *   2. user name and password are removed;
 *   3. the fragment is removed;
 *   4. a trailing dot on the host name is removed;
 *   5. tracking parameters are removed (see withoutTracking; options.drop names further ones);
 *   6. the remaining parameters are sorted by name;
 *   7. with options.trimSlash, slashes at the end of a path longer than '/' are removed.
 *
 * Throws ValidationError BAD_ADDRESS, and NOT_A_WEB_LINK for an address that is not http or https.
 */
export function canonicalLink(address, options = {}) {
  let url = parse(address);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ValidationError('NOT_A_WEB_LINK', `Only http and https links have a canonical form: ${url.protocol}`);
  }
  if (options.forceHttps === true && url.protocol === 'http:') url.protocol = 'https:';
  url.username = '';
  url.password = '';
  url.hash = '';
  if (url.hostname.endsWith('.')) url.hostname = url.hostname.slice(0, -1);
  url = parse(withoutTracking(url.href, options.drop ?? []));
  url.searchParams.sort();
  if (options.trimSlash === true && url.pathname.length > 1 && url.pathname.endsWith('/')) {
    url.pathname = url.pathname.replace(/\/+$/, '');
  }
  return url.href;
}

/** Whether two links have the same canonical form. Links without a canonical form are never the same. */
export function sameLink(first, second, options = {}) {
  try {
    return canonicalLink(first, options) === canonicalLink(second, options);
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    return false;
  }
}

/**
 * The distinct links of a list: the canonical form of each link, once, in the order in which each
 * was first seen. Entries without a canonical form are left out.
 */
export function dedupeLinks(links, options = {}) {
  if (!Array.isArray(links)) throw new ValidationError('BAD_ADDRESS_LIST', 'A list of links is required');
  const seen = new Set();
  for (const link of links) {
    try {
      seen.add(canonicalLink(link, options));
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
    }
  }
  return [...seen];
}
