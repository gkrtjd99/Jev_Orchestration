// Value added tax on import.
//
// schedule.vat = { ratePercent, exempt?, reduced? }
//   ratePercent  the standard rate
//   exempt       commodity code prefixes that bear no VAT
//   reduced      [{ prefix, ratePercent }] for goods taxed at another rate
// The rules are in docs/duty-and-taxes.md, "Value added tax".
import { exact, percentOf, plus, ZERO } from './exact.mjs';
import { allMatching, mostSpecific, normalizeHs } from './hs.mjs';
import { toMoney } from './money.mjs';

/** The VAT rate for a commodity code as a decimal text of per cent, or null when the goods are exempt. */
export function vatRateFor(hsCode, schedule) {
  const code = normalizeHs(hsCode);
  const exempt = (schedule.vat.exempt ?? []).map((prefix) => ({ prefix }));
  if (allMatching(exempt, code).length > 0) return null;
  const reduced = mostSpecific(schedule.vat.reduced ?? [], code);
  return reduced === null ? schedule.vat.ratePercent : reduced.ratePercent;
}

/**
 * VAT of one line.
 * @param {{hsCode: string, customsValue: string, duty: string, excise: string}} line  amounts of the home currency
 * @param {object} schedule
 * @returns {string} an amount of the home currency
 */
export function computeVat(line, schedule) {
  const rate = vatRateFor(line.hsCode, schedule);
  if (rate === null) return toMoney(ZERO, schedule.currency);
  const base = plus(exact(line.customsValue), exact(line.duty));
  return toMoney(percentOf(base, exact(rate)), schedule.currency, 'down');
}
