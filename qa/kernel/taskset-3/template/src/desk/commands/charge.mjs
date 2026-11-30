// charge: put a fee on a parcel.
//
//   execute(desk, 'charge', { operator, ref, amount, fee, note?, requestId?, dryRun?, expectedVersion? })
//
//   ref     the parcel
//   amount  the fee, as text
//   fee     what it is for: 'handling', 'storage', 'customs' or 'repack'
//
// The result carries `amount`, the fee as text.
import { readArgs, readChoice, readOperator, readOptions } from '../args.mjs';
import { amend, findParcel, store, view } from '../desk.mjs';
import { closed, held, stale } from '../guards.mjs';
import { issueVoucher, write } from '../journal.mjs';
import { overLimit, permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { parseRef } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { readNote } from '../text.mjs';
import { formatAmount, parseAmount } from '../units.mjs';

const NAME = 'charge';
const OWN = Object.freeze(['ref', 'amount', 'fee', 'expectedVersion']);

/** What the desk charges for by hand. Storage by the day is charged by extend. */
export const FEES = Object.freeze(['handling', 'storage', 'customs', 'repack']);

export function charge(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const ref = parseRef(input.ref);
  const amount = parseAmount(input.amount);
  const fee = readChoice(input.fee, FEES, 'INVALID_FEE');
  const note = readNote(input.note);
  const options = readOptions(input);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { ref, amount, fee, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const parcel = findParcel(desk, ref);
  const code = closed(parcel) ?? stale(parcel, options.expectedVersion) ?? held(parcel);
  if (code !== null) return refused(NAME, options, [problem(code, ref)]);
  if (overLimit(desk, operator, amount)) return refused(NAME, options, [problem('OVER_LIMIT')]);

  const next = amend(desk, operator, parcel, { chargedMinor: parcel.chargedMinor + amount });
  const outcome = { parcels: [view(next)], amount: formatAmount(amount) };
  if (options.dryRun) return done(NAME, options, outcome);

  const voucher = issueVoucher(desk);
  const entries = write(desk, { command: NAME, operator, voucher, detail: { fee }, note }, [{ before: parcel, after: next }]);
  store(desk, next);
  const result = done(NAME, options, { ...outcome, voucher, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
