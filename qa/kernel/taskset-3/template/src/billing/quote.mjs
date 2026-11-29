// Quotes: what an order will cost before it becomes an invoice.
import { applyDiscounts, spreadDiscount } from './discounts.mjs';
import { currencyDigits } from './currencies.mjs';
import { lineAmount } from './lines.mjs';
import { toNumber, toText } from './money.mjs';
import { ratePercent, taxRule, taxValue } from './tax.mjs';
import { requireFilledList, requireRecord, requireText } from './validate.mjs';

/**
 * @typedef {object} QuoteLine
 * @property {string} id
 * @property {string} quantity
 * @property {string} unitPrice           not negative on a quote
 * @property {string} [discountPercent]
 * @property {string} taxCode
 *
 * @typedef {object} Quote
 * @property {string} currency
 * @property {QuoteLine[]} lines
 * @property {(import('./discounts.mjs').PercentDiscount | import('./discounts.mjs').FixedDiscount)[]} [discounts]
 *           discounts on the whole quote
 *
 * @typedef {object} QuotedLine
 * @property {string} id
 * @property {string} amount     the line amount, see lineAmount
 * @property {string} discount   the line's part of the quote discounts
 * @property {string} net        amount - discount
 *
 * @typedef {object} QuoteTotals
 * @property {QuotedLine[]} lines
 * @property {string} subtotal   the sum of the line amounts
 * @property {string} discount   everything the quote discounts take off
 * @property {{ code: string, base: string, amount: string }[]} taxes  by tax code, in the order the
 *           codes first appear on the lines
 * @property {string} tax
 * @property {string} total      subtotal - discount + tax
 */

/**
 * Calculates a quote.
 *
 * 1. Every line is rounded on its own (lineAmount); the subtotal is the sum of the line amounts.
 * 2. The quote discounts are applied to the subtotal one after the other (applyDiscounts).
 * 3. The discount is spread over the lines in proportion to their amounts (spreadDiscount), which gives
 *    every line its net amount. A discount of zero is not spread.
 * 4. Tax is charged per tax code on the sum of the net amounts of its lines, rounded half-up.
 *
 * @param {Quote} quote
 * @param {import('./tax.mjs').TaxTable} table
 * @returns {QuoteTotals}
 */
export function quoteTotals(quote, table) {
  requireRecord(quote, 'quote');
  const { currency } = quote;
  const digits = currencyDigits(currency);
  const lines = requireFilledList(quote.lines, 'lines').map((line) => {
    requireRecord(line, 'line');
    return { id: requireText(line.id, 'line id'), taxCode: line.taxCode, percent: ratePercent(taxRule(table, line.taxCode)), amount: lineAmount(line, currency) };
  });
  const subtotal = lines.reduce((sum, line) => sum + toNumber(line.amount, currency), 0);
  const discounted = applyDiscounts(toText(subtotal, currency), quote.discounts ?? [], currency);
  const spread = toNumber(discounted.discount, currency) > 0
    ? spreadDiscount(discounted.discount, lines.map((line) => line.amount), currency)
    : lines.map((line) => ({ share: toText(0, currency), net: line.amount }));

  const groups = new Map();
  lines.forEach((line, index) => {
    const group = groups.get(line.taxCode) ?? { code: line.taxCode, percent: line.percent, base: 0 };
    groups.set(line.taxCode, group);
    group.base += toNumber(spread[index].net, currency);
  });
  let tax = 0;
  const taxes = [...groups.values()].map((group) => {
    const amount = taxValue(group.base, group.percent, digits);
    tax += amount;
    return { code: group.code, base: toText(group.base, currency), amount: toText(amount, currency) };
  });
  return {
    lines: lines.map((line, index) => ({ id: line.id, amount: line.amount, discount: spread[index].share, net: spread[index].net })),
    subtotal: toText(subtotal, currency),
    discount: discounted.discount,
    taxes,
    tax: toText(tax, currency),
    total: toText(toNumber(discounted.total, currency) + tax, currency),
  };
}
