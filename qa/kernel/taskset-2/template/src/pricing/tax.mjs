// Tax on a quote. RULES.md, section 5.
import { add, dec, percentOf, roundTo, ZERO } from './decimal.mjs';

/**
 * The tax entries of a quote, one per tax code that occurs on its lines, in the order the codes first
 * appear: [{ code, rate, base, amount }] with `rate` as the card writes it and decimal base and amount.
 * A code with rate 0 is listed too, with amount zero.
 */
export function taxEntries(lines, card) {
  const entries = new Map();
  for (const line of lines) {
    const code = card.tax.codes[line.code];
    const rate = card.tax.rates[code];
    if (!entries.has(code)) entries.set(code, { code, rate, base: ZERO, amount: ZERO });
    const entry = entries.get(code);
    entry.base = add(entry.base, line.amount);
    entry.amount = add(entry.amount, roundTo(percentOf(line.amount, dec(rate)), 2));
  }
  return [...entries.values()];
}
