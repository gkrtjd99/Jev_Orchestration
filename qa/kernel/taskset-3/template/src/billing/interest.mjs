// Interest on customer deposits and on financed balances.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { parsePositive } from './decimal.mjs';
import { toNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireRecord, requireWhole } from './validate.mjs';

const BASES = [360, 365];

/**
 * Accrues interest day by day.
 *
 * Interest is posted to the account every day: the interest of a day is the balance at the start of that
 * day x annual rate / 100 / basis, rounded half-even to the currency, and it is added to the balance
 * before the next day is calculated. (So the result is not the closed compound-interest formula; it is
 * what the daily postings add up to.) A negative balance accrues negative interest the same way.
 *
 * Throws ValidationError BAD_OPTION for a day-count basis other than 365 or 360.
 *
 * @param {string} balance
 * @param {string} annualRate   percent per year as decimal text, not negative
 * @param {number} days         whole days, not negative
 * @param {string} currency
 * @param {{ basis?: 360 | 365 }} [options]  days per year, 365 when left out
 * @returns {{ interest: string, balance: string }}  the interest of all the days and the balance after them
 */
export function accrueInterest(balance, annualRate, days, currency, options = {}) {
  const digits = currencyDigits(currency);
  const opening = toNumber(balance, currency);
  const rate = parsePositive(annualRate, 'annual rate');
  requireWhole(days, 'days');
  const basis = requireRecord(options, 'options').basis ?? 365;
  if (!BASES.includes(basis)) throw new ValidationError('BAD_OPTION', `Unknown day-count basis: ${String(basis)}`);
  let current = opening;
  for (let day = 0; day < days; day += 1) {
    current += roundTo((current * rate) / 100 / basis, digits, 'half-even');
    current = roundTo(current, digits, 'half-even');
  }
  return { interest: toText(current - opening, currency), balance: toText(current, currency) };
}
