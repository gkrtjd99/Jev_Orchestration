// The receivables ledger: postings, balances per account and running balances.
import { ValidationError } from '../util/errors.mjs';
import { toNumber, toPositiveNumber, toText } from './money.mjs';
import { compareText, requireList, requireRecord, requireText } from './validate.mjs';

// Totals that differ by less than this are equal; only arithmetic noise is that small.
const SAME = 1e-9;

/**
 * @typedef {object} Posting
 * @property {string} account
 * @property {string} [debit]    an amount, not negative
 * @property {string} [credit]   an amount, not negative; a posting has either a debit or a credit
 *
 * @typedef {object} AccountBalance
 * @property {string} account
 * @property {string} debit     sum of the debits of the account
 * @property {string} credit    sum of the credits of the account
 * @property {string} balance   debit - credit
 */

/**
 * Adds up postings per account.
 *
 * Throws ValidationError BAD_ENTRY for a posting that has both a debit and a credit, or neither.
 *
 * @param {Posting[]} postings
 * @param {string} currency
 * @returns {{ accounts: AccountBalance[], debit: string, credit: string, balanced: boolean }}
 *          the accounts ordered by name, the totals of all debits and of all credits, and whether these
 *          two totals are equal
 */
export function trialBalance(postings, currency) {
  const accounts = new Map();
  let debits = 0;
  let credits = 0;
  for (const posting of requireList(postings, 'postings')) {
    requireRecord(posting, 'posting');
    const name = requireText(posting.account, 'account');
    if ((posting.debit === undefined) === (posting.credit === undefined)) {
      throw new ValidationError('BAD_ENTRY', 'A posting has either a debit or a credit');
    }
    const account = accounts.get(name) ?? { debit: 0, credit: 0 };
    accounts.set(name, account);
    if (posting.debit !== undefined) {
      const amount = toPositiveNumber(posting.debit, currency, 'debit');
      account.debit += amount;
      debits += amount;
    } else {
      const amount = toPositiveNumber(posting.credit, currency, 'credit');
      account.credit += amount;
      credits += amount;
    }
  }
  return {
    accounts: [...accounts.keys()].sort(compareText).map((name) => {
      const { debit, credit } = accounts.get(name);
      return { account: name, debit: toText(debit, currency), credit: toText(credit, currency), balance: toText(debit - credit, currency) };
    }),
    debit: toText(debits, currency),
    credit: toText(credits, currency),
    balanced: Math.abs(debits - credits) < SAME,
  };
}

/**
 * The balance of an account after each of its movements.
 * @param {string} opening   the balance before the first movement
 * @param {{ id: string, amount: string }[]} movements  in booking order; charges positive, payments negative
 * @param {string} currency
 * @returns {{ rows: { id: string, balance: string }[], closing: string }}  `closing` is the balance after
 *          the last movement (the opening balance when there is none)
 */
export function runningBalance(opening, movements, currency) {
  let balance = toNumber(opening, currency);
  const rows = requireList(movements, 'movements').map((movement) => {
    requireRecord(movement, 'movement');
    const id = requireText(movement.id, 'movement id');
    balance += toNumber(movement.amount, currency);
    return { id, balance: toText(balance, currency) };
  });
  return { rows, closing: toText(balance, currency) };
}
