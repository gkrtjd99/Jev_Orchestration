// Account statements: what happened on an account between two dates, with a running balance.
import { formatAmount } from './money.mjs';
import { lineMinor } from './journal.mjs';

/**
 * Builds the statement of an account (sub-accounts included) from entries of any currency and date.
 *
 *   { account, currency, from, to,
 *     opening: '0.00',                       // reported balance of everything dated before `from`
 *     lines: [{ entryId, date, memo, debit, credit, balance }],   // by date, then order of posting
 *     closing: '1200.00' }                   // the balance after the last line
 *
 * One line per entry that touches the account: `debit` and `credit` are the entry's totals on the account,
 * `balance` is the reported balance after the entry (positive on the account's normal side).
 * `from` and `to` are optional dates, both included; they are null in the result when left out.
 */
export function buildStatement(chart, entries, { account, currency, from, to }) {
  const members = new Set(chart.withDescendants(account));
  const sign = chart.normalSide(account) === 'debit' ? 1n : -1n;
  const relevant = entries
    .filter((entry) => entry.currency === currency && (to === undefined || entry.date <= to))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq));
  let balance = 0n;
  let opening = 0n;
  const lines = [];
  for (const entry of relevant) {
    let debit = 0n;
    let credit = 0n;
    let touched = false;
    for (const line of entry.lines) {
      if (!members.has(line.account)) continue;
      touched = true;
      if (line.side === 'debit') debit += lineMinor(line, currency); else credit += lineMinor(line, currency);
    }
    if (!touched) continue;
    balance += sign * (debit - credit);
    if (from !== undefined && entry.date < from) { opening = balance; continue; }
    lines.push({
      entryId: entry.id,
      date: entry.date,
      memo: entry.memo,
      debit: formatAmount(debit, currency),
      credit: formatAmount(credit, currency),
      balance: formatAmount(balance, currency),
    });
  }
  return {
    account,
    currency,
    from: from ?? null,
    to: to ?? null,
    opening: formatAmount(opening, currency),
    lines,
    closing: formatAmount(balance, currency),
  };
}
