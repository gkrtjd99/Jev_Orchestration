// Sales taxes.
import { NotFoundError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { parsePositive } from './decimal.mjs';
import { toNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireList, requireRecord } from './validate.mjs';

/**
 * @typedef {object} TaxRule
 * @property {string} rate         percentage as decimal text ('20', '9.975'), not negative
 * @property {boolean} [compound]  a compound tax is charged on the net amount plus the taxes listed
 *                                 before it; any other tax is charged on the net amount alone
 *
 * @typedef {Record<string, TaxRule>} TaxTable  tax rules by tax code
 */

/**
 * The rule of a tax code. Throws NotFoundError UNKNOWN_TAX_CODE.
 * @param {TaxTable} table
 * @param {string} code
 * @returns {TaxRule}
 */
export function taxRule(table, code) {
  requireRecord(table, 'tax table');
  if (typeof code !== 'string' || !Object.hasOwn(table, code)) {
    throw new NotFoundError('UNKNOWN_TAX_CODE', `No tax rule for code ${String(code)}`);
  }
  return table[code];
}

/** The rate of a tax rule as a number of percent. */
export function ratePercent(rule) {
  return parsePositive(requireRecord(rule, 'tax rule').rate, 'tax rate');
}

/** The tax on a base that is already a number: base x rate, rounded half-up to the currency. */
export function taxValue(base, percent, digits) {
  return roundTo((base * percent) / 100, digits, 'half-up');
}

/**
 * The tax on a net amount: net x rate / 100, rounded half-up to the currency. A negative net amount (a
 * credit) gives a negative tax.
 * @param {string} net
 * @param {string} rate      percentage as decimal text
 * @param {string} currency
 * @returns {string}
 */
export function taxOn(net, rate, currency) {
  const digits = currencyDigits(currency);
  return toText(taxValue(toNumber(net, currency), parsePositive(rate, 'tax rate'), digits), currency);
}

/**
 * Splits an amount that includes tax into net and tax. The net amount is gross / (1 + rate / 100) rounded
 * half-up to the currency; the tax is what remains of the gross amount, so net + tax is always the gross
 * amount again.
 * @param {string} gross
 * @param {string} rate      percentage as decimal text
 * @param {string} currency
 * @returns {{ net: string, tax: string }}
 */
export function extractTax(gross, rate, currency) {
  const digits = currencyDigits(currency);
  const value = toNumber(gross, currency);
  const percent = parsePositive(rate, 'tax rate');
  const net = roundTo(value / (1 + percent / 100), digits, 'half-up');
  return { net: toText(net, currency), tax: toText(value - net, currency) };
}

/**
 * @typedef {object} TaxPart
 * @property {string} code
 * @property {string} base    what the tax was charged on
 * @property {string} amount  the tax
 */

/**
 * The taxes on one net amount under several tax codes, in the order the codes are given. Every tax is
 * rounded half-up on its own. The base of a compound tax contains the (rounded) taxes listed before it.
 *
 * @param {string} net
 * @param {string[]} codes
 * @param {TaxTable} table
 * @param {string} currency
 * @returns {{ taxes: TaxPart[], tax: string, gross: string }}
 */
export function taxBreakdown(net, codes, table, currency) {
  const digits = currencyDigits(currency);
  const value = toNumber(net, currency);
  const taxes = [];
  let taxed = 0;
  for (const code of requireList(codes, 'tax codes')) {
    const rule = taxRule(table, code);
    const base = rule.compound === true ? value + taxed : value;
    const amount = taxValue(base, ratePercent(rule), digits);
    taxed += amount;
    taxes.push({ code, base: toText(base, currency), amount: toText(amount, currency) });
  }
  return { taxes, tax: toText(taxed, currency), gross: toText(value + taxed, currency) };
}
