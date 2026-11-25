// Tracking links of the carrier portals.
//
// Every carrier has a portal page per consignment: the portal's address followed by the carrier's
// reference. References are whatever the carrier prints on the label, so they are put into the path
// as they are and the address takes care of spelling them.
import { ValidationError } from '../util/errors.mjs';
import { parse } from './parse.mjs';

const webOnly = (url) => {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ValidationError('NOT_A_WEB_LINK', `A portal is an http or https address: ${url.protocol}`);
  }
  return url;
};

const directory = (pathname) => (pathname.endsWith('/') ? pathname : `${pathname}/`);

/**
 * The tracking link of a consignment:
 *
 *   trackingLink('https://track.carrier.example/parcels?src=depot', 'JD 0146/22', { language: 'en' })
 *   -> 'https://track.carrier.example/parcels/JD%200146/22?src=depot&lang=en'
 *
 * The reference is appended to the portal's path (after a '/'). options:
 *   language   sets the `lang` parameter
 *   postcode   sets the `postcode` parameter
 *   anchor     the fragment of the link; without it the link has no fragment
 *
 * Throws ValidationError BAD_ADDRESS and NOT_A_WEB_LINK for the portal, BAD_REFERENCE for a
 * reference that is not text or is empty.
 */
export function trackingLink(portal, reference, options = {}) {
  const url = webOnly(parse(portal));
  if (typeof reference !== 'string' || reference === '') throw new ValidationError('BAD_REFERENCE', 'A carrier reference is required');
  url.pathname = directory(url.pathname) + reference;
  if (typeof options.language === 'string') url.searchParams.set('lang', options.language);
  if (typeof options.postcode === 'string') url.searchParams.set('postcode', options.postcode);
  url.hash = typeof options.anchor === 'string' ? options.anchor : '';
  return url.href;
}

/**
 * The reference in a tracking link, or null when the link is not a link of that portal (another
 * origin, or a path outside the portal's). The reference is given unescaped when its escapes can be
 * resolved and as it stands in the path otherwise.
 *
 * Throws ValidationError BAD_ADDRESS and NOT_A_WEB_LINK for the portal; a link that cannot be parsed
 * is simply not a link of the portal.
 */
export function trackingReference(link, portal) {
  const home = webOnly(parse(portal));
  let url;
  try {
    url = parse(link);
  } catch {
    return null;
  }
  const prefix = directory(home.pathname);
  if (url.origin !== home.origin || !url.pathname.startsWith(prefix) || url.pathname.length === prefix.length) return null;
  const rest = url.pathname.slice(prefix.length);
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
}
