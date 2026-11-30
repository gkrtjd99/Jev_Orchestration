// Discounts on a whole invoice.
import { ValidationError } from '../util/errors.mjs';
import { allocate, requireAmounts } from './allocate.mjs';
import { currencyDigits } from './currencies.mjs';
import { parsePercent } from './decimal.mjs';
import { toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireList, requireRecord } from './validate.mjs';

/**
 * @typedef {object} PercentDiscount
 * @property {'percent'} kind
 * @property {string} percent   0 to 100
 * @property {string} [cap]     the most this discount may take off, an amount of the currency
 *
 * @typedef {object} FixedDiscount
 * @property {'fixed'} kind
 * @property {string} amount    an amount of the currency, not negative
 *
 * @typedef {object} DiscountResult
 * @property {{ kind: string, amount: string }[]} applied  what each discount took off, in the given order
 * @property {string} discount  everything taken off
 * @property {string} total     what is left of the subtotal
 */

/**
 * Applies discounts one after the other, each to what the discounts before it left over.
 *
 * - A percent discount takes its percentage of the remaining amount, rounded down to the minor unit
 *   (the customer never gets a fraction of a unit more), and never more than its cap.
 * - A fixed discount takes its amount, or the whole remaining amount when that is less: the total never
 *   goes below zero.
 *
 * Throws ValidationError BAD_AMOUNT for a negative subtotal and BAD_DISCOUNT for an unknown kind.
 *
 * @param {string} subtotal
 * @param {(PercentDiscount | FixedDiscount)[]} discounts
 * @param {string} currency
 * @returns {DiscountResult}
 */
export function applyDiscounts(subtotal, discounts, currency) {
  const digits = currencyDigits(currency);
  const start = toPositiveNumber(subtotal, currency, 'subtotal');
  let remaining = start;
  const applied = [];
  for (const discount of requireList(discounts, 'discounts')) {
    requireRecord(discount, 'discount');
    let amount;
    if (discount.kind === 'percent') {
      amount = roundTo((remaining * parsePercent(discount.percent, 'discount')) / 100, digits, 'down');
      if (discount.cap !== undefined) amount = Math.min(amount, toPositiveNumber(discount.cap, currency, 'cap'));
    } else if (discount.kind === 'fixed') {
      amount = Math.min(toPositiveNumber(discount.amount, currency, 'discount'), remaining);
    } else {
      throw new ValidationError('BAD_DISCOUNT', `Unknown kind of discount: ${String(discount.kind)}`);
    }
    remaining -= amount;
    applied.push({ kind: discount.kind, amount: toText(amount, currency) });
  }
  return { applied, discount: toText(start - remaining, currency), total: toText(remaining, currency) };
}

/**
 * Spreads an invoice discount over the lines it applies to, in proportion to the line amounts, so that
 * each line can be posted net. The parts add up to the discount exactly (see allocate).
 *
 * @param {string} discount   the amount to spread, not negative
 * @param {string[]} amounts  the line amounts, none negative and not all zero
 * @param {string} currency
 * @returns {{ share: string, net: string }[]} per line its part of the discount and what is left of it
 */
export function spreadDiscount(discount, amounts, currency) {
  toPositiveNumber(discount, currency, 'discount');
  const values = requireAmounts(amounts).map((amount) => toPositiveNumber(amount, currency, 'line amount'));
  const shares = allocate(discount, amounts, currency);
  return shares.map((share, index) => ({ share, net: toText(values[index] - Number(share), currency) }));
}
