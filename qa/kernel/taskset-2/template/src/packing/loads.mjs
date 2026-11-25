// Loading parcels into containers.
//
// packInOrder is what the loading desk uses today: the parcels are taken in the order of the list
// and each goes into the first container that still has the weight and the volume for it. It knows
// nothing about kinds of goods; auditLoad is the check the supervisor runs on a finished container.
import { ValidationError } from '../util/errors.mjs';
import { round3 } from './amounts.mjs';
import { normalizeContainer } from './container.mjs';
import { canShare, needsCold } from './goods.mjs';
import { normalizeParcel } from './parcel.mjs';

function unique(list, what) {
  const seen = new Set();
  for (const entry of list) {
    if (seen.has(entry.id)) throw new ValidationError('DUPLICATE_ID', `Two ${what} are called ${entry.id}`);
    seen.add(entry.id);
  }
  return list;
}

/**
 * First fit in list order.
 * Returns { containers: [{ id, parcels: [parcel id, ...], weightKg, volumeL }], unassigned: [parcel id, ...] }:
 * every container in the order given, with the ids of its parcels in the order they were loaded and
 * the totals as numbers; `unassigned` are the parcels that fitted nowhere, in list order.
 * Throws ValidationError: INVALID_INPUT (an argument is not a list), INVALID_PARCEL,
 * INVALID_CONTAINER, DUPLICATE_ID.
 */
export function packInOrder(parcels, containers) {
  if (!Array.isArray(parcels) || !Array.isArray(containers)) throw new ValidationError('INVALID_INPUT', 'parcels and containers must be lists');
  const items = unique(parcels.map(normalizeParcel), 'parcels');
  const loads = unique(containers.map(normalizeContainer), 'containers').map((container) => ({ container, parcels: [], weightKg: 0, volumeL: 0 }));
  const unassigned = [];
  for (const item of items) {
    const load = loads.find((candidate) => candidate.weightKg + item.weightKg <= candidate.container.maxWeightKg
      && candidate.volumeL + item.volumeL <= candidate.container.maxVolumeL);
    if (load === undefined) {
      unassigned.push(item.id);
      continue;
    }
    load.parcels.push(item.id);
    load.weightKg += item.weightKg;
    load.volumeL += item.volumeL;
  }
  return {
    containers: loads.map((load) => ({ id: load.container.id, parcels: load.parcels, weightKg: round3(load.weightKg), volumeL: round3(load.volumeL) })),
    unassigned,
  };
}

/**
 * What is wrong with a container loaded with the given parcels. Returns the problems found, always
 * in this order: 'OVERWEIGHT', 'OVERVOLUME', 'NEEDS_COLD' (a parcel that needs a refrigerated
 * container is in one that is not), 'KEEP_APART' (two parcels that may not share a container).
 * An empty list means the load is fine.
 */
export function auditLoad(container, parcels) {
  if (!Array.isArray(parcels)) throw new ValidationError('INVALID_INPUT', 'parcels must be a list');
  const box = normalizeContainer(container);
  const items = unique(parcels.map(normalizeParcel), 'parcels');
  const problems = [];
  if (items.reduce((sum, item) => sum + item.weightKg, 0) > box.maxWeightKg) problems.push('OVERWEIGHT');
  if (items.reduce((sum, item) => sum + item.volumeL, 0) > box.maxVolumeL) problems.push('OVERVOLUME');
  if (!box.cold && items.some((item) => needsCold(item.goods))) problems.push('NEEDS_COLD');
  if (items.some((item, index) => items.slice(index + 1).some((other) => !canShare(item.goods, other.goods)))) problems.push('KEEP_APART');
  return problems;
}
