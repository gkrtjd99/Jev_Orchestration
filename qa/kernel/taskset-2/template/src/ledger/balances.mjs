// Balances derived from journal entries. Pure functions: entries in, numbers out.
import { formatAmount } from './money.mjs';
import { lineMinor } from './journal.mjs';

/**
 * Debit and credit totals per account for the entries of one currency:
 * Map(account code -> { debit, credit }) in minor units. Accounts without lines are not in the map.
 */
export function totalsByAccount(entries, currency) {
  const totals = new Map();
  for (const entry of entries) {
    if (entry.currency !== currency) continue;
    for (const line of entry.lines) {
      if (!totals.has(line.account)) totals.set(line.account, { debit: 0n, credit: 0n });
      totals.get(line.account)[line.side] += lineMinor(line, currency);
    }
  }
  return totals;
}

/** Debits minus credits of an account and everything below it, in minor units. */
export function netDebit(chart, code, totals) {
  let net = 0n;
  for (const member of chart.withDescendants(code)) {
    const total = totals.get(member);
    if (total) net += total.debit - total.credit;
  }
  return net;
}

/**
 * The balance of an account the way it is reported: sub-accounts included, positive when it is on the
 * account's normal side (a debit balance for assets and expenses, a credit balance for the others).
 */
export function reportedBalance(chart, code, totals) {
  const net = netDebit(chart, code, totals);
  return chart.normalSide(code) === 'debit' ? net : -net;
}

/**
 * What was posted to each postable account, for a period report: a row for every account with at least
 * one line among the entries, in the order of the chart, with its debit and credit totals as amount text.
 */
export function movements(chart, totals, currency) {
  return chart.list()
    .filter((account) => totals.has(account.code))
    .map((account) => ({
      account: account.code,
      debit: formatAmount(totals.get(account.code).debit, currency),
      credit: formatAmount(totals.get(account.code).credit, currency),
    }));
}

/**
 * Trial balance of one currency: a row for every postable account whose debits and credits differ, with
 * the difference in the debit or the credit column, in the order of the chart, and the column totals.
 */
export function trialBalance(chart, totals, currency) {
  const rows = [];
  let debit = 0n;
  let credit = 0n;
  for (const account of chart.list()) {
    if (!chart.isPostable(account.code)) continue;
    const net = netDebit(chart, account.code, totals);
    if (net === 0n) continue;
    if (net > 0n) debit += net; else credit -= net;
    rows.push({
      account: account.code,
      debit: formatAmount(net > 0n ? net : 0n, currency),
      credit: formatAmount(net < 0n ? -net : 0n, currency),
    });
  }
  return { currency, rows, debit: formatAmount(debit, currency), credit: formatAmount(credit, currency) };
}
