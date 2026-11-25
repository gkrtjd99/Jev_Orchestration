// How old the open receivables are.
import { largestRemainder } from './allocate.mjs';
import { dayNumber } from './dates.mjs';
import { fixedDecimal } from './decimal.mjs';
import { toNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireList, requireRecord } from './validate.mjs';

/** The buckets of the report with the last day overdue that still belongs to each. */
const BUCKETS = [
  { bucket: 'current', lastDay: 0 },
  { bucket: '1-30', lastDay: 30 },
  { bucket: '31-60', lastDay: 60 },
  { bucket: '61-90', lastDay: 90 },
  { bucket: 'over-90', lastDay: Infinity },
];

/**
 * @typedef {object} AgingBucket
 * @property {string} bucket   'current', '1-30', '31-60', '61-90' or 'over-90'
 * @property {string} amount   open balance in the bucket
 * @property {string} share    the bucket's percentage of the total with one decimal, for example '37.5'
 */

/**
 * Sorts open balances into buckets by the days they are overdue on the report date. An invoice that is
 * not yet due, or due on the report date, is `current`. Invoices without a positive balance are left out.
 *
 * The shares are the buckets' percentages of the total in tenths of a percent. They are made to add up
 * to exactly 100.0 the way allocate does it: every share is rounded down to a tenth, and the tenths that
 * are missing go to the buckets that lost the largest fraction, the earlier bucket first on a tie. When
 * nothing is open every share is '0.0'.
 *
 * @param {{ dueDate: string, balance: string }[]} invoices
 * @param {string} asOf       report date
 * @param {string} currency
 * @returns {{ buckets: AgingBucket[], total: string }}  always all five buckets, in the order above
 */
export function agingReport(invoices, asOf, currency) {
  const today = dayNumber(asOf);
  const amounts = BUCKETS.map(() => 0);
  for (const invoice of requireList(invoices, 'invoices')) {
    requireRecord(invoice, 'invoice');
    const balance = toNumber(invoice.balance, currency);
    const overdue = today - dayNumber(invoice.dueDate);
    if (balance <= 0) continue;
    amounts[BUCKETS.findIndex((entry) => overdue <= entry.lastDay)] += balance;
  }
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  let tenths = amounts.map(() => 0);
  if (total > 0) {
    const exact = amounts.map((amount) => (amount / total) * 1000);
    const floored = exact.map((value) => roundTo(value, 0, 'down'));
    tenths = largestRemainder(exact, floored, 1000 - floored.reduce((sum, value) => sum + value, 0));
  }
  return {
    buckets: BUCKETS.map((entry, index) => ({
      bucket: entry.bucket,
      amount: toText(amounts[index], currency),
      share: fixedDecimal(tenths[index] / 10, 1),
    })),
    total: toText(total, currency),
  };
}
