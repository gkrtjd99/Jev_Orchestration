// forward: send parcels on to another depot with the evening truck.
//
//   execute(desk, 'forward', { operator, refs, depot, note?, requestId?, dryRun?, expectedVersions? })
//
//   refs   the parcels
//   depot  the three-letter code of the depot they go to, one of the depots this desk forwards to
//
// All of the parcels are sent on or none is. A parcel whose storage has run out is declined with
// OVERDUE; it has to be extended first. Every parcel is charged the forwarding fee of its size class;
// what a parcel owes travels with it and is collected at the other depot. A parcel that was sent on is
// closed: it has the status 'forwarded' and is on no shelf any more. The result carries `amount`, the
// total of the fees, and `amounts`, the fee of each parcel as { ref, amount }, all as text.
import { ValidationError } from '../../util/errors.mjs';
import { readArgs, readBatchOptions, readOperator } from '../args.mjs';
import { daysBetween, deskDay } from '../days.mjs';
import { amend, findParcels, store, view } from '../desk.mjs';
import { closed, held, stale } from '../guards.mjs';
import { issueVoucher, write } from '../journal.mjs';
import { overLimit, permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { parseRefs } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { forwardFee } from '../tariff.mjs';
import { readNote } from '../text.mjs';
import { formatAmount } from '../units.mjs';

const NAME = 'forward';
const OWN = Object.freeze(['refs', 'depot', 'expectedVersions']);

function readDepot(desk, value) {
  const depot = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!desk.depots.includes(depot)) throw new ValidationError('INVALID_DEPOT', `expected one of: ${desk.depots.join(', ')}`);
  return depot;
}

export function forward(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const refs = parseRefs(input.refs);
  const depot = readDepot(desk, input.depot);
  const note = readNote(input.note);
  const options = readBatchOptions(input, refs);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { refs, depot, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const today = deskDay(desk);
  const parcels = findParcels(desk, refs);
  const problems = [];
  for (const parcel of parcels) {
    const code = closed(parcel)
      ?? stale(parcel, options.expectedVersions[parcel.ref])
      ?? held(parcel)
      ?? (daysBetween(parcel.storedUntil, today) > 0 ? 'OVERDUE' : null);
    if (code !== null) problems.push(problem(code, parcel.ref));
  }
  if (problems.length > 0) return refused(NAME, options, problems);

  const fees = parcels.map((parcel) => forwardFee(desk, parcel));
  const total = fees.reduce((sum, fee) => sum + fee, 0);
  if (overLimit(desk, operator, total)) return refused(NAME, options, [problem('OVER_LIMIT')]);

  const sent = parcels.map((parcel, index) => amend(desk, operator, parcel, {
    status: 'forwarded',
    shelf: null,
    chargedMinor: parcel.chargedMinor + fees[index],
  }));
  const outcome = {
    parcels: sent.map(view),
    amount: formatAmount(total),
    amounts: parcels.map((parcel, index) => ({ ref: parcel.ref, amount: formatAmount(fees[index]) })),
  };
  if (options.dryRun) return done(NAME, options, outcome);

  const voucher = total > 0 ? issueVoucher(desk) : null;
  const lines = parcels.map((parcel, index) => ({ before: parcel, after: sent[index] }));
  const entries = write(desk, { command: NAME, operator, voucher, detail: { depot }, note }, lines);
  for (const record of sent) store(desk, record);
  const result = done(NAME, options, { ...outcome, voucher, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
