// Account statements: what happened on a customer account in a period.
import { ValidationError } from '../util/errors.mjs';
import { dayNumber } from './dates.mjs';
import { toNumber, toText } from './money.mjs';
import { compareText, requireList, requireRecord, requireText } from './validate.mjs';

/**
 * @typedef {object} Transaction
 * @property {string} id
 * @property {string} date     booking date
 * @property {string} amount   positive for a charge, negative for a payment or a credit
 *
 * @typedef {object} StatementLine
 * @property {string} id
 * @property {string} date
 * @property {string} amount
 * @property {string} balance   the balance of the account after this transaction
 *
 * @typedef {object} Statement
 * @property {string} opening   the sum of everything booked before the period
 * @property {StatementLine[]} lines  the transactions of the period by date, on one day by id
 * @property {string} charges   the sum of the positive amounts of the period
 * @property {string} payments  the sum of the negative amounts of the period, as a positive figure
 * @property {string} closing   opening + charges - payments
 */

/**
 * Builds the statement of an account for a period. Both ends of the period belong to it. Transactions
 * after the period are ignored.
 *
 * Throws ValidationError BAD_DATE when the period ends before it starts.
 *
 * @param {Transaction[]} transactions  in any order
 * @param {{ from: string, to: string }} period
 * @param {string} currency
 * @returns {Statement}
 */
export function buildStatement(transactions, period, currency) {
  requireRecord(period, 'period');
  const from = dayNumber(period.from);
  const to = dayNumber(period.to);
  if (to < from) throw new ValidationError('BAD_DATE', 'The period ends before it starts');

  let opening = 0;
  const inPeriod = [];
  for (const transaction of requireList(transactions, 'transactions')) {
    requireRecord(transaction, 'transaction');
    const entry = {
      id: requireText(transaction.id, 'transaction id'),
      date: transaction.date,
      day: dayNumber(transaction.date),
      value: toNumber(transaction.amount, currency),
    };
    if (entry.day < from) opening += entry.value;
    else if (entry.day <= to) inPeriod.push(entry);
  }
  inPeriod.sort((a, b) => a.day - b.day || compareText(a.id, b.id));

  let balance = opening;
  let charges = 0;
  let payments = 0;
  const lines = inPeriod.map((entry) => {
    balance += entry.value;
    if (entry.value > 0) charges += entry.value;
    else payments -= entry.value;
    return { id: entry.id, date: entry.date, amount: toText(entry.value, currency), balance: toText(balance, currency) };
  });
  return {
    opening: toText(opening, currency),
    lines,
    charges: toText(charges, currency),
    payments: toText(payments, currency),
    closing: toText(balance, currency),
  };
}
