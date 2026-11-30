// Vehicles and the roads they may use.
//
//   vehicle  { weightKg, heightCm, hazmat? }   gross weight, overall height, carries hazardous goods
//
// What a road may post (all optional):
//   maxWeightKg  the heaviest vehicle the road carries. The sign names the last weight that is still
//                allowed: a 7500 kg vehicle may use a road posted 7500.
//   maxHeightCm  the clearance. A vehicle of exactly this height still passes.
//   noHazmat     true closes the road to vehicles that carry hazardous goods.
//
// A road without a posting is open to every vehicle.
import { ValidationError } from '../util/errors.mjs';

const positive = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Validates a vehicle and returns a plain copy: { weightKg, heightCm, hazmat }. */
export function normalizeVehicle(raw) {
  if (raw === null || typeof raw !== 'object') throw new ValidationError('INVALID_VEHICLE', 'A vehicle is required');
  if (!positive(raw.weightKg)) throw new ValidationError('INVALID_VEHICLE', 'weightKg must be a positive number');
  if (!positive(raw.heightCm)) throw new ValidationError('INVALID_VEHICLE', 'heightCm must be a positive number');
  if (raw.hazmat !== undefined && typeof raw.hazmat !== 'boolean') throw new ValidationError('INVALID_VEHICLE', 'hazmat must be true or false');
  return { weightKg: raw.weightKg, heightCm: raw.heightCm, hazmat: raw.hazmat === true };
}

/** Reads an optional posted limit of a road: a positive number, or null when nothing is posted. */
export function postedLimit(value, roadId, name) {
  if (value === undefined || value === null) return null;
  if (!positive(value)) throw new ValidationError('INVALID_ROAD', `Road ${roadId}: ${name} must be a positive number`);
  return value;
}

/** True when the (normalized) vehicle may drive on the road. */
export function permits(road, vehicle) {
  if (road.maxWeightKg !== null && vehicle.weightKg >= road.maxWeightKg) return false;
  if (road.maxHeightCm !== null && vehicle.heightCm >= road.maxHeightCm) return false;
  if (road.noHazmat && vehicle.hazmat) return false;
  return true;
}
