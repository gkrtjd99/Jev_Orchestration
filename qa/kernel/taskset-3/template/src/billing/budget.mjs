// Customer budgets: a ceiling a customer sets for what may be spent in a period.
import { fixedDecimal, parsePercent } from './decimal.mjs';
import { toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireList, requireRecord } from './validate.mjs';

// Amounts that differ by less than this are equal; only arithmetic noise is that small.
const SAME = 1e-9;

/**
 * @typedef {object} BudgetStatus
 * @property {string} spent        the sum of the charges
 * @property {string} remaining    budget - spent; negative when the budget is exceeded
 * @property {string | null} usedPercent  spent as a percentage of the budget with one decimal, rounded
 *                                 down ('99.9' until the budget really is used up); null for a budget of zero
 * @property {'ok' | 'warning' | 'exceeded'} status
 */

/**
 * Where a customer stands against a budget.
 *
 * The status is `exceeded` when more than the budget is spent (spending exactly the budget does not
 * exceed it), `warning` when the spending has reached the warning level, which is the given percentage
 * of the budget (reaching it exactly is enough), and `ok` otherwise.
 *
 * @param {string[]} charges   amounts, none negative
 * @param {string} budget      not negative
 * @param {string} currency
 * @param {{ warnAtPercent?: string }} [options]  '80' when left out
 * @returns {BudgetStatus}
 */
export function budgetStatus(charges, budget, currency, options = {}) {
  const limit = toPositiveNumber(budget, currency, 'budget');
  const warnAt = parsePercent(requireRecord(options, 'options').warnAtPercent ?? '80', 'warning level');
  let spent = 0;
  for (const charge of requireList(charges, 'charges')) spent += toPositiveNumber(charge, currency, 'charge');
  let status = 'ok';
  if (spent - limit > SAME) status = 'exceeded';
  else if (spent - (limit * warnAt) / 100 > -SAME) status = 'warning';
  return {
    spent: toText(spent, currency),
    remaining: toText(limit - spent, currency),
    usedPercent: limit === 0 ? null : fixedDecimal(roundTo((spent / limit) * 100, 1, 'down'), 1),
    status,
  };
}
