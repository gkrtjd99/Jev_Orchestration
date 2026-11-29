// Ordering things by the amount they carry (largest debtors, smallest write-offs).
import { ValidationError } from '../util/errors.mjs';
import { toNumber } from './money.mjs';
import { compareText, requireList, requireRecord, requireText, requireWhole } from './validate.mjs';

/**
 * @typedef {object} Item
 * @property {string} id
 * @property {string} amount
 */

function keyed(items, currency) {
  return requireList(items, 'items').map((item) => {
    requireRecord(item, 'item');
    return { item, id: requireText(item.id, 'id'), value: toNumber(item.amount, currency) };
  });
}

/**
 * Orders items by amount. Items with equal amounts are ordered by id, ascending, whichever direction the
 * amounts are ordered in. The list that was passed in is left as it is.
 *
 * Throws ValidationError BAD_OPTION for another direction.
 *
 * @template {Item} T
 * @param {T[]} items
 * @param {string} currency
 * @param {'asc' | 'desc'} [direction]  `asc` when left out
 * @returns {T[]} the same items in a new list
 */
export function sortByAmount(items, currency, direction = 'asc') {
  if (direction !== 'asc' && direction !== 'desc') throw new ValidationError('BAD_OPTION', `Unknown direction: ${String(direction)}`);
  const turn = direction === 'asc' ? 1 : -1;
  return keyed(items, currency)
    .sort((a, b) => turn * (a.value - b.value) || compareText(a.id, b.id))
    .map((entry) => entry.item);
}

/**
 * The `count` items with the largest amounts, largest first, equal amounts by id (see sortByAmount).
 * @template {Item} T
 * @param {T[]} items
 * @param {number} count   a whole number that is not negative; all items when there are fewer
 * @param {string} currency
 * @returns {T[]}
 */
export function largest(items, count, currency) {
  requireWhole(count, 'count');
  return sortByAmount(items, currency, 'desc').slice(0, count);
}
