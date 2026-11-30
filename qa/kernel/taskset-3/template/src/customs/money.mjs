// Amounts of money as texts with the number of decimals of their currency.
import { ValidationError } from '../util/errors.mjs';
import { exact, isDecimal, order, plus, toText, ZERO } from './exact.mjs';

/** Minor-unit digits of the currencies the office handles. */
export const CURRENCY_DIGITS = Object.freeze({
  KRW: 0,
  JPY: 0,
  USD: 2,
  EUR: 2,
  GBP: 2,
  CNY: 2,
  KWD: 3,
  BHD: 3,
});

export const isCurrency = (code) => typeof code === 'string' && Object.hasOwn(CURRENCY_DIGITS, code);

/**
 * Number of decimals of a currency.
 * @throws {ValidationError} UNKNOWN_CURRENCY
 */
export function digitsOf(currency) {
  if (!isCurrency(currency)) throw new ValidationError('UNKNOWN_CURRENCY', `unknown currency: ${String(currency)}`);
  return CURRENCY_DIGITS[currency];
}

/**
 * An exact value as an amount of `currency`: a text with exactly the decimals of the currency.
 * @param {{n: bigint, d: bigint}} value
 * @param {string} currency
 * @param {'half-up'|'down'|'up'} [mode]  how to round what does not fit; half up unless the caller says otherwise
 */
export function toMoney(value, currency, mode = 'half-up') {
  return toText(value, digitsOf(currency), mode);
}

/** True when `text` is a decimal text with no more decimals than `currency` has. */
export function isMoney(text, currency) {
  if (!isDecimal(text)) return false;
  return (text.split('.')[1] ?? '').length <= digitsOf(currency);
}

/**
 * The exact value of an amount of `currency`.
 * @throws {ValidationError} INVALID_AMOUNT when `text` is not an amount of that currency
 */
export function moneyValue(text, currency) {
  if (!isMoney(text, currency)) throw new ValidationError('INVALID_AMOUNT', `not an amount of ${currency}: ${String(text)}`);
  return exact(text);
}

/** The sum of amounts, as an amount of `currency`. */
export function sumMoney(amounts, currency) {
  return toMoney(amounts.reduce((total, amount) => plus(total, exact(amount)), ZERO), currency);
}

/** -1, 0 or 1: compares two amounts by value, whatever their number of decimals. */
export const compareMoney = (a, b) => order(exact(a), exact(b));

export const zeroMoney = (currency) => toMoney(ZERO, currency);
