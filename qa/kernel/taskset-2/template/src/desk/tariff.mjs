// What the desk charges by the tariff. All amounts are whole minor units; there is nothing to round.
import { ValidationError } from '../util/errors.mjs';
import { SIZE_CLASSES } from './desk.mjs';

/**
 * A size class as read off the measuring frame; case and blanks around it are forgiven.
 *
 * @param {unknown} value
 * @returns {'S' | 'M' | 'L'}
 */
export function readSizeClass(value) {
  const size = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!SIZE_CLASSES.includes(size)) throw new ValidationError('INVALID_SIZE', `expected one of: ${SIZE_CLASSES.join(', ')}`);
  return size;
}

/** The fee for keeping a parcel a number of days beyond what it has. */
export function storageFee(desk, parcel, days) {
  return days * desk.tariff.dailyMinor[parcel.sizeClass];
}

/** The fee for disposing of a parcel. */
export function disposalFee(desk, parcel) {
  return desk.tariff.disposalMinor[parcel.sizeClass];
}

/** The fee for sending a parcel on to another depot. */
export function forwardFee(desk, parcel) {
  return desk.tariff.forwardMinor[parcel.sizeClass];
}
