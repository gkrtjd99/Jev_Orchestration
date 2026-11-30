// How much of its credit limit a customer is using.
import { fixedDecimal } from './decimal.mjs';
import { toNumber, toPositiveNumber, toText } from './money.mjs';
import { requireList, requireRecord } from './validate.mjs';

// Amounts that differ by less than this are equal; only arithmetic noise is that small.
const SAME = 1e-9;

/**
 * @typedef {object} CreditAccount
 * @property {string} limit        the credit limit, not negative
 * @property {string} balance      what the customer owes (negative: the customer is in credit)
 * @property {string[]} [pending]  charges that are booked but not yet invoiced
 *
 * @typedef {object} Exposure
 * @property {string} exposure        balance plus all pending charges
 * @property {string} available       what can still be charged: limit - exposure, never less than zero
 * @property {boolean} exceeded       the exposure is more than the limit; an exposure of exactly the
 *                                    limit is still within it
 * @property {string | null} utilization  exposure as a percentage of the limit with one decimal, rounded
 *                                    half-up ('87.5'); null when the limit is zero
 */

/**
 * Where a customer stands against its credit limit.
 * @param {CreditAccount} account
 * @param {string} currency
 * @returns {Exposure}
 */
export function creditExposure(account, currency) {
  requireRecord(account, 'account');
  const limit = toPositiveNumber(account.limit, currency, 'limit');
  let exposure = toNumber(account.balance, currency);
  for (const charge of requireList(account.pending ?? [], 'pending charges')) exposure += toNumber(charge, currency);
  return {
    exposure: toText(exposure, currency),
    available: toText(Math.max(0, limit - exposure), currency),
    exceeded: exposure - limit > SAME,
    utilization: limit === 0 ? null : fixedDecimal((exposure / limit) * 100, 1),
  };
}
