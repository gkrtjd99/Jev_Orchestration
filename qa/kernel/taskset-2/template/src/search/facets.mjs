// Counts shown next to a list of shipments: how many per status, per city, per tag, per weight band.
import { ValidationError } from '../util/errors.mjs';
import { normalizeText } from './normalize.mjs';
import { STATUSES } from './records.mjs';

const VALUES_OF = {
  status: (record) => [record.status],
  city: (record) => [record.city],
  tag: (record) => record.tags,
};

/**
 * How many records carry each value of a field. Values that read the same are counted together and shown
 * in normalised form.
 * @param {object[]} records
 * @param {'status' | 'city' | 'tag'} field
 * @returns {{ value: string, count: number }[]} most frequent first, equal counts by value in code unit order;
 *   for status every known status is listed, also with a count of 0, in the order of STATUSES
 */
export function countBy(records, field) {
  const valuesOf = VALUES_OF[field];
  if (valuesOf === undefined) throw new ValidationError('UNKNOWN_FACET', `No counts for ${field}`);
  const counts = new Map(field === 'status' ? STATUSES.map((status) => [status, 0]) : []);
  for (const record of records) {
    // A record that carries the same tag twice still counts once.
    for (const value of new Set(valuesOf(record).map(normalizeText))) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const rows = [...counts.entries()].map(([value, count]) => ({ value, count }));
  if (field === 'status') return rows;
  return rows.sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
}

/** Upper limits of the weight bands in kg; the last band has none. */
export const WEIGHT_BANDS = [30, 300, 3000];

const bandLabel = (index) => {
  if (index === 0) return `up to ${WEIGHT_BANDS[0]} kg`;
  if (index === WEIGHT_BANDS.length) return `over ${WEIGHT_BANDS[index - 1]} kg`;
  return `over ${WEIGHT_BANDS[index - 1]} up to ${WEIGHT_BANDS[index]} kg`;
};

/** How many records fall into each weight band. A weight on a limit belongs to the lighter band. */
export function weightBands(records) {
  const counts = new Array(WEIGHT_BANDS.length + 1).fill(0);
  for (const record of records) {
    const index = WEIGHT_BANDS.findIndex((limit) => record.weightKg <= limit);
    counts[index === -1 ? WEIGHT_BANDS.length : index] += 1;
  }
  return counts.map((count, index) => ({ band: bandLabel(index), count }));
}
