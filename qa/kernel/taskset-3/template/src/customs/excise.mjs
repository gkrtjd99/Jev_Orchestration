// Excise on goods the schedule lists (spirits, tobacco, luxury goods ...).
//
// schedule.excise is a list of entries { prefix, ratePercent, exemptAmount? }. The entry with the longest
// prefix that covers the code applies; goods no entry covers bear no excise.
// The rules are in docs/duty-and-taxes.md, "Excise".
import { exact, isZero, order, percentOf, plus, ZERO } from './exact.mjs';
import { mostSpecific, normalizeHs } from './hs.mjs';
import { toMoney } from './money.mjs';

/** The excise entry for a commodity code, or null. */
export function exciseEntryFor(hsCode, schedule) {
  return mostSpecific(schedule.excise ?? [], normalizeHs(hsCode));
}

/**
 * Excise of one line.
 * @param {{hsCode: string, customsValue: string, duty: string}} line  amounts of the home currency
 * @param {object} schedule
 * @returns {string} an amount of the home currency
 */
export function computeExcise(line, schedule) {
  const entry = exciseEntryFor(line.hsCode, schedule);
  if (entry === null) return toMoney(ZERO, schedule.currency);
  const base = plus(exact(line.customsValue), exact(line.duty));
  const exempt = exact(entry.exemptAmount ?? '0');
  const taxable = order(base, exempt) > 0 ? base : ZERO;
  if (isZero(taxable)) return toMoney(ZERO, schedule.currency);
  return toMoney(percentOf(taxable, exact(entry.ratePercent)), schedule.currency, 'down');
}
