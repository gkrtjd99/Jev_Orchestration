// Revenue recognition: spreading a prepaid amount over the periods it is earned in.
import { currencyDigits } from './currencies.mjs';
import { toNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireCount } from './validate.mjs';

/**
 * Spreads an amount evenly over `periods` periods without drift.
 *
 * What has been recognised by the end of period k is amount x k / periods, rounded half-even to the
 * currency. The amount of a period is that cumulative figure minus the cumulative figure of the period
 * before it, so the periods always add up to the amount and no period is off by more than one unit.
 *
 * @param {string} amount    may be negative (a reversal)
 * @param {number} periods   a whole number of at least 1
 * @param {string} currency
 * @returns {string[]} one amount per period
 */
export function recognitionSchedule(amount, periods, currency) {
  const digits = currencyDigits(currency);
  const value = toNumber(amount, currency);
  requireCount(periods, 'periods');
  const schedule = [];
  let recognised = 0;
  for (let period = 1; period <= periods; period += 1) {
    const cumulative = roundTo((value * period) / periods, digits, 'half-even');
    schedule.push(toText(cumulative - recognised, currency));
    recognised = cumulative;
  }
  return schedule;
}
