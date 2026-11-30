// Shipment records as the search sees them.
//   { id: 'HB-1042',                 unique; capital letters, digits and hyphens
//     consignee: '한진해운 부산지점',   who receives the shipment
//     city: '부산',
//     status: 'in_transit',          one of STATUSES
//     tags: ['냉장', 'fragile'],      free words, possibly none
//     weightKg: 1250.5,
//     createdAt: '2026-03-05T09:30:00+09:00' }   ISO 8601 with an offset or Z; the offset is whatever the
//                                                front end that created the record happened to use
import { ValidationError } from '../util/errors.mjs';

export const STATUSES = ['booked', 'in_transit', 'held', 'delivered', 'cancelled'];

const ID = /^[A-Z0-9-]+$/;
const isText = (value) => typeof value === 'string' && value.trim() !== '';

/** Throws ValidationError('INVALID_RECORD') unless the record has the shape described above. */
export function assertRecord(record) {
  const fail = (what) => { throw new ValidationError('INVALID_RECORD', `A shipment record needs ${what}`); };
  if (record === null || typeof record !== 'object') fail('to be an object');
  if (typeof record.id !== 'string' || !ID.test(record.id)) fail('an id of capital letters, digits and hyphens');
  if (!isText(record.consignee)) fail('a consignee');
  if (!isText(record.city)) fail('a city');
  if (!STATUSES.includes(record.status)) fail(`a status out of ${STATUSES.join(', ')}`);
  if (!Array.isArray(record.tags) || !record.tags.every(isText)) fail('a list of tags');
  if (typeof record.weightKg !== 'number' || !Number.isFinite(record.weightKg) || record.weightKg < 0) fail('a weight in kg');
  if (typeof record.createdAt !== 'string' || Number.isNaN(Date.parse(record.createdAt))) fail('a creation time');
  return record;
}

/** The moment the record was created, in milliseconds since the epoch. */
export const instantOf = (record) => Date.parse(record.createdAt);

/**
 * Sort order of every list of shipments: newest first, and records created at the same moment by id in
 * code unit order. createdAt is compared as a moment, not as text: the offsets differ between records.
 */
export function byNewest(a, b) {
  const difference = instantOf(b) - instantOf(a);
  if (difference !== 0) return difference;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
