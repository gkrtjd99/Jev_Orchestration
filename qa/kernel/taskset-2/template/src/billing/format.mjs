// Amounts as they are printed on invoices, statements and reports.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { toNumber } from './money.mjs';
import { requireRecord } from './validate.mjs';

const STYLES = ['plain', 'grouped', 'accounting'];

/**
 * @typedef {object} FormatOptions
 * @property {'plain' | 'grouped' | 'accounting'} [style]  `plain` when left out
 * @property {boolean} [code]   put the currency code after the amount, separated by a space
 */

/** Puts a comma between every three digits of a whole number, counted from the right. */
function group(whole) {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Formats an amount for print.
 *
 * - `plain`: '-1234567.50'
 * - `grouped`: the digits before the point in groups of three, '-1,234,567.50'
 * - `accounting`: grouped, and a negative amount in parentheses instead of with a minus sign,
 *   '(1,234,567.50)'
 *
 * The amount always has the decimals of its currency. Zero is neither signed nor put in parentheses.
 * With `code` the currency code follows: '(1,234,567.50) USD'.
 *
 * Throws ValidationError BAD_OPTION for another style.
 *
 * @param {string} amount
 * @param {string} currency
 * @param {FormatOptions} [options]
 * @returns {string}
 */
export function formatAmount(amount, currency, options = {}) {
  const digits = currencyDigits(currency);
  const value = toNumber(amount, currency);
  requireRecord(options, 'options');
  const style = options.style ?? 'plain';
  if (!STYLES.includes(style)) throw new ValidationError('BAD_OPTION', `Unknown style: ${String(style)}`);
  const negative = value < 0;
  const [whole, fraction] = Math.abs(value).toFixed(digits).split('.');
  const number = (style === 'plain' ? whole : group(whole)) + (fraction === undefined ? '' : `.${fraction}`);
  let text;
  if (!negative) text = number;
  else if (style === 'accounting') text = `(${number})`;
  else text = `-${number}`;
  return options.code === true ? `${text} ${currency}` : text;
}
