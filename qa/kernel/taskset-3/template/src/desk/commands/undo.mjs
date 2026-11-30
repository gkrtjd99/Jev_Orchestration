// undo: take back a command that should not have been given.
//
//   execute(desk, 'undo', { operator, seq, note?, requestId?, dryRun? })
//
//   seq  the sequence number of a journal entry of the command; any of its entries will do
//
// The whole command is taken back: every parcel it changed gets back what it had before, and cash that
// moved moves back. The journal keeps both the command and its undoing. Declines with
//
//   NOT_UNDOABLE     the command put a parcel into the world or out of the desk's hands (receive,
//                    handover, dispose, forward), or is itself an undo
//   ALREADY_UNDONE   the command was taken back before
//   CHANGED_SINCE    for each parcel that somebody has changed since
//   DRAWER_SHORT, DRAWER_FULL   the cash cannot move back
//
// When the command that is taken back had a voucher, the undoing has one of its own.
import { NotFoundError, ValidationError } from '../../util/errors.mjs';
import { readArgs, readOperator, readOptions } from '../args.mjs';
import { amend, findParcel, store, view } from '../desk.mjs';
import { drawerProblem, moveCash } from '../drawer.mjs';
import { issueVoucher, write } from '../journal.mjs';
import { permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { recall, remember } from '../requests.mjs';
import { readNote } from '../text.mjs';

const NAME = 'undo';
const OWN = Object.freeze(['seq']);
const FINAL = Object.freeze(['receive', 'handover', 'dispose', 'forward', NAME]);

function readSeq(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new ValidationError('INVALID_SEQ', 'seq is the sequence number of a journal entry');
  return value;
}

const wasUndone = (desk, group) => desk.journal.some((entry) => entry.command === NAME && entry.detail.undoes === group);

/** The record a parcel gets when the changes of a journal entry are taken back. */
function restored(desk, operator, parcel, entry) {
  const patch = {};
  for (const [field, change] of Object.entries(entry.changes)) patch[field] = change.from;
  return amend(desk, operator, parcel, patch);
}

export function undo(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const seq = readSeq(input.seq);
  const note = readNote(input.note);
  const options = readOptions(input);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { seq, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const named = desk.journal[seq - 1];
  if (!named) throw new NotFoundError('UNKNOWN_ENTRY', `the journal has no entry ${seq}`);
  if (FINAL.includes(named.command)) return refused(NAME, options, [problem('NOT_UNDOABLE')]);
  if (wasUndone(desk, named.group)) return refused(NAME, options, [problem('ALREADY_UNDONE')]);

  const lines = [];
  const problems = [];
  let cash = 0;
  for (const entry of desk.journal) {
    if (entry.group !== named.group) continue;
    const back = 0 - entry.cash;
    cash += back;
    if (entry.ref === null) {
      lines.push({ cash: back });
      continue;
    }
    const parcel = findParcel(desk, entry.ref);
    if (parcel.version !== entry.version) problems.push(problem('CHANGED_SINCE', entry.ref));
    else lines.push({ before: parcel, after: restored(desk, operator, parcel, entry), cash: back });
  }
  if (problems.length > 0) return refused(NAME, options, problems);
  const drawer = drawerProblem(desk, cash);
  if (drawer !== null) return refused(NAME, options, [problem(drawer)]);

  const records = lines.filter((line) => line.after).map((line) => line.after);
  const outcome = { parcels: records.map(view) };
  if (options.dryRun) return done(NAME, options, outcome);

  const voucher = named.voucher === null ? null : issueVoucher(desk);
  const entries = write(desk, { command: NAME, operator, voucher, detail: { undoes: named.group }, note }, lines);
  for (const record of records) store(desk, record);
  moveCash(desk, cash);
  const result = done(NAME, options, { ...outcome, voucher, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
