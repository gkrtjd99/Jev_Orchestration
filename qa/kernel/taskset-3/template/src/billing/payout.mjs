// Paying out to partners through a bank that caps the amount of a single transfer.
import { ValidationError } from '../util/errors.mjs';
import { toPositiveNumber, toText } from './money.mjs';

// Amounts that differ by less than this are equal; only arithmetic noise is that small.
const SAME = 1e-9;

/**
 * Splits a payout into transfers that each stay within the bank's limit: as many transfers of exactly
 * the limit as fit into the amount, followed by one transfer with the rest when there is a rest. A payout
 * of zero needs no transfer.
 *
 * Throws ValidationError BAD_AMOUNT for a limit that is not positive.
 *
 * @param {string} amount   not negative
 * @param {string} limit    the most one transfer may carry, more than zero
 * @param {string} currency
 * @returns {string[]} the amounts of the transfers in the order they are sent
 */
export function splitPayout(amount, limit, currency) {
  const value = toPositiveNumber(amount, currency, 'amount');
  const most = toPositiveNumber(limit, currency, 'limit');
  if (most === 0) throw new ValidationError('BAD_AMOUNT', 'The transfer limit must be more than zero');
  const full = Math.floor(Number((value / most).toPrecision(15)));
  const transfers = Array.from({ length: full }, () => toText(most, currency));
  const rest = value - full * most;
  if (rest > SAME) transfers.push(toText(rest, currency));
  return transfers;
}
