// extend: let parcels stay longer, against the daily storage fee.
//
//   execute(desk, 'extend', { operator, refs, until, note?, requestId?, dryRun?, expectedVersions? })
//
//   refs   the parcels
//   until  the new last day of storage for all of them: tomorrow at the earliest and no further ahead
//          than the tariff allows a parcel to stay
//
// Every parcel is charged the daily fee of its size class for each day it gains. All of the parcels are
// extended or none is. A parcel that may already stay that long is declined with NOT_LATER. The result
// carries `amount`, the total of the fees, and `amounts`, the fee of each parcel as { ref, amount }, all
// as text.
import { readArgs, readBatchOptions, readOperator } from '../args.mjs';
import { daysBetween, readDayWithin } from '../days.mjs';
import { amend, findParcels, store, view } from '../desk.mjs';
import { closed, held, stale } from '../guards.mjs';
import { issueVoucher, write } from '../journal.mjs';
import { overLimit, permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { parseRefs } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { storageFee } from '../tariff.mjs';
import { readNote } from '../text.mjs';
import { formatAmount } from '../units.mjs';

const NAME = 'extend';
const OWN = Object.freeze(['refs', 'until', 'expectedVersions']);

export function extend(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const refs = parseRefs(input.refs);
  const until = readDayWithin(desk, input.until, 1, desk.tariff.maxStorageDays);
  const note = readNote(input.note);
  const options = readBatchOptions(input, refs);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { refs, until, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const parcels = findParcels(desk, refs);
  const problems = [];
  for (const parcel of parcels) {
    const code = closed(parcel)
      ?? stale(parcel, options.expectedVersions[parcel.ref])
      ?? held(parcel)
      ?? (daysBetween(parcel.storedUntil, until) > 0 ? null : 'NOT_LATER');
    if (code !== null) problems.push(problem(code, parcel.ref));
  }
  if (problems.length > 0) return refused(NAME, options, problems);

  const fees = parcels.map((parcel) => storageFee(desk, parcel, daysBetween(parcel.storedUntil, until)));
  const total = fees.reduce((sum, fee) => sum + fee, 0);
  if (overLimit(desk, operator, total)) return refused(NAME, options, [problem('OVER_LIMIT')]);

  const extended = parcels.map((parcel, index) => amend(desk, operator, parcel, {
    storedUntil: until,
    chargedMinor: parcel.chargedMinor + fees[index],
  }));
  const outcome = {
    parcels: extended.map(view),
    amount: formatAmount(total),
    amounts: parcels.map((parcel, index) => ({ ref: parcel.ref, amount: formatAmount(fees[index]) })),
  };
  if (options.dryRun) return done(NAME, options, outcome);

  // A tariff may keep a size class free of charge; a command that moved no money has no voucher.
  const voucher = total > 0 ? issueVoucher(desk) : null;
  const lines = parcels.map((parcel, index) => ({ before: parcel, after: extended[index] }));
  const entries = write(desk, { command: NAME, operator, voucher, note }, lines);
  for (const record of extended) store(desk, record);
  const result = done(NAME, options, { ...outcome, voucher, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
