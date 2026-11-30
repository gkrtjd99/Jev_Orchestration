// Containers (roll cages, pallet boxes, reefer boxes) that parcels are loaded into.
//
//   { id, maxWeightKg, maxVolumeL, cold? }
//
//   id           unique name of the container, any non-empty text
//   maxWeightKg  amount text (amounts.mjs), more than 0: the most the container may carry
//   maxVolumeL   amount text, more than 0: the most it holds
//   cold         true for a refrigerated container (default false)
import { ValidationError } from '../util/errors.mjs';
import { toNumber } from './amounts.mjs';

/** Checks a container and returns { id, maxWeightKg, maxVolumeL, cold } with the amounts as numbers. */
export function normalizeContainer(raw) {
  if (raw === null || typeof raw !== 'object') throw new ValidationError('INVALID_CONTAINER', 'A container must be an object');
  if (typeof raw.id !== 'string' || raw.id.length === 0) throw new ValidationError('INVALID_CONTAINER', 'A container needs an id');
  const maxWeightKg = toNumber(raw.maxWeightKg, 'INVALID_CONTAINER', `Container ${raw.id}: maxWeightKg`);
  const maxVolumeL = toNumber(raw.maxVolumeL, 'INVALID_CONTAINER', `Container ${raw.id}: maxVolumeL`);
  if (maxWeightKg <= 0 || maxVolumeL <= 0) throw new ValidationError('INVALID_CONTAINER', `Container ${raw.id}: the limits must be more than 0`);
  if (raw.cold !== undefined && typeof raw.cold !== 'boolean') throw new ValidationError('INVALID_CONTAINER', `Container ${raw.id}: cold must be true or false`);
  return { id: raw.id, maxWeightKg, maxVolumeL, cold: raw.cold === true };
}
