// Reminders for overdue invoices and what they cost.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { daysBetween } from './dates.mjs';
import { parsePercent } from './decimal.mjs';
import { toNumber, toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireFilledList, requireRecord, requireWhole } from './validate.mjs';

/**
 * @typedef {object} DunningStep
 * @property {number} afterDays      the step is reached when the invoice is this many days overdue
 * @property {string} feePercent     reminder fee as a percentage of the open balance
 * @property {string} [minimumFee]   the least the reminder costs
 *
 * @typedef {object} DunningPolicy
 * @property {DunningStep[]} steps        ascending by afterDays
 * @property {string} [minimumBalance]    invoices with less than this open are not dunned at all
 */

/**
 * Which reminder an overdue invoice is at, and the fee for it.
 *
 * The level is the number of steps whose `afterDays` the invoice has reached (0: no reminder yet). An
 * invoice whose balance is below the policy's minimum balance stays at level 0; a balance of exactly the
 * minimum is dunned. The fee is that of the highest step reached: its percentage of the balance, rounded
 * half-up to the currency, but at least the step's minimum fee. Level 0 has no fee.
 *
 * Throws ValidationError BAD_PLAN when the steps do not ascend.
 *
 * @param {{ dueDate: string, balance: string }} invoice
 * @param {string} asOf        the date of the dunning run
 * @param {DunningPolicy} policy
 * @param {string} currency
 * @returns {{ level: number, daysOverdue: number, fee: string }}  daysOverdue is 0 for an invoice not yet due
 */
export function dunningStep(invoice, asOf, policy, currency) {
  const digits = currencyDigits(currency);
  requireRecord(invoice, 'invoice');
  requireRecord(policy, 'policy');
  const balance = toNumber(invoice.balance, currency);
  const steps = requireFilledList(policy.steps, 'steps').map((step) => {
    requireRecord(step, 'step');
    return {
      afterDays: requireWhole(step.afterDays, 'days'),
      percent: parsePercent(step.feePercent, 'fee'),
      minimumFee: step.minimumFee === undefined ? 0 : toPositiveNumber(step.minimumFee, currency, 'minimum fee'),
    };
  });
  if (steps.some((step, index) => index > 0 && step.afterDays <= steps[index - 1].afterDays)) {
    throw new ValidationError('BAD_PLAN', 'Dunning steps must ascend');
  }
  const minimumBalance = policy.minimumBalance === undefined ? 0 : toPositiveNumber(policy.minimumBalance, currency, 'minimum balance');
  const daysOverdue = Math.max(0, daysBetween(invoice.dueDate, asOf));
  const level = balance <= 0 || balance < minimumBalance ? 0 : steps.filter((step) => step.afterDays <= daysOverdue).length;
  if (level === 0) return { level, daysOverdue, fee: toText(0, currency) };
  const step = steps[level - 1];
  const fee = Math.max(roundTo((balance * step.percent) / 100, digits, 'half-up'), step.minimumFee);
  return { level, daysOverdue, fee: toText(fee, currency) };
}
