// Currency amounts on invoices, quotes and statements.
import { ValidationError } from '../util/errors.mjs';
import { figure, text } from './guard.mjs';

/** Decimals of the minor unit per currency. */
const MINOR_DIGITS = Object.freeze({ USD: 2, EUR: 2, GBP: 2, SGD: 2, JPY: 0, KRW: 0, KWD: 3, BHD: 3, CLF: 4 });
export const CURRENCIES = Object.freeze(Object.keys(MINOR_DIGITS));
export const AMOUNT_STYLES = Object.freeze(['plain', 'accounting']);

const AMOUNT_TEXT = /^(\()?(-)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(\))?$/;

/** How many decimals amounts in the currency carry. */
export function minorDigits(currency) {
  if (!CURRENCIES.includes(text(currency))) throw new ValidationError('UNKNOWN_CURRENCY', 'Unknown currency');
  return MINOR_DIGITS[currency];
}

/**
 * An amount as printed: rounded to the currency's minor unit, thousands grouped, the currency code
 * after it. '-1,250.50 USD' in the plain style, '(1,250.50) USD' in the accounting style. An amount
 * that rounds to zero carries no sign.
 */
export function formatAmount(amount, currency, style = 'plain') {
  figure(amount);
  const places = minorDigits(currency);
  if (!AMOUNT_STYLES.includes(style)) throw new ValidationError('UNKNOWN_STYLE', 'Unknown amount style');
  if (!Number.isFinite(amount) || Math.abs(amount) >= 1e21) throw new ValidationError('AMOUNT_OUT_OF_RANGE', 'The amount cannot be printed');
  const fixed = Math.abs(amount).toFixed(places);
  const [whole, fraction] = fixed.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = fraction === undefined ? grouped : `${grouped}.${fraction}`;
  const negative = amount < 0 && Number(fixed) !== 0;
  if (!negative) return `${body} ${currency}`;
  return style === 'accounting' ? `(${body}) ${currency}` : `-${body} ${currency}`;
}

/**
 * An amount as typed or scanned: digits, optionally grouped in thousands with commas, optional
 * decimals, negative with a minus sign or in brackets. Gives the figure nearest to the amount.
 */
export function readAmount(source) {
  const match = AMOUNT_TEXT.exec(text(source).trim());
  if (!match || (match[1] === undefined) !== (match[5] === undefined)) {
    throw new ValidationError('UNREADABLE_AMOUNT', 'Not an amount');
  }
  const value = Number(match[3].replaceAll(',', '') + (match[4] ?? ''));
  return match[1] !== undefined || match[2] !== undefined ? -value : value;
}
