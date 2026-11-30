// Recurring revenue of subscriptions (storage contracts, platform fees).
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireCount, requireList, requireRecord } from './validate.mjs';

/**
 * How many billing intervals make up a month: a year is twelve months, a quarter three, and the weekly
 * plans are billed 52 times a year.
 */
const PER_MONTH = { week: 52 / 12, month: 1, quarter: 1 / 3, year: 1 / 12 };

function perMonth(interval) {
  if (typeof interval !== 'string' || !Object.hasOwn(PER_MONTH, interval)) {
    throw new ValidationError('BAD_INTERVAL', `Unknown billing interval: ${String(interval)}`);
  }
  return PER_MONTH[interval];
}

/**
 * What a price per billing interval comes to per month, rounded half-even to the currency.
 * @param {string} price     price per interval, not negative
 * @param {'week' | 'month' | 'quarter' | 'year'} interval
 * @param {string} currency
 * @returns {string}
 */
export function monthlyValue(price, interval, currency) {
  const digits = currencyDigits(currency);
  const value = toPositiveNumber(price, currency, 'price');
  return toText(roundTo(value * perMonth(interval), digits, 'half-even'), currency);
}

/**
 * @typedef {object} Subscription
 * @property {string} price       price per interval for one seat
 * @property {'week' | 'month' | 'quarter' | 'year'} interval
 * @property {number} [quantity]  seats, 1 when left out
 */

/**
 * Monthly recurring revenue of a book of subscriptions: the monthly values of all subscriptions (price x
 * quantity per month) added up without rounding, and the sum rounded half-even once. It is a reporting
 * figure, so it is not the sum of rounded monthly values.
 *
 * @param {Subscription[]} subscriptions
 * @param {string} currency
 * @returns {string}
 */
export function monthlyRecurringRevenue(subscriptions, currency) {
  const digits = currencyDigits(currency);
  let total = 0;
  for (const subscription of requireList(subscriptions, 'subscriptions')) {
    requireRecord(subscription, 'subscription');
    const quantity = subscription.quantity === undefined ? 1 : requireCount(subscription.quantity, 'quantity');
    total += toPositiveNumber(subscription.price, currency, 'price') * quantity * perMonth(subscription.interval);
  }
  return toText(roundTo(total, digits, 'half-even'), currency);
}
