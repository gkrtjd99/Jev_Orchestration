// Amounts of money: decimal text at the boundary, numbers of the major unit inside.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { roundTo } from './rounding.mjs';

const AMOUNT = /^-?\d+(?:\.(\d+))?$/;

/**
 * Reads an amount of the given currency.
 *
 * Accepted is an optional minus sign, digits, and optionally a point followed by at most as many digits
 * as the currency has decimals ('12', '12.5' and '12.50' are the same USD amount). Anything else,
 * including an amount with more decimals than the currency has, throws ValidationError BAD_AMOUNT. The
 * currency is checked first (UNKNOWN_CURRENCY).
 *
 * @param {string} text
 * @param {string} currency
 * @returns {number} the amount in the major unit of the currency
 */
export function toNumber(text, currency) {
  const digits = currencyDigits(currency);
  const match = typeof text === 'string' ? AMOUNT.exec(text) : null;
  if (!match || (match[1] ?? '').length > digits) {
    throw new ValidationError('BAD_AMOUNT', `Not an amount in ${currency}: ${String(text)}`);
  }
  return Number(text);
}

/**
 * Writes an amount of the given currency: plain digits, a minus sign for negative amounts and exactly the
 * currency's number of decimals. Zero is written without a sign.
 *
 * Callers pass values that already are amounts of the currency (sums and differences of amounts, or the
 * result of a rounding in the mode their rule asks for).
 *
 * @param {number} value
 * @param {string} currency
 * @returns {string}
 */
export function toText(value, currency) {
  const digits = currencyDigits(currency);
  const settled = roundTo(value, digits, 'half-up');
  return (settled === 0 ? 0 : settled).toFixed(digits);
}

/** Like toNumber, for an amount that must not be negative (prices, balances to pay off, limits). */
export function toPositiveNumber(text, currency, label = 'amount') {
  const value = toNumber(text, currency);
  if (value < 0) throw new ValidationError('BAD_AMOUNT', `${label} must not be negative: ${text}`);
  return value;
}

/**
 * The canonical text of an amount: '12.5' becomes '12.50' in USD, '-0' becomes '0' in JPY.
 * Throws like toNumber.
 */
export function normalizeAmount(text, currency) {
  return toText(toNumber(text, currency), currency);
}
