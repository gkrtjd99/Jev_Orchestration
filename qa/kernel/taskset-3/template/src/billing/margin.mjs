// Margins on resold services (haulage and customs brokerage bought in from partners).
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { fixedDecimal, parsePositive } from './decimal.mjs';
import { toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';

const PERCENT_DECIMALS = 2;

function percentOf(part, whole) {
  if (whole === 0) return null;
  return fixedDecimal(roundTo((part / whole) * 100, PERCENT_DECIMALS, 'half-even'), PERCENT_DECIMALS);
}

/**
 * Profit, margin and markup of a sale.
 * @param {string} cost    what the depot pays, not negative
 * @param {string} price   what the customer pays, not negative
 * @param {string} currency
 * @returns {{ profit: string, marginPercent: string | null, markupPercent: string | null }}
 *          profit is price - cost (negative for a loss); the margin is the profit as a percentage of the
 *          price, the markup the profit as a percentage of the cost, both with two decimals and rounded
 *          half-even ('33.33', '-12.50'); null where the price or the cost is zero
 */
export function margin(cost, price, currency) {
  const paid = toPositiveNumber(cost, currency, 'cost');
  const charged = toPositiveNumber(price, currency, 'price');
  const profit = charged - paid;
  return { profit: toText(profit, currency), marginPercent: percentOf(profit, charged), markupPercent: percentOf(profit, paid) };
}

/**
 * The price at which a cost yields the wanted margin: cost / (1 - margin / 100), rounded with mode `up`
 * to the currency, so that the margin is never missed by a fraction of a minor unit.
 * Throws ValidationError BAD_NUMBER for a margin of 100 percent or more.
 * @param {string} cost            not negative
 * @param {string} marginPercent   decimal text, 0 up to but not including 100
 * @param {string} currency
 * @returns {string}
 */
export function priceForMargin(cost, marginPercent, currency) {
  const digits = currencyDigits(currency);
  const paid = toPositiveNumber(cost, currency, 'cost');
  const wanted = parsePositive(marginPercent, 'margin');
  if (wanted >= 100) throw new ValidationError('BAD_NUMBER', 'A margin must be less than 100 percent');
  return toText(roundTo(paid / (1 - wanted / 100), digits, 'up'), currency);
}
