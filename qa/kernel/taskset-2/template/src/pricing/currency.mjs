// The currencies quotes are issued in and how many decimals an amount in each of them has.
import { ValidationError } from '../util/errors.mjs';
import { roundTo, toText } from './decimal.mjs';

// ISO 4217 minor units.
const MINOR_DIGITS = Object.freeze({
  USD: 2,
  EUR: 2,
  GBP: 2,
  JPY: 0,
  KRW: 0,
  KWD: 3,
  BHD: 3,
});

export const isKnownCurrency = (code) => typeof code === 'string' && Object.hasOwn(MINOR_DIGITS, code);

/** Number of decimals of the currency's minor unit: 2 for USD, 0 for JPY, 3 for KWD. */
export function minorDigits(code) {
  if (!isKnownCurrency(code)) throw new ValidationError('UNKNOWN_CURRENCY', `Unknown currency: ${String(code)}`);
  return MINOR_DIGITS[code];
}

/** Rounds an amount to the currency's minor unit, ties away from zero. */
export const roundMoney = (amount, code) => roundTo(amount, minorDigits(code));

/** Amount text with exactly the currency's decimals: '12.50' USD, '1250' JPY, '1.235' KWD. */
export const formatMoney = (amount, code) => toText(roundMoney(amount, code), minorDigits(code));
