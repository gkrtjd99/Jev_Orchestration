// Prepaid vouchers and credit balances that customers pay with.
import { dayNumber } from './dates.mjs';
import { toPositiveNumber, toText } from './money.mjs';
import { compareText, requireList, requireRecord, requireText } from './validate.mjs';

// Amounts that differ by less than this are equal; only arithmetic noise is that small.
const SAME = 1e-9;

/**
 * @typedef {object} Voucher
 * @property {string} id
 * @property {string} balance   what is left on the voucher
 * @property {string} expires   the last day the voucher can be used
 *
 * @typedef {object} VoucherUse
 * @property {string} id
 * @property {string} amount     what was taken from the voucher
 * @property {string} remaining  what is left on it
 */

/**
 * Pays an amount with vouchers as far as they go.
 *
 * Vouchers that have expired before the given day are not touched; a voucher can still be used on the
 * day it expires. The voucher that expires first is used first (vouchers expiring on the same day in the
 * order of their ids), each up to its balance, until the amount is covered.
 *
 * @param {Voucher[]} vouchers
 * @param {string} amount    the amount to pay, not negative
 * @param {string} asOf      the day of the payment
 * @param {string} currency
 * @returns {{ used: VoucherUse[], due: string }}  `used` lists the vouchers something was taken from, in
 *          the order they were used; `due` is what the vouchers did not cover
 */
export function redeemVouchers(vouchers, amount, asOf, currency) {
  let due = toPositiveNumber(amount, currency, 'amount');
  const today = dayNumber(asOf);
  const usable = requireList(vouchers, 'vouchers')
    .map((voucher) => {
      requireRecord(voucher, 'voucher');
      return { id: requireText(voucher.id, 'voucher id'), balance: toPositiveNumber(voucher.balance, currency, 'balance'), expires: dayNumber(voucher.expires) };
    })
    .filter((voucher) => voucher.expires >= today && voucher.balance >= SAME)
    .sort((a, b) => a.expires - b.expires || compareText(a.id, b.id));
  const used = [];
  for (const voucher of usable) {
    if (due < SAME) break;
    const taken = Math.min(voucher.balance, due);
    due -= taken;
    used.push({ id: voucher.id, amount: toText(taken, currency), remaining: toText(voucher.balance - taken, currency) });
  }
  return { used, due: toText(due, currency) };
}
