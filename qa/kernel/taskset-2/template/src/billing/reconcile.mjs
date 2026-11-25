// Bank reconciliation: comparing what was expected with what arrived.
import { toNumber, toPositiveNumber, toText } from './money.mjs';
import { compareText, requireList, requireRecord, requireText } from './validate.mjs';

// Amounts that differ by less than this are equal; only arithmetic noise is that small.
const SAME = 1e-9;

/**
 * @typedef {object} Reconciled
 * @property {string} id
 * @property {string} expected     zero when nothing was expected under this id
 * @property {string} received     the sum of everything received under this id, zero when nothing was
 * @property {string} difference   received - expected
 * @property {'matched' | 'tolerated' | 'short' | 'over' | 'unexpected'} status
 */

/**
 * Compares expected payments with received ones, id by id.
 *
 * - `unexpected`: money arrived under an id nothing was expected for
 * - `matched`: the difference is zero
 * - `tolerated`: the difference is not zero but its magnitude is at most the tolerance (a difference of
 *   exactly the tolerance is tolerated)
 * - `short` / `over`: less or more arrived than expected, by more than the tolerance
 *
 * Several receipts may carry the same id; they are added up. An expected id appears once.
 *
 * @param {{ id: string, amount: string }[]} expected
 * @param {{ id: string, amount: string }[]} received
 * @param {string} tolerance   an amount, not negative
 * @param {string} currency
 * @returns {Reconciled[]} one entry per id, ordered by id
 */
export function reconcile(expected, received, tolerance, currency) {
  const allowed = toPositiveNumber(tolerance, currency, 'tolerance');
  const rows = new Map();
  for (const item of requireList(expected, 'expected payments')) {
    requireRecord(item, 'expected payment');
    rows.set(requireText(item.id, 'id'), { expected: toNumber(item.amount, currency), received: 0, known: true });
  }
  for (const item of requireList(received, 'received payments')) {
    requireRecord(item, 'received payment');
    const id = requireText(item.id, 'id');
    const row = rows.get(id) ?? { expected: 0, received: 0, known: false };
    rows.set(id, row);
    row.received += toNumber(item.amount, currency);
  }
  return [...rows.keys()].sort(compareText).map((id) => {
    const row = rows.get(id);
    const difference = row.received - row.expected;
    let status;
    if (!row.known) status = 'unexpected';
    else if (Math.abs(difference) < SAME) status = 'matched';
    else if (Math.abs(difference) <= allowed + SAME) status = 'tolerated';
    else status = difference < 0 ? 'short' : 'over';
    return {
      id,
      expected: toText(row.expected, currency),
      received: toText(row.received, currency),
      difference: toText(difference, currency),
      status,
    };
  });
}
