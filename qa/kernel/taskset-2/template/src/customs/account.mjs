// The importer's account with the office: which open assessments a payment settles.
// The rules are in docs/after-assessment.md, "Payments on account".
import { isZero, minus, smaller } from './exact.mjs';
import { moneyValue, sumMoney, toMoney } from './money.mjs';

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Spreads a payment over the open items of an importer.
 * @param {Array<{number: string, dueDate: string, outstanding: string}>} items
 *   number       declaration number
 *   dueDate      payment due date of its assessment
 *   outstanding  what is still to pay, an amount of `currency`
 * @param {string} amount    the payment, an amount of `currency`
 * @param {string} currency  the home currency
 * @returns {{allocations: Array<{number: string, amount: string}>, unallocated: string}}
 *   the items that receive something, in the order they are served, and what is left of the payment
 */
export function allocatePayment(items, amount, currency) {
  let left = moneyValue(amount, currency);
  const queue = [...items].sort((a, b) => byText(a.dueDate, b.dueDate));
  const allocations = [];
  for (const item of queue) {
    if (isZero(left)) break;
    const settled = smaller(moneyValue(item.outstanding, currency), left);
    if (isZero(settled)) continue;
    allocations.push({ number: item.number, amount: toMoney(settled, currency) });
    left = minus(left, settled);
  }
  return { allocations, unallocated: toMoney(left, currency) };
}

/** What an importer owes in total: the sum of the open items. */
export function totalOutstanding(items, currency) {
  return sumMoney(items.map((item) => item.outstanding), currency);
}
