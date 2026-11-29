// Writing off small balances that are not worth chasing (or refunding).
import { toNumber, toPositiveNumber, toText } from './money.mjs';
import { compareText, requireList, requireRecord, requireText } from './validate.mjs';

// Amounts that differ by less than this are equal; only arithmetic noise is that small.
const SAME = 1e-9;

/**
 * @typedef {object} WriteOff
 * @property {string} id       invoice id
 * @property {string} amount   the adjustment that brings the invoice to zero: minus its balance
 */

/**
 * Picks the invoices whose open balance is small enough to be written off.
 *
 * An invoice is written off when its balance is not zero and the magnitude of the balance is at most the
 * threshold; a balance of exactly the threshold is written off, and small overpayments (negative
 * balances) are written off like small underpayments. Invoices with a balance of zero need no adjustment
 * and are neither written off nor kept.
 *
 * @param {{ id: string, balance: string }[]} invoices
 * @param {string} threshold   an amount, not negative
 * @param {string} currency
 * @returns {{ writeOffs: WriteOff[], total: string, kept: string[] }}  the write-offs ordered by invoice
 *          id, the sum of their adjustments, and the ids (in order) of the invoices that stay open
 */
export function writeOffSmallBalances(invoices, threshold, currency) {
  const most = toPositiveNumber(threshold, currency, 'threshold');
  const rows = requireList(invoices, 'invoices').map((invoice) => {
    requireRecord(invoice, 'invoice');
    return { id: requireText(invoice.id, 'invoice id'), balance: toNumber(invoice.balance, currency) };
  });
  rows.sort((a, b) => compareText(a.id, b.id));
  const writeOffs = [];
  const kept = [];
  let total = 0;
  for (const row of rows) {
    if (Math.abs(row.balance) < SAME) continue;
    if (Math.abs(row.balance) <= most + SAME) {
      writeOffs.push({ id: row.id, amount: toText(-row.balance, currency) });
      total -= row.balance;
    } else {
      kept.push(row.id);
    }
  }
  return { writeOffs, total: toText(total, currency), kept };
}
