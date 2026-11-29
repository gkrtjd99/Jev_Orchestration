// Links on portal pages.
//
// The carrier client reads label and document links out of the pages a portal returns. The markup
// is not parsed in full: the client only needs the href values and, when the page declares one, the
// page's base address.
import { ValidationError } from '../util/errors.mjs';
import { parse, parseRelative } from './parse.mjs';

const BASE_TAG = /<base\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const HREF = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

const unquote = (text) => text.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>');

/**
 * The address against which the links of a page are resolved: the href of the page's <base>
 * element, itself resolved against the page's address, or the page's address when the page has no
 * <base> or its href cannot be resolved.
 *
 * Throws ValidationError BAD_ADDRESS for the page's address, BAD_MARKUP when `markup` is not text.
 */
export function pageBase(pageAddress, markup) {
  const page = parse(pageAddress);
  if (typeof markup !== 'string') throw new ValidationError('BAD_MARKUP', 'The page must be text');
  const match = BASE_TAG.exec(markup);
  if (match === null) return page.href;
  try {
    return parseRelative(unquote(match[1] ?? match[2]), page.href).href;
  } catch {
    return page.href;
  }
}

/**
 * The links of a page as absolute addresses, in document order, each once.
 *
 *   pageLinksOf('https://portal.example/shipments/77/', '<a href="label.pdf">Label</a> <a href="/help#top">Help</a>')
 *   -> ['https://portal.example/shipments/77/label.pdf', 'https://portal.example/help#top']
 *
 * options:
 *   sameOrigin   only links with the origin of the page's base; default false
 *   protocols    the protocols to keep; default ['http:', 'https:']
 *   fragments    keep fragments; default true. Without fragments, links that differ only in their
 *                fragment are one link.
 *
 * hrefs that cannot be resolved are left out. Throws like pageBase.
 */
export function pageLinksOf(pageAddress, markup, options = {}) {
  const base = parse(pageBase(pageAddress, markup));
  const protocols = options.protocols ?? ['http:', 'https:'];
  const found = new Set();
  for (const match of markup.matchAll(HREF)) {
    let url;
    try {
      url = parseRelative(unquote(match[1] ?? match[2]), base.href);
    } catch {
      continue;
    }
    if (!protocols.includes(url.protocol)) continue;
    if (options.sameOrigin === true && url.origin !== base.origin) continue;
    if (options.fragments === false) url.hash = '';
    found.add(url.href);
  }
  return [...found];
}
