// Parcels as they arrive from the booking system.
//
//   { id, weightKg, volumeL, goods, stop }
//
//   id        unique name of the parcel, any non-empty text
//   weightKg  amount text (amounts.mjs), more than 0
//   volumeL   amount text, more than 0
//   goods     one of GOODS (goods.mjs)
//   stop      number of the delivery stop on the route: a whole number from 1; the vehicle calls at
//             stop 1 first
//
// Fields this module does not know are left alone.
import { ValidationError } from '../util/errors.mjs';
import { toNumber } from './amounts.mjs';
import { isGoods } from './goods.mjs';

/** Checks a parcel and returns { id, weightKg, volumeL, goods, stop } with the amounts as numbers. */
export function normalizeParcel(raw) {
  if (raw === null || typeof raw !== 'object') throw new ValidationError('INVALID_PARCEL', 'A parcel must be an object');
  if (typeof raw.id !== 'string' || raw.id.length === 0) throw new ValidationError('INVALID_PARCEL', 'A parcel needs an id');
  const weightKg = toNumber(raw.weightKg, 'INVALID_PARCEL', `Parcel ${raw.id}: weightKg`);
  const volumeL = toNumber(raw.volumeL, 'INVALID_PARCEL', `Parcel ${raw.id}: volumeL`);
  if (weightKg <= 0 || volumeL <= 0) throw new ValidationError('INVALID_PARCEL', `Parcel ${raw.id}: weight and volume must be more than 0`);
  if (!isGoods(raw.goods)) throw new ValidationError('INVALID_PARCEL', `Parcel ${raw.id}: unknown goods ${String(raw.goods)}`);
  if (!Number.isInteger(raw.stop) || raw.stop < 1) throw new ValidationError('INVALID_PARCEL', `Parcel ${raw.id}: stop must be a whole number from 1`);
  return { id: raw.id, weightKg, volumeL, goods: raw.goods, stop: raw.stop };
}
