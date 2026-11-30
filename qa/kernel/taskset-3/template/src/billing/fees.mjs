// Fees: interest on late payments and the cost of taking card payments.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { parsePercent, parsePositive } from './decimal.mjs';
import { toNumber, toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireRecord, requireWhole } from './validate.mjs';

const DAYS_PER_YEAR = 365;

/**
 * @typedef {object} LateFeeOptions
 * @property {number} [graceDays]  days after the due date during which no fee is charged, 0 when left out
 * @property {string} [minimum]    the least that is charged once a fee is due
 * @property {string} [maximum]    the most that is charged
 */

/**
 * Interest on an overdue balance.
 *
 * No fee is due for a balance that is not positive or while the days late do not exceed the grace days.
 * Otherwise the fee is simple interest over all the days late (the grace days included):
 * balance x annual rate / 100 x days late / 365, rounded with mode `ceiling` to the currency. The minimum
 * is applied to that first and the maximum last.
 *
 * @param {string} balance
 * @param {string} annualRate   percent per year as decimal text, not negative
 * @param {number} daysLate     whole days since the due date
 * @param {string} currency
 * @param {LateFeeOptions} [options]
 * @returns {string}
 */
export function lateFee(balance, annualRate, daysLate, currency, options = {}) {
  const digits = currencyDigits(currency);
  const value = toNumber(balance, currency);
  const rate = parsePositive(annualRate, 'annual rate');
  requireWhole(daysLate, 'days late');
  const graceDays = options.graceDays === undefined ? 0 : requireWhole(options.graceDays, 'grace days');
  if (value <= 0 || daysLate <= graceDays) return toText(0, currency);
  let fee = roundTo((((value * rate) / 100) * daysLate) / DAYS_PER_YEAR, digits, 'ceiling');
  if (options.minimum !== undefined) fee = Math.max(fee, toPositiveNumber(options.minimum, currency, 'minimum'));
  if (options.maximum !== undefined) fee = Math.min(fee, toPositiveNumber(options.maximum, currency, 'maximum'));
  return toText(fee, currency);
}

/**
 * @typedef {object} CardFee
 * @property {string} percent   percentage of the charged amount
 * @property {string} [fixed]   amount per payment, zero when left out
 */

function readFee(fee, currency) {
  requireRecord(fee, 'fee');
  return {
    percent: parsePercent(fee.percent, 'fee percentage'),
    fixed: fee.fixed === undefined ? 0 : toPositiveNumber(fee.fixed, currency, 'fixed fee'),
  };
}

/**
 * What the card processor keeps of a payment: the percentage of the amount rounded half-up to the
 * currency, plus the fixed part.
 * @param {string} amount   the amount charged to the card, not negative
 * @param {CardFee} fee
 * @param {string} currency
 * @returns {{ fee: string, net: string }}  net is what arrives: amount - fee
 */
export function processingFee(amount, fee, currency) {
  const digits = currencyDigits(currency);
  const value = toPositiveNumber(amount, currency, 'amount');
  const { percent, fixed } = readFee(fee, currency);
  const kept = roundTo((value * percent) / 100, digits, 'half-up') + fixed;
  return { fee: toText(kept, currency), net: toText(value - kept, currency) };
}

/**
 * The amount to charge to a card so that `net` is left after the processor's fee:
 * (net + fixed) / (1 - percent / 100), rounded with mode `ceiling` so that the depot is never short.
 * Throws ValidationError BAD_NUMBER for a fee of 100 percent.
 * @param {string} net      the amount that must arrive, not negative
 * @param {CardFee} fee
 * @param {string} currency
 * @returns {string}
 */
export function grossUp(net, fee, currency) {
  const digits = currencyDigits(currency);
  const value = toPositiveNumber(net, currency, 'net amount');
  const { percent, fixed } = readFee(fee, currency);
  if (percent === 100) throw new ValidationError('BAD_NUMBER', 'A fee of 100 percent leaves nothing');
  return toText(roundTo((value + fixed) / (1 - percent / 100), digits, 'ceiling'), currency);
}
