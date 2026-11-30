// Exchange rates of the customs office and conversion into the currency of the schedule.
//
// A rate table is a list of entries { currency, validFrom, rate, per? }:
//   currency   the foreign currency
//   validFrom  first date (at the office) on which the entry applies
//   rate       units of the home currency for `per` units of the foreign currency, a decimal text
//   per        a decimal text, "1" when left out (the office quotes JPY per 100)
// The rules are in docs/valuation.md, "Exchange rates".
import { NotFoundError } from '../util/errors.mjs';
import { exact, over, times } from './exact.mjs';
import { toMoney } from './money.mjs';

/**
 * The entry of `currency` that applies on `date`.
 * @param {Array<object>} rates
 * @param {string} currency
 * @param {string} date  a date at the office
 * @throws {NotFoundError} NO_EXCHANGE_RATE when no entry of the currency has started by `date`
 */
export function findRate(rates, currency, date) {
  let found = null;
  for (const entry of rates) {
    if (entry.currency !== currency || entry.validFrom > date) continue;
    found = entry;
  }
  if (found === null) throw new NotFoundError('NO_EXCHANGE_RATE', `no exchange rate for ${currency} on ${date}`);
  return found;
}

/**
 * An amount of `currency` as an amount of the home currency.
 * @param {string} amount    decimal text
 * @param {string} currency  currency of `amount`
 * @param {string} date      the date at the office whose rate applies
 * @param {Array<object>} rates
 * @param {string} home      the currency of the schedule
 * @returns {string} an amount of `home`
 */
export function convert(amount, currency, date, rates, home) {
  const value = exact(amount);
  if (currency === home) return toMoney(value, home);
  const entry = findRate(rates, currency, date);
  const converted = toMoney(times(value, exact(entry.rate)), home);
  return entry.per === undefined ? converted : toMoney(over(exact(converted), exact(entry.per)), home);
}
