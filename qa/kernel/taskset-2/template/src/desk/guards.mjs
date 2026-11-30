// What stands in the way of changing a parcel, whatever the command is.
//
// Each guard answers with the code of the refusal or with null. Commands ask them in the order they are
// written here and then add what they themselves have against the parcel; a parcel is reported with the
// first thing that stands in its way and no more.
import { CLOSED_STATUSES } from './desk.mjs';

/**
 * A parcel that has been collected, disposed of or sent on has left the desk. Its record is what the desk
 * answers for from then on and it never changes again, whoever asks.
 */
export function closed(parcel) {
  return CLOSED_STATUSES.includes(parcel.status) ? 'PARCEL_CLOSED' : null;
}

/**
 * The caller says which version of the parcel it was looking at, and the desk has a different one:
 * somebody else got there first. Without an expected version there is nothing to compare.
 *
 * @param {object} parcel
 * @param {number | null | undefined} expectedVersion
 */
export function stale(parcel, expectedVersion) {
  if (expectedVersion === null || expectedVersion === undefined) return null;
  return parcel.version === expectedVersion ? null : 'VERSION_MISMATCH';
}

/**
 * A parcel on hold is frozen. Until the hold is released nothing about it changes: it is not moved,
 * not handed over, and its account stays as it was when the hold was placed.
 */
export function held(parcel) {
  return parcel.status === 'held' ? 'PARCEL_HELD' : null;
}
