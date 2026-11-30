// Numbered pages for the lists of the back office.
import { ValidationError } from '../util/errors.mjs';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/**
 * @param {unknown[]} items the whole list, already in display order
 * @param {{ page?: number, pageSize?: number }} [options] page counts from 1
 * @returns {{ items: unknown[], page: number, pageSize: number, total: number, pages: number }}
 */
export function pageOf(items, { page = 1, pageSize = DEFAULT_PAGE_SIZE } = {}) {
  if (!Number.isInteger(page) || page < 1) throw new ValidationError('INVALID_PAGE', 'page is a whole number from 1');
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw new ValidationError('INVALID_PAGE', `pageSize is a whole number from 1 to ${MAX_PAGE_SIZE}`);
  }
  const start = (page - 1) * pageSize;
  return { items: items.slice(start, start + pageSize), page, pageSize, total: items.length, pages: Math.ceil(items.length / pageSize) };
}
