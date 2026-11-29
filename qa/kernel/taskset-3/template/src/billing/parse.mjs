// Amounts as people type them into the payment and adjustment forms.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { toText } from './money.mjs';

// (1) opening parenthesis  (2) sign  (3) digits, plain or in comma groups of three  (4) decimals
// (5) closing parenthesis
const TYPED = /^(\()?([+-])?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(\))?$/;
const CODE_FIRST = /^([A-Z]{3})\s+(.+)$/;
const CODE_LAST = /^(.+?)\s+([A-Z]{3})$/;

/**
 * Reads an amount the way it is typed and returns it as a canonical amount of the currency.
 *
 * Accepted, after surrounding white space is removed:
 * - digits, optionally in groups of three separated by commas ('1234567', '1,234,567'); a comma anywhere
 *   else is an error
 * - optionally a point and decimals, at most as many as the currency has
 * - a leading '+' or '-', or the whole number in parentheses for a negative amount ('(12.50)'), not both
 * - the currency code before or after the number, separated by white space ('USD 12.50', '12.50 USD');
 *   a code that is not the expected currency throws ValidationError CURRENCY_MISMATCH
 *
 * Everything else throws ValidationError BAD_AMOUNT.
 *
 * @param {string} text
 * @param {string} currency
 * @returns {string}
 */
export function parseUserAmount(text, currency) {
  const digits = currencyDigits(currency);
  if (typeof text !== 'string') throw new ValidationError('BAD_AMOUNT', 'An amount must be typed as text');
  let body = text.trim();
  const coded = CODE_FIRST.exec(body) ?? CODE_LAST.exec(body);
  if (coded) {
    const first = CODE_FIRST.test(body);
    const code = first ? coded[1] : coded[2];
    if (code !== currency) throw new ValidationError('CURRENCY_MISMATCH', `Expected an amount in ${currency}, got ${code}`);
    body = first ? coded[2] : coded[1];
  }
  const match = TYPED.exec(body);
  const bracketed = match !== null && match[1] !== undefined;
  if (!match || bracketed !== (match[5] !== undefined) || (bracketed && match[2] !== undefined) || (match[4] ?? '').length > digits) {
    throw new ValidationError('BAD_AMOUNT', `Not an amount in ${currency}: ${text}`);
  }
  const magnitude = Number(`${match[3].replace(/,/g, '')}.${match[4] ?? '0'}`);
  const negative = bracketed || match[2] === '-';
  return toText(negative ? -magnitude : magnitude, currency);
}
