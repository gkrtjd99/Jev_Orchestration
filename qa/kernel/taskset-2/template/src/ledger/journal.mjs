// Journal entries: checking a draft and turning it into the form that is stored.
//
// A draft, as callers hand it to Ledger.post():
//   {
//     date: '2026-03-02', currency: 'USD', memo: 'March rent',
//     lines: [
//       { account: '6100', side: 'debit', amount: '1200.00' },
//       { account: '1000', side: 'credit', amount: '1200.00' },
//     ],
//   }
// An entry has at least two lines, every amount is more than zero, and the debits equal the credits.
import { ValidationError } from '../util/errors.mjs';
import { assertDate } from './dates.mjs';
import { formatAmount, minorDigits, parseAmount } from './money.mjs';

export const SIDES = Object.freeze(['debit', 'credit']);

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The amount of a stored line in minor units. */
export const lineMinor = (line, currency) => parseAmount(line.amount, currency);

function normaliseLine(line, index, currency, chart) {
  if (!isObject(line) || !SIDES.includes(line.side)) {
    throw new ValidationError('INVALID_LINE', `Line ${index + 1} needs a side, debit or credit`);
  }
  const account = chart.get(line.account);
  if (!chart.isPostable(account.code)) {
    throw new ValidationError('NOT_POSTABLE', `Account ${account.code} has sub-accounts and cannot be posted to`);
  }
  const minor = parseAmount(line.amount, currency);
  if (minor === 0n) throw new ValidationError('INVALID_AMOUNT', `Line ${index + 1}: the amount must be more than zero`);
  return { account: account.code, side: line.side, amount: formatAmount(minor, currency) };
}

/**
 * Checks a draft against the chart of accounts and returns { date, currency, memo, lines } with the
 * amounts in canonical text ('1200' USD becomes '1200.00').
 *
 * ValidationError: INVALID_ENTRY (not an object, memo not text), INVALID_DATE, UNKNOWN_CURRENCY,
 * INVALID_LINES (fewer than two lines), INVALID_LINE, NOT_POSTABLE, INVALID_AMOUNT, UNBALANCED.
 * NotFoundError: UNKNOWN_ACCOUNT.
 */
export function normaliseDraft(draft, chart) {
  if (!isObject(draft)) throw new ValidationError('INVALID_ENTRY', 'An entry must be an object');
  const date = assertDate(draft.date);
  minorDigits(draft.currency);
  const memo = draft.memo ?? '';
  if (typeof memo !== 'string') throw new ValidationError('INVALID_ENTRY', 'The memo must be text');
  if (!Array.isArray(draft.lines) || draft.lines.length < 2) {
    throw new ValidationError('INVALID_LINES', 'An entry needs at least two lines');
  }
  const lines = draft.lines.map((line, index) => normaliseLine(line, index, draft.currency, chart));
  let difference = 0n;
  for (const line of lines) {
    const minor = lineMinor(line, draft.currency);
    difference += line.side === 'debit' ? minor : -minor;
  }
  if (difference !== 0n) {
    throw new ValidationError('UNBALANCED', `Debits and credits differ by ${formatAmount(difference < 0n ? -difference : difference, draft.currency)}`);
  }
  return { date, currency: draft.currency, memo, lines };
}
