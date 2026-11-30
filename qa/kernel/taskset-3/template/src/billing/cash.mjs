// Cash rounding: what is actually handed over when the smallest coin is larger than the minor unit.
import { cashIncrement } from './currencies.mjs';
import { toNumber, toText } from './money.mjs';

/**
 * @typedef {object} CashRounding
 * @property {string} rounded     the amount payable in cash
 * @property {string} adjustment  rounded minus the original amount; the invoice shows it as its own line
 */

/**
 * Rounds an amount to the nearest multiple of the currency's cash increment (0.05 for CHF, 0.50 for DKK,
 * 10 for KRW, ...). An amount exactly halfway between two multiples goes to the higher one, for charges
 * and for credits alike.
 *
 * @param {string} amount
 * @param {string} currency
 * @returns {CashRounding}
 */
export function roundToCash(amount, currency) {
  const value = toNumber(amount, currency);
  const increment = Number(cashIncrement(currency));
  const steps = Math.round(Number((value / increment).toPrecision(15)));
  const rounded = steps * increment;
  return { rounded: toText(rounded, currency), adjustment: toText(rounded - value, currency) };
}
