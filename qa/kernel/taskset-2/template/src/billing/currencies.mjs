// The currencies the depot invoices in.
import { ValidationError } from '../util/errors.mjs';

/**
 * @typedef {object} Currency
 * @property {number} digits  decimals of the minor unit: 2 for cents, 0 for currencies without a minor
 *                            unit, 3 for the dinars
 * @property {string} [cash]  smallest amount that can be paid in cash, where that is not the minor unit
 * @property {string} name
 */

/** @type {Record<string, Currency>} */
const CURRENCIES = {
  USD: { digits: 2, name: 'US dollar' },
  EUR: { digits: 2, name: 'Euro' },
  GBP: { digits: 2, name: 'Pound sterling' },
  CAD: { digits: 2, cash: '0.05', name: 'Canadian dollar' },
  CHF: { digits: 2, cash: '0.05', name: 'Swiss franc' },
  DKK: { digits: 2, cash: '0.50', name: 'Danish krone' },
  SEK: { digits: 2, cash: '1.00', name: 'Swedish krona' },
  JPY: { digits: 0, name: 'Japanese yen' },
  KRW: { digits: 0, cash: '10', name: 'South Korean won' },
  KWD: { digits: 3, name: 'Kuwaiti dinar' },
  BHD: { digits: 3, cash: '0.005', name: 'Bahraini dinar' },
};

function lookup(code) {
  const currency = typeof code === 'string' ? CURRENCIES[code] : undefined;
  if (!currency || !Object.hasOwn(CURRENCIES, code)) {
    throw new ValidationError('UNKNOWN_CURRENCY', `Unknown currency: ${String(code)}`);
  }
  return currency;
}

/** Number of decimals of the currency's minor unit. Throws ValidationError UNKNOWN_CURRENCY. */
export function currencyDigits(code) {
  return lookup(code).digits;
}

/**
 * The smallest amount of the currency that can be paid in cash, as an amount of that currency. For most
 * currencies that is one minor unit ('0.01', '1', '0.001').
 */
export function cashIncrement(code) {
  const currency = lookup(code);
  if (currency.cash !== undefined) return currency.cash;
  return currency.digits === 0 ? '1' : `0.${'0'.repeat(currency.digits - 1)}1`;
}

/** The codes of every known currency in alphabetical order. */
export function knownCurrencies() {
  return Object.keys(CURRENCIES).sort();
}

/** The display name of a currency. */
export function currencyName(code) {
  return lookup(code).name;
}
