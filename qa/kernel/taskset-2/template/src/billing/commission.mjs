// What agents and partners earn on the business they bring in.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { parsePercent } from './decimal.mjs';
import { toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireFilledList, requireList, requireRecord, requireText } from './validate.mjs';

/**
 * @typedef {object} Bracket
 * @property {string} from     sales from this amount on fall into the bracket; the first bracket starts at zero
 * @property {string} percent  commission on the sales inside the bracket
 */

/**
 * Commission on sales by brackets. Each bracket pays its percentage on the part of the sales between its
 * own `from` and the `from` of the next bracket. The commission of every bracket is rounded half-up to
 * the currency on its own (the statement lists the brackets one by one), and the commission is the sum of
 * those rounded parts.
 *
 * Throws ValidationError BAD_PLAN when the brackets do not start at zero or do not ascend.
 *
 * @param {string} sales      not negative
 * @param {Bracket[]} brackets
 * @param {string} currency
 * @returns {{ parts: { from: string, amount: string }[], commission: string }}  one part per bracket,
 *          also for brackets the sales do not reach
 */
export function commission(sales, brackets, currency) {
  const digits = currencyDigits(currency);
  const sold = toPositiveNumber(sales, currency, 'sales');
  const parsed = requireFilledList(brackets, 'brackets').map((bracket) => {
    requireRecord(bracket, 'bracket');
    return { from: toPositiveNumber(bracket.from, currency, 'bracket start'), percent: parsePercent(bracket.percent, 'commission') };
  });
  if (parsed[0].from !== 0 || parsed.some((bracket, index) => index > 0 && bracket.from <= parsed[index - 1].from)) {
    throw new ValidationError('BAD_PLAN', 'Brackets must start at zero and ascend');
  }
  let total = 0;
  const parts = parsed.map((bracket, index) => {
    const end = index + 1 < parsed.length ? parsed[index + 1].from : Infinity;
    const inside = Math.max(0, Math.min(sold, end) - bracket.from);
    const amount = roundTo((inside * bracket.percent) / 100, digits, 'half-up');
    total += amount;
    return { from: toText(bracket.from, currency), amount: toText(amount, currency) };
  });
  return { parts, commission: toText(total, currency) };
}

/**
 * Shares an amount of revenue with partners. Every partner gets its percentage of the amount rounded down
 * to the minor unit; the depot retains whatever is not handed out, including the fractions lost to the
 * rounding.
 *
 * Throws ValidationError BAD_WEIGHTS when the percentages add up to more than 100.
 *
 * @param {string} amount   not negative
 * @param {{ id: string, percent: string }[]} partners
 * @param {string} currency
 * @returns {{ shares: { id: string, amount: string }[], retained: string }}
 */
export function revenueShare(amount, partners, currency) {
  const digits = currencyDigits(currency);
  const value = toPositiveNumber(amount, currency, 'amount');
  const parsed = requireList(partners, 'partners').map((partner) => {
    requireRecord(partner, 'partner');
    return { id: requireText(partner.id, 'partner id'), percent: parsePercent(partner.percent, 'share') };
  });
  const claimed = Number(parsed.reduce((sum, partner) => sum + partner.percent, 0).toPrecision(15));
  if (claimed > 100) throw new ValidationError('BAD_WEIGHTS', 'Partners cannot share more than the whole amount');
  let retained = value;
  const shares = parsed.map((partner) => {
    const share = roundTo((value * partner.percent) / 100, digits, 'down');
    retained -= share;
    return { id: partner.id, amount: toText(share, currency) };
  });
  return { shares, retained: toText(retained, currency) };
}
