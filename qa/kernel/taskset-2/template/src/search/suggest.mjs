// Completion of consignee names while the user types.
import { normalizeText, wordsOf } from './normalize.mjs';
import { byNewest } from './records.mjs';

export const DEFAULT_SUGGESTIONS = 5;

/**
 * Consignee names in which some word starts with what was typed.
 * Names that read the same are one suggestion, spelled the way the newest record spells it.
 * @param {object[]} records
 * @param {string} typed
 * @param {number} [limit]
 * @returns {{ name: string, shipments: number }[]} the names with the most shipments first, equal counts by
 *   normalised name in code unit order; nothing for an empty text
 */
export function suggestConsignees(records, typed, limit = DEFAULT_SUGGESTIONS) {
  const start = normalizeText(typed);
  if (start === '') return [];
  const found = new Map();
  for (const record of [...records].sort(byNewest)) {
    const key = normalizeText(record.consignee);
    const entry = found.get(key);
    if (entry !== undefined) {
      entry.shipments += 1;
    } else if (wordsOf(record.consignee).some((word) => word.startsWith(start)) || key.startsWith(start)) {
      found.set(key, { key, name: record.consignee.normalize('NFC').replace(/\s+/g, ' ').trim(), shipments: 1 });
    }
  }
  return [...found.values()]
    .sort((a, b) => b.shipments - a.shipments || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .slice(0, limit)
    .map(({ name, shipments }) => ({ name, shipments }));
}
