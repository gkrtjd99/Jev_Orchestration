// The quick lookup of the front desk and the consignee directory.
import { normalizeText } from './normalize.mjs';
import { indexLetter } from './hangul.mjs';
import { byNewest } from './records.mjs';
import { pageOf } from './paging.mjs';

/**
 * The shipments in which the text occurs, in the consignee, the city or the id, newest first.
 * The text is taken as one piece: "한진 부산" looks for exactly that, with the space.
 * @param {object[]} records
 * @param {string} text
 * @returns {object[]} the matching records themselves; an empty text finds nothing
 */
export function findShipments(records, text) {
  const wanted = normalizeText(text);
  if (wanted === '') return [];
  return records
    .filter((record) => [record.consignee, record.city, record.id].some((value) => normalizeText(value).includes(wanted)))
    .sort(byNewest);
}

/** One numbered page of findShipments. */
export function findShipmentsPage(records, text, paging) {
  return pageOf(findShipments(records, text), paging);
}

const HANGUL_HEADING = /^[ㄱ-ㅎ]$/;
// Hangul headings first, then Latin, "#" last; inside each group in code unit order.
const headingRank = (letter) => (HANGUL_HEADING.test(letter) ? 0 : letter === '#' ? 2 : 1);

/**
 * The consignee directory: every consignee name once, filed under its index letter.
 * Names that read the same (see normalizeText) are one entry, shown the way the newest record spells it.
 * @returns {{ letter: string, names: string[] }[]} headings in directory order, names sorted by their normalised form
 */
export function consigneeDirectory(records) {
  const spelling = new Map();
  for (const record of [...records].sort(byNewest)) {
    const key = normalizeText(record.consignee);
    if (!spelling.has(key)) spelling.set(key, record.consignee.normalize('NFC').replace(/\s+/g, ' ').trim());
  }
  const headings = new Map();
  for (const key of [...spelling.keys()].sort()) {
    const letter = indexLetter(key);
    if (!headings.has(letter)) headings.set(letter, []);
    headings.get(letter).push(spelling.get(key));
  }
  return [...headings.entries()]
    .sort(([a], [b]) => headingRank(a) - headingRank(b) || (a < b ? -1 : 1))
    .map(([letter, names]) => ({ letter, names }));
}
