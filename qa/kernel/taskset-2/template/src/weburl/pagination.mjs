// Page links of the list endpoints.
//
// Lists are paged with `page` (1-based) and `size`. The first page is the address without `page`,
// so that it has one spelling.
import { ValidationError } from '../util/errors.mjs';
import { parse } from './parse.mjs';

const isCount = (value) => Number.isInteger(value) && value >= 1;

/** The page an address asks for: its `page` parameter, 1 when there is none. Throws BAD_PAGE when it is not a page number. */
export function pageOf(address) {
  const raw = parse(address).searchParams.get('page');
  if (raw === null) return 1;
  if (!/^[1-9]\d{0,8}$/.test(raw)) throw new ValidationError('BAD_PAGE', `Not a page number: ${raw}`);
  return Number(raw);
}

/**
 * The address of a page of a list. `page` 1 removes the parameter; `size`, when given, sets `size`.
 * Other parameters stay as they are. Throws ValidationError BAD_ADDRESS, BAD_PAGE.
 */
export function pageLink(address, page, size) {
  const url = parse(address);
  if (!isCount(page) || (size !== undefined && !isCount(size))) throw new ValidationError('BAD_PAGE', 'Pages and sizes are whole numbers from 1');
  if (page === 1) url.searchParams.delete('page');
  else url.searchParams.set('page', String(page));
  if (size !== undefined) url.searchParams.set('size', String(size));
  return url.href;
}

/**
 * The links of a paged response: { first, previous, next, last }. `previous` is null on the first
 * page, `next` on the last. `pages` is the number of pages (at least 1).
 */
export function pageLinks(address, pages) {
  const current = pageOf(address);
  if (!isCount(pages)) throw new ValidationError('BAD_PAGE', 'The number of pages is a whole number from 1');
  return {
    first: pageLink(address, 1),
    previous: current > 1 ? pageLink(address, Math.min(current - 1, pages)) : null,
    next: current < pages ? pageLink(address, current + 1) : null,
    last: pageLink(address, pages),
  };
}
