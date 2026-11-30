// Amounts of the ledger. Outside the subsystem an amount is text in major units ('1200.00'); inside it is
// a BigInt count of minor units, so that sums stay exact however large they get.
import { ValidationError } from '../util/errors.mjs';

// ISO 4217 minor units of the currencies the depot keeps books in.
const MINOR_DIGITS = Object.freeze({ USD: 2, EUR: 2, KRW: 0, JPY: 0, KWD: 3 });

const AMOUNT_TEXT = /^(\d+)(?:\.(\d+))?$/;

export const isKnownCurrency = (code) => typeof code === 'string' && Object.hasOwn(MINOR_DIGITS, code);

/** Decimals of the currency's minor unit. ValidationError UNKNOWN_CURRENCY for a currency the ledger does not keep. */
export function minorDigits(currency) {
  if (!isKnownCurrency(currency)) throw new ValidationError('UNKNOWN_CURRENCY', `Unknown currency: ${String(currency)}`);
  return MINOR_DIGITS[currency];
}

/**
 * '1200.50' USD -> 120050n, '9000' KRW -> 9000n. The text must be an unsigned decimal number with no more
 * decimals than the currency has; anything else is ValidationError INVALID_AMOUNT.
 */
export function parseAmount(text, currency) {
  const digits = minorDigits(currency);
  const match = typeof text === 'string' ? AMOUNT_TEXT.exec(text) : null;
  if (!match || (match[2] ?? '').length > digits) {
    throw new ValidationError('INVALID_AMOUNT', `Not a valid ${currency} amount: ${String(text)}`);
  }
  return BigInt(match[1] + (match[2] ?? '').padEnd(digits, '0'));
}

/** 120050n USD -> '1200.50', 9000n KRW -> '9000', -5n USD -> '-0.05'. */
export function formatAmount(minor, currency) {
  const digits = minorDigits(currency);
  const sign = minor < 0n ? '-' : '';
  const text = String(minor < 0n ? -minor : minor).padStart(digits + 1, '0');
  return digits === 0 ? sign + text : `${sign}${text.slice(0, -digits)}.${text.slice(-digits)}`;
}
