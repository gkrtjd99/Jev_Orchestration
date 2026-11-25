// waive: let a customer off part or all of what a parcel owes.
//
//   execute(desk, 'waive', { operator, ref, amount, reason, note?, requestId?, dryRun?, expectedVersion? })
//
//   ref     the parcel
//   amount  how much is let off, as text
//   reason  why: 'goodwill', 'error' or 'damage'
//
// Declines with EXCEEDS_BALANCE when the amount is more than the parcel still owes; exactly what it owes
// is fine. The result carries `amount`, what was let off, as text.
import { readArgs, readChoice, readOperator, readOptions } from '../args.mjs';
import { amend, balanceOf, findParcel, store, view } from '../desk.mjs';
import { closed, held, stale } from '../guards.mjs';
import { issueVoucher, write } from '../journal.mjs';
import { overLimit, permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { parseRef } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { readNote } from '../text.mjs';
import { formatAmount, parseAmount } from '../units.mjs';

const NAME = 'waive';
const OWN = Object.freeze(['ref', 'amount', 'reason', 'expectedVersion']);

/** Why the desk lets a customer off a fee. */
export const WAIVE_REASONS = Object.freeze(['goodwill', 'error', 'damage']);

export function waive(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const ref = parseRef(input.ref);
  const amount = parseAmount(input.amount);
  const reason = readChoice(input.reason, WAIVE_REASONS, 'INVALID_REASON');
  const note = readNote(input.note);
  const options = readOptions(input);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { ref, amount, reason, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const parcel = findParcel(desk, ref);
  const code = closed(parcel)
    ?? stale(parcel, options.expectedVersion)
    ?? held(parcel)
    ?? (amount > balanceOf(parcel) ? 'EXCEEDS_BALANCE' : null);
  if (code !== null) return refused(NAME, options, [problem(code, ref)]);
  if (overLimit(desk, operator, amount)) return refused(NAME, options, [problem('OVER_LIMIT')]);

  const next = amend(desk, operator, parcel, { waivedMinor: parcel.waivedMinor + amount });
  const outcome = { parcels: [view(next)], amount: formatAmount(amount) };
  if (options.dryRun) return done(NAME, options, outcome);

  const voucher = issueVoucher(desk);
  const entries = write(desk, { command: NAME, operator, voucher, detail: { reason }, note }, [{ before: parcel, after: next }]);
  store(desk, next);
  const result = done(NAME, options, { ...outcome, voucher, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
