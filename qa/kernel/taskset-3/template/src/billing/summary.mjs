// Totals per customer for the sales report. Customers are invoiced in more than one currency.
import { toNumber, toText } from './money.mjs';
import { compareText, requireList, requireRecord, requireText } from './validate.mjs';

/**
 * @typedef {object} InvoiceRow
 * @property {string} customer
 * @property {string} currency
 * @property {string} total      an amount of the row's own currency
 *
 * @typedef {object} CustomerTotal
 * @property {string} customer
 * @property {string} currency
 * @property {number} invoices   how many invoices went into the total
 * @property {string} total      their sum, an amount of that currency
 * @property {string} largest    the largest single invoice total
 */

/**
 * Adds up invoice totals per customer and currency. Amounts of different currencies are never added
 * together: a customer invoiced in two currencies has two entries.
 *
 * @param {InvoiceRow[]} rows
 * @returns {CustomerTotal[]} ordered by customer, and for one customer by currency code
 */
export function totalsByCustomer(rows) {
  const groups = new Map();
  for (const row of requireList(rows, 'invoice rows')) {
    requireRecord(row, 'invoice row');
    const customer = requireText(row.customer, 'customer');
    const value = toNumber(row.total, row.currency);
    const key = `${row.currency} ${customer}`;
    const group = groups.get(key) ?? { customer, currency: row.currency, invoices: 0, total: 0, largest: -Infinity };
    groups.set(key, group);
    group.invoices += 1;
    group.total += value;
    group.largest = Math.max(group.largest, value);
  }
  return [...groups.values()]
    .sort((a, b) => compareText(a.customer, b.customer) || compareText(a.currency, b.currency))
    .map((group) => ({
      customer: group.customer,
      currency: group.currency,
      invoices: group.invoices,
      total: toText(group.total, group.currency),
      largest: toText(group.largest, group.currency),
    }));
}
