// Invoice lines: a quantity of something at a unit price, possibly with a line discount.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { fixedDecimal, parseDecimal, parsePercent, parsePositive } from './decimal.mjs';
import { toNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireRecord } from './validate.mjs';

/**
 * @typedef {object} Line
 * @property {string} quantity            decimal text, not negative ('3', '1.75')
 * @property {string} unitPrice           price of one unit as decimal text. Unit prices are finer than the
 *                                        currency ('0.0035' per kilogram and day) and may be negative
 *                                        (an adjustment line)
 * @property {string} [discountPercent]   line discount from 0 to 100
 * @property {string} [taxCode]           key of the tax table, see tax.mjs
 */

/** Unit prices are quoted and stored with this many decimals. */
export const UNIT_PRICE_DECIMALS = 6;

/**
 * The value of a line before any rounding: quantity x unit price, less the line discount.
 * Rounding is left to the caller because an invoice either rounds line by line or once per tax code.
 * @param {Line} line
 * @returns {number}
 */
export function lineValue(line) {
  requireRecord(line, 'line');
  const quantity = parsePositive(line.quantity, 'quantity');
  const unitPrice = parseDecimal(line.unitPrice, 'unit price');
  const discount = line.discountPercent === undefined ? 0 : parsePercent(line.discountPercent, 'line discount');
  return (quantity * unitPrice * (100 - discount)) / 100;
}

/**
 * The amount of a line as it is printed: the line value rounded half-up to the currency.
 * @param {Line} line
 * @param {string} currency
 * @returns {string}
 */
export function lineAmount(line, currency) {
  const digits = currencyDigits(currency);
  return toText(roundTo(lineValue(line), digits, 'half-up'), currency);
}

/**
 * The unit price behind a total: total / quantity with UNIT_PRICE_DECIMALS decimals, rounded half-even.
 * Throws ValidationError DIVISION_BY_ZERO when the quantity is zero.
 * @param {string} total     an amount of the currency
 * @param {string} quantity  decimal text, not negative
 * @param {string} currency
 * @returns {string} for example '0.003500'
 */
export function unitPriceOf(total, quantity, currency) {
  const value = toNumber(total, currency);
  const units = parsePositive(quantity, 'quantity');
  if (units === 0) throw new ValidationError('DIVISION_BY_ZERO', 'A unit price needs a quantity');
  return fixedDecimal(roundTo(value / units, UNIT_PRICE_DECIMALS, 'half-even'), UNIT_PRICE_DECIMALS);
}
