// Converting amounts between currencies.
import { NotFoundError, ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { parseDecimal } from './decimal.mjs';
import { toNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireRecord, requireWhole } from './validate.mjs';

/**
 * @typedef {object} RateTable
 * @property {string} base                     the currency every rate is quoted against
 * @property {Record<string, string>} rates    units of the currency per one unit of the base currency,
 *                                             as decimal text ('151.37' for JPY when the base is USD)
 */

/**
 * The rate of a currency against the base of the table; the base itself has rate 1.
 * Throws NotFoundError NO_RATE when the table has no rate for the currency and ValidationError BAD_NUMBER
 * for a rate that is not a positive decimal.
 */
export function rateOf(table, currency) {
  requireRecord(table, 'rate table');
  currencyDigits(currency);
  if (currency === table.base) return 1;
  const rates = requireRecord(table.rates, 'rates');
  if (!Object.hasOwn(rates, currency)) throw new NotFoundError('NO_RATE', `No exchange rate for ${currency}`);
  const rate = parseDecimal(rates[currency], 'exchange rate');
  if (rate <= 0) throw new ValidationError('BAD_NUMBER', `An exchange rate must be positive: ${rates[currency]}`);
  return rate;
}

function converted(value, from, to, table, markup) {
  const digits = currencyDigits(to);
  return roundTo((value / rateOf(table, from)) * rateOf(table, to) * markup, digits, 'half-even');
}

/**
 * Converts an amount into another currency: amount / rate(from) x rate(to), rounded half-even to the
 * target currency. The amount is not rounded on the way through the base currency. Converting into the
 * currency the amount is already in changes nothing.
 *
 * @param {string} amount   an amount of `from`
 * @param {string} from
 * @param {string} to
 * @param {RateTable} table
 * @returns {string} an amount of `to`
 */
export function convert(amount, from, to, table) {
  const value = toNumber(amount, from);
  currencyDigits(to);
  if (from === to) return toText(value, to);
  return toText(converted(value, from, to, table, 1), to);
}

/**
 * Converts like `convert` and adds the depot's margin: the converted value is multiplied by
 * (1 + spreadBps / 10000) before the one rounding. No margin is taken when both currencies are the same.
 *
 * @param {string} amount
 * @param {string} from
 * @param {string} to
 * @param {RateTable} table
 * @param {number} spreadBps  margin in basis points, a whole number that is not negative
 * @returns {string} an amount of `to`
 */
export function convertWithSpread(amount, from, to, table, spreadBps) {
  const value = toNumber(amount, from);
  currencyDigits(to);
  requireWhole(spreadBps, 'spread');
  if (from === to) return toText(value, to);
  return toText(converted(value, from, to, table, 1 + spreadBps / 10000), to);
}

/**
 * The exchange gain or loss realised when a foreign-currency invoice is paid at another rate than it was
 * booked at.
 *
 * The invoice amount is converted into the home currency twice, with the table of the booking day and
 * with the table of the payment day, each conversion rounded on its own like `convert`. The difference
 * (payment-day value minus booking-day value) is the gain; a negative figure is a loss.
 *
 * @param {string} amount        the invoice amount, an amount of `currency`
 * @param {string} currency      the invoice currency
 * @param {string} home          the currency the books are kept in
 * @param {RateTable} booked     rates of the booking day
 * @param {RateTable} settled    rates of the payment day
 * @returns {{ booked: string, settled: string, gain: string }}  amounts of the home currency
 */
export function realisedDifference(amount, currency, home, booked, settled) {
  const before = convert(amount, currency, home, booked);
  const after = convert(amount, currency, home, settled);
  return { booked: before, settled: after, gain: toText(toNumber(after, home) - toNumber(before, home), home) };
}
