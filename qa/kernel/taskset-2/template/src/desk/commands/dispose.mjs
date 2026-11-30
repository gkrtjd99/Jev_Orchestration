// dispose: get rid of parcels nobody came for.
//
//   execute(desk, 'dispose', { operator, refs, reason, note?, requestId?, dryRun?, expectedVersions? })
//
//   refs    the parcels
//   reason  why: 'abandoned', 'damaged' or 'refused'
//
// Only parcels whose storage has run out can be disposed of: a parcel that may still stay today is
// declined with NOT_OVERDUE. All of the parcels are disposed of or none is. Every parcel is charged the
// disposal fee of its size class, which goes to the sender's account together with whatever the parcel
// still owes. A parcel that was disposed of is closed: it has the status 'disposed' and is on no shelf
// any more. The result carries `amount`, the total of the fees, and `amounts`, the fee of each parcel
// as { ref, amount }, all as text.
import { readArgs, readBatchOptions, readChoice, readOperator } from '../args.mjs';
import { daysBetween, deskDay } from '../days.mjs';
import { amend, findParcels, store, view } from '../desk.mjs';
import { closed, held, stale } from '../guards.mjs';
import { issueVoucher, write } from '../journal.mjs';
import { overLimit, permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { parseRefs } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { disposalFee } from '../tariff.mjs';
import { readNote } from '../text.mjs';
import { formatAmount } from '../units.mjs';

const NAME = 'dispose';
const OWN = Object.freeze(['refs', 'reason', 'expectedVersions']);

/** Why the desk disposes of parcels. */
export const DISPOSAL_REASONS = Object.freeze(['abandoned', 'damaged', 'refused']);

export function dispose(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const refs = parseRefs(input.refs);
  const reason = readChoice(input.reason, DISPOSAL_REASONS, 'INVALID_REASON');
  const note = readNote(input.note);
  const options = readBatchOptions(input, refs);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { refs, reason, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const today = deskDay(desk);
  const parcels = findParcels(desk, refs);
  const problems = [];
  for (const parcel of parcels) {
    const code = closed(parcel)
      ?? stale(parcel, options.expectedVersions[parcel.ref])
      ?? held(parcel)
      ?? (daysBetween(parcel.storedUntil, today) > 0 ? null : 'NOT_OVERDUE');
    if (code !== null) problems.push(problem(code, parcel.ref));
  }
  if (problems.length > 0) return refused(NAME, options, problems);

  const fees = parcels.map((parcel) => disposalFee(desk, parcel));
  const total = fees.reduce((sum, fee) => sum + fee, 0);
  if (overLimit(desk, operator, total)) return refused(NAME, options, [problem('OVER_LIMIT')]);

  const disposed = parcels.map((parcel, index) => amend(desk, operator, parcel, {
    status: 'disposed',
    shelf: null,
    chargedMinor: parcel.chargedMinor + fees[index],
  }));
  const outcome = {
    parcels: disposed.map(view),
    amount: formatAmount(total),
    amounts: parcels.map((parcel, index) => ({ ref: parcel.ref, amount: formatAmount(fees[index]) })),
  };
  if (options.dryRun) return done(NAME, options, outcome);

  const voucher = total > 0 ? issueVoucher(desk) : null;
  const lines = parcels.map((parcel, index) => ({ before: parcel, after: disposed[index] }));
  const entries = write(desk, { command: NAME, operator, voucher, detail: { reason }, note }, lines);
  for (const record of disposed) store(desk, record);
  const result = done(NAME, options, { ...outcome, voucher, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
