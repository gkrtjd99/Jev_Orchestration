// Netting what the depot's partners owe each other, so that as little money as possible has to move.
import { ValidationError } from '../util/errors.mjs';
import { toPositiveNumber, toText } from './money.mjs';
import { compareText, requireList, requireRecord, requireText } from './validate.mjs';

// Amounts that differ by less than this are equal; only arithmetic noise is that small.
const SAME = 1e-9;

/**
 * @typedef {object} Obligation
 * @property {string} from     the party that owes
 * @property {string} to       the party that is owed
 * @property {string} amount   not negative
 *
 * @typedef {object} Position
 * @property {string} party
 * @property {string} net      everything the party is owed minus everything it owes
 *
 * @typedef {object} Transfer
 * @property {string} from
 * @property {string} to
 * @property {string} amount
 */

// The entry with the largest amount; among equal amounts the party whose name comes first.
function largestOf(entries) {
  let best = null;
  for (const entry of entries) {
    if (best === null || entry.amount - best.amount > SAME) best = entry;
  }
  return best;
}

/**
 * Nets a list of obligations.
 *
 * `positions` has the net position of every party that appears, ordered by party name. `transfers` is
 * the settlement: as long as anything is open, the party that owes the most pays the party that is owed
 * the most (among equals the party whose name comes first), as much as the smaller of the two open
 * amounts. Parties whose position is zero take no part.
 *
 * Throws ValidationError BAD_ENTRY for an obligation of a party to itself.
 *
 * @param {Obligation[]} obligations
 * @param {string} currency
 * @returns {{ positions: Position[], transfers: Transfer[] }}
 */
export function netObligations(obligations, currency) {
  const net = new Map();
  for (const obligation of requireList(obligations, 'obligations')) {
    requireRecord(obligation, 'obligation');
    const from = requireText(obligation.from, 'debtor');
    const to = requireText(obligation.to, 'creditor');
    if (from === to) throw new ValidationError('BAD_ENTRY', 'A party cannot owe itself');
    const amount = toPositiveNumber(obligation.amount, currency, 'amount');
    net.set(from, (net.get(from) ?? 0) - amount);
    net.set(to, (net.get(to) ?? 0) + amount);
  }
  const parties = [...net.keys()].sort(compareText);
  const positions = parties.map((party) => ({ party, net: toText(net.get(party), currency) }));

  const debtors = parties.filter((party) => net.get(party) < -SAME).map((party) => ({ party, amount: -net.get(party) }));
  const creditors = parties.filter((party) => net.get(party) > SAME).map((party) => ({ party, amount: net.get(party) }));
  const transfers = [];
  for (;;) {
    const debtor = largestOf(debtors.filter((entry) => entry.amount > SAME));
    const creditor = largestOf(creditors.filter((entry) => entry.amount > SAME));
    if (debtor === null || creditor === null) break;
    const amount = Math.min(debtor.amount, creditor.amount);
    debtor.amount -= amount;
    creditor.amount -= amount;
    transfers.push({ from: debtor.party, to: creditor.party, amount: toText(amount, currency) });
  }
  return { positions, transfers };
}
