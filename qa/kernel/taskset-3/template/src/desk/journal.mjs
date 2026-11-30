// The journal: what was done at the desk, by whom and when. Entries are written once and never changed.
//
// An entry:
//
//   seq      1, 2, 3, ... without gaps
//   group    the seq of the first entry the same command wrote; entries with the same group stand and
//            fall together
//   at       the instant, ISO in UTC
//   day      the desk's day, see days.mjs
//   command  the name of the command
//   operator the id of the operator
//   ref      the parcel, or null for an entry about the desk itself
//   changes  { field: { from, to } } for every field of the parcel record that is different afterwards,
//            apart from the bookkeeping fields version, updatedAt and updatedBy
//   version  the version of the parcel afterwards, or null
//   cash     minor units that went into (positive) or came out of (negative) the drawer on account of
//            this entry; 0 when no cash moved
//   voucher  the voucher number of the command, or null; every command that moves money has exactly one
//            voucher, however many entries it writes
//   detail   what the command was told that cannot be read off `changes`, under the names of its
//            arguments and in the form they were read; null when there is nothing of the kind
//   note     the operator's note, or null
import { deskDay, timestamp } from './days.mjs';

const BOOKKEEPING = ['version', 'updatedAt', 'updatedBy'];
const VOUCHER_DIGITS = 6;

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b);

function changesBetween(before, after) {
  const changes = {};
  if (!after) return changes;
  for (const field of Object.keys(after)) {
    if (BOOKKEEPING.includes(field) || field === 'ref') continue;
    const from = before ? before[field] : null;
    if (!before || differs(from, after[field])) changes[field] = { from: structuredClone(from), to: structuredClone(after[field]) };
  }
  return changes;
}

/**
 * The next voucher number. Vouchers are numbered without gaps: the accountants ask about every missing
 * number, so one is taken only when the command is certain to go through.
 *
 * @param {object} desk
 * @returns {string} "V-000001", "V-000002", ...
 */
export function issueVoucher(desk) {
  desk.lastVoucher += 1;
  return `V-${String(desk.lastVoucher).padStart(VOUCHER_DIGITS, '0')}`;
}

/**
 * Writes the entries of one command.
 *
 * @param {object} desk
 * @param {object} common
 * @param {string} common.command
 * @param {{ id: string }} common.operator
 * @param {string | null} [common.voucher]
 * @param {object | null} [common.detail]
 * @param {string | null} [common.note]
 * @param {{ before?: object | null, after?: object | null, cash?: number }[]} lines one per entry, in the
 *   order the entries are to have: the record of the parcel before and after (neither for an entry about
 *   the desk itself, no `before` for a parcel that is new) and the cash that moved on its account
 * @returns {number[]} the sequence numbers of the entries
 */
export function write(desk, { command, operator, voucher = null, detail = null, note = null }, lines) {
  const at = timestamp(desk);
  const day = deskDay(desk);
  const group = desk.journal.length + 1;
  return lines.map((line) => {
    const seq = desk.journal.length + 1;
    const after = line.after ?? null;
    desk.journal.push(deepFreeze({
      seq,
      group,
      at,
      day,
      command,
      operator: operator.id,
      ref: after ? after.ref : null,
      changes: changesBetween(line.before ?? null, after),
      version: after ? after.version : null,
      cash: line.cash ?? 0,
      voucher,
      detail: detail === null ? null : structuredClone(detail),
      note,
    }));
    return seq;
  });
}

/**
 * Entries of the journal as copies, oldest first.
 *
 * @param {object} desk
 * @param {{ from?: number, ref?: string }} [filter] from: only entries with at least this seq;
 *   ref: only entries about this parcel (label form)
 */
export function readJournal(desk, filter = {}) {
  const from = filter.from ?? 1;
  return desk.journal
    .filter((entry) => entry.seq >= from && (filter.ref === undefined || entry.ref === filter.ref))
    .map((entry) => structuredClone(entry));
}
