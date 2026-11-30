// Matching incoming payments with open invoices, and refunds.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { dayNumber } from './dates.mjs';
import { toNumber, toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { compareText, requireList, requireRecord, requireText } from './validate.mjs';

// Two amounts that differ by less than this are the same amount; only arithmetic noise is that small.
const SAME = 1e-9;

/**
 * @typedef {object} OpenInvoice
 * @property {string} id
 * @property {string} dueDate   'YYYY-MM-DD'
 * @property {string} balance   what is still open
 *
 * @typedef {object} Application
 * @property {string} id        invoice id
 * @property {string} amount    what the invoice received from the payment
 * @property {string} balance   what is open on the invoice afterwards
 * @property {boolean} settled  the invoice is paid in full: its balance is zero
 */

/**
 * Applies a payment to open invoices, the invoice that fell due first being served first (invoices due
 * on the same day in the order of their ids). Each invoice receives as much as it has open, as long as
 * the payment lasts. Invoices without a positive balance receive nothing.
 *
 * @param {OpenInvoice[]} invoices
 * @param {string} payment   not negative
 * @param {string} currency
 * @returns {{ applied: Application[], unapplied: string }}  `applied` lists the invoices that received
 *          something, in the order they were served; `unapplied` is what is left of the payment
 */
export function applyPayment(invoices, payment, currency) {
  let left = toPositiveNumber(payment, currency, 'payment');
  const open = requireList(invoices, 'invoices').map((invoice) => {
    requireRecord(invoice, 'invoice');
    return { id: requireText(invoice.id, 'invoice id'), due: dayNumber(invoice.dueDate), balance: toNumber(invoice.balance, currency) };
  });
  open.sort((a, b) => a.due - b.due || compareText(a.id, b.id));
  const applied = [];
  for (const invoice of open) {
    if (left < SAME) break;
    if (invoice.balance < SAME) continue;
    const amount = Math.min(invoice.balance, left);
    const balance = invoice.balance - amount;
    left -= amount;
    applied.push({ id: invoice.id, amount: toText(amount, currency), balance: toText(balance, currency), settled: Math.abs(balance) < SAME });
  }
  return { applied, unapplied: toText(left, currency) };
}

/**
 * Splits a refund of a taxed payment into its net and its tax part.
 *
 * The tax part is refund x tax / (net + tax) of the original payment, rounded half-up to the currency;
 * the net part is the rest of the refund.
 *
 * Throws ValidationError BAD_AMOUNT when the original payment is not positive or the refund is larger
 * than it.
 *
 * @param {{ net: string, tax: string }} original  the payment that is refunded from
 * @param {string} refund     not negative, at most net + tax
 * @param {string} currency
 * @returns {{ net: string, tax: string }}
 */
export function splitRefund(original, refund, currency) {
  const digits = currencyDigits(currency);
  requireRecord(original, 'original payment');
  const net = toPositiveNumber(original.net, currency, 'net');
  const tax = toPositiveNumber(original.tax, currency, 'tax');
  const value = toPositiveNumber(refund, currency, 'refund');
  const gross = net + tax;
  if (gross < SAME || value - gross > SAME) {
    throw new ValidationError('BAD_AMOUNT', 'A refund cannot be larger than the payment it is taken from');
  }
  const taxPart = roundTo((value * tax) / gross, digits, 'half-up');
  return { net: toText(value - taxPart, currency), tax: toText(taxPart, currency) };
}
