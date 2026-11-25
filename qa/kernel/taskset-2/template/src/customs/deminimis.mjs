// Relief for consignments of low value.
//
// schedule.deMinimis = { amount, excluded? }
//   amount    the limit, an amount of the home currency
//   excluded  commodity code prefixes that never get the relief
// A schedule without deMinimis gives no relief. The rules are in docs/duty-and-taxes.md, "Low-value relief".
import { allMatching, normalizeHs } from './hs.mjs';
import { compareMoney } from './money.mjs';

/**
 * Whether a declaration gets the low-value relief.
 * @param {string} totalCustomsValue  customs value of all lines together, in the home currency
 * @param {string[]} hsCodes          the commodity codes of all lines
 * @param {object} schedule
 * @returns {boolean}
 */
export function qualifiesForDeMinimis(totalCustomsValue, hsCodes, schedule) {
  const relief = schedule.deMinimis;
  if (!relief) return false;
  if (compareMoney(totalCustomsValue, relief.amount) >= 0) return false;
  const excluded = (relief.excluded ?? []).map((prefix) => ({ prefix }));
  return !hsCodes.some((code) => allMatching(excluded, normalizeHs(code)).length > 0);
}
