// The shelves behind the counter.
import { ValidationError } from '../util/errors.mjs';
import { isOpen } from './desk.mjs';

const SHELF = /^[A-Z]-\d{2}$/;

/**
 * A shelf code as keyed in or scanned from the shelf label; case and blanks around it are forgiven.
 * The shelf has to be one this desk has.
 *
 * @param {object} desk
 * @param {unknown} value
 * @returns {string}
 */
export function readShelf(desk, value) {
  const shelf = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!SHELF.test(shelf)) throw new ValidationError('INVALID_SHELF', 'a shelf is a letter, a dash and two digits');
  if (!desk.shelves.has(shelf)) throw new ValidationError('UNKNOWN_SHELF', `this desk has no shelf ${shelf}`);
  return shelf;
}

/** How many parcels are on a shelf. Parcels that have left the desk are on no shelf. */
export function shelfLoad(desk, shelf) {
  let load = 0;
  for (const parcel of desk.parcels.values()) if (isOpen(parcel) && parcel.shelf === shelf) load += 1;
  return load;
}

/** Whether a shelf takes `count` more parcels. */
export function hasRoom(desk, shelf, count) {
  return shelfLoad(desk, shelf) + count <= desk.shelves.get(shelf);
}
