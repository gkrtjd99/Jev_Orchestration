// Amounts on the wire: what the payment provider and the accounting export exchange with us.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { toNumber, toText } from './money.mjs';
import { requireRecord } from './validate.mjs';

const WHOLE = /^-?\d+$/;

/**
 * The amount as a whole number of minor units, written as decimal digits with a minus sign for negative
 * amounts: '12.50' USD is '1250', '-3' JPY is '-3', '0.005' KWD is '5'. Zero is '0'.
 * @param {string} amount
 * @param {string} currency
 * @returns {string}
 */
export function toMinorUnits(amount, currency) {
  const digits = currencyDigits(currency);
  const minor = Math.round(toNumber(amount, currency) * 10 ** digits);
  return String(minor === 0 ? 0 : minor);
}

/**
 * The amount that a whole number of minor units stands for. Throws ValidationError BAD_AMOUNT unless the
 * text is an optional minus sign followed by digits.
 * @param {string} minor
 * @param {string} currency
 * @returns {string}
 */
export function fromMinorUnits(minor, currency) {
  const digits = currencyDigits(currency);
  if (typeof minor !== 'string' || !WHOLE.test(minor)) throw new ValidationError('BAD_AMOUNT', `Not a number of minor units: ${String(minor)}`);
  return toText(Number(minor) / 10 ** digits, currency);
}

/**
 * @typedef {object} WireAmount
 * @property {string} currency
 * @property {string} value     the canonical amount
 * @property {string} minor     the same amount in minor units, see toMinorUnits
 * @property {number} exponent  decimals of the currency
 */

/**
 * The wire form of an amount.
 * @param {string} amount
 * @param {string} currency
 * @returns {WireAmount}
 */
export function encodeAmount(amount, currency) {
  const digits = currencyDigits(currency);
  const value = toText(toNumber(amount, currency), currency);
  return { currency, value, minor: toMinorUnits(value, currency), exponent: digits };
}

/**
 * Reads the wire form of an amount and returns the canonical amount.
 *
 * The wire form says the same thing three times, and senders get it wrong; a message whose parts do not
 * agree is refused with ValidationError INCONSISTENT: the exponent must be the number of decimals of the
 * currency, and `minor` must be exactly the minor units of `value`.
 *
 * @param {WireAmount} wire
 * @returns {string}
 */
export function decodeAmount(wire) {
  requireRecord(wire, 'wire amount');
  const digits = currencyDigits(wire.currency);
  const value = toText(toNumber(wire.value, wire.currency), wire.currency);
  if (wire.exponent !== digits || wire.minor !== toMinorUnits(value, wire.currency)) {
    throw new ValidationError('INCONSISTENT', 'The parts of the wire amount do not agree');
  }
  return value;
}
