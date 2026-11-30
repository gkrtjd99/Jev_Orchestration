// The totals of an invoice.
import { ValidationError } from '../util/errors.mjs';
import { roundToCash } from './cash.mjs';
import { currencyDigits } from './currencies.mjs';
import { lineValue } from './lines.mjs';
import { toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { ratePercent, taxRule, taxValue } from './tax.mjs';
import { requireFilledList, requireRecord } from './validate.mjs';

/**
 * @typedef {object} Invoice
 * @property {string} currency
 * @property {'line' | 'total'} taxMode   where the rounding happens, see invoiceTotals
 * @property {import('./lines.mjs').Line[]} lines  every line carries a taxCode
 * @property {boolean} [cashRounding]     the invoice is paid in cash
 *
 * @typedef {object} TaxGroup
 * @property {string} code    tax code
 * @property {string} rate    the rate of the code as given in the tax table
 * @property {string} base    net amount under this code
 * @property {string} amount  tax under this code
 *
 * @typedef {object} InvoiceTotals
 * @property {string} currency
 * @property {string} subtotal    the sum of the bases
 * @property {TaxGroup[]} taxes   one entry per tax code, in the order the codes first appear on the lines
 * @property {string} tax         the sum of the tax amounts
 * @property {string} total       subtotal + tax
 * @property {string} rounding    cash rounding adjustment, zero unless the invoice is paid in cash
 * @property {string} payable     total + rounding
 */

/**
 * Calculates the totals of an invoice.
 *
 * The tax mode decides where amounts are rounded (both ways are legal; the customer's contract says which):
 *
 * - `line`: every line is rounded on its own. The base of a tax code is the sum of the rounded line
 *   amounts (see lineAmount), its tax is the sum of the taxes calculated and rounded per line.
 * - `total`: nothing is rounded per line. The base of a tax code is the sum of the unrounded line values
 *   under that code, rounded half-up once; its tax is calculated once on that base.
 *
 * Taxes are rounded half-up. With `cashRounding` the payable amount is the total rounded to the cash
 * increment of the currency (see roundToCash) and `rounding` is the difference.
 *
 * Throws ValidationError BAD_TAX_MODE for another tax mode and NotFoundError UNKNOWN_TAX_CODE for a line
 * whose tax code is not in the table.
 *
 * @param {Invoice} invoice
 * @param {import('./tax.mjs').TaxTable} table
 * @returns {InvoiceTotals}
 */
export function invoiceTotals(invoice, table) {
  requireRecord(invoice, 'invoice');
  const { currency, taxMode } = invoice;
  const digits = currencyDigits(currency);
  if (taxMode !== 'line' && taxMode !== 'total') throw new ValidationError('BAD_TAX_MODE', `Unknown tax mode: ${String(taxMode)}`);

  const groups = new Map();
  for (const line of requireFilledList(invoice.lines, 'lines')) {
    const rule = taxRule(table, requireRecord(line, 'line').taxCode);
    const percent = ratePercent(rule);
    let group = groups.get(line.taxCode);
    if (!group) {
      group = { code: line.taxCode, rate: rule.rate, percent, base: 0, amount: 0 };
      groups.set(line.taxCode, group);
    }
    if (taxMode === 'line') {
      const net = roundTo(lineValue(line), digits, 'half-up');
      group.base += net;
      group.amount += taxValue(net, percent, digits);
    } else {
      group.base += lineValue(line);
    }
  }

  let subtotal = 0;
  let tax = 0;
  const taxes = [];
  for (const group of groups.values()) {
    if (taxMode === 'total') {
      group.base = roundTo(group.base, digits, 'half-up');
      group.amount = taxValue(group.base, group.percent, digits);
    }
    subtotal += group.base;
    tax += group.amount;
    taxes.push({ code: group.code, rate: group.rate, base: toText(group.base, currency), amount: toText(group.amount, currency) });
  }

  const total = toText(subtotal + tax, currency);
  const cash = invoice.cashRounding === true ? roundToCash(total, currency) : { rounded: total, adjustment: toText(0, currency) };
  return {
    currency,
    subtotal: toText(subtotal, currency),
    taxes,
    tax: toText(tax, currency),
    total,
    rounding: cash.adjustment,
    payable: cash.rounded,
  };
}
