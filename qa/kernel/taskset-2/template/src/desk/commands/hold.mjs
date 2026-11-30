// hold: put a parcel on hold until a given day.
//
//   execute(desk, 'hold', { operator, ref, reason, until, note?, requestId?, dryRun?, expectedVersion? })
//
//   ref     the parcel
//   reason  why: 'customs', 'damage', 'dispute' or 'customer'
//   until   the day the hold is to be looked at again, today at the earliest and no further ahead
//           than the tariff allows a hold to last
//
// A parcel on hold stays on its shelf and is frozen until somebody releases it.
import { readArgs, readChoice, readOperator, readOptions } from '../args.mjs';
import { readDayWithin } from '../days.mjs';
import { amend, findParcel, store, view } from '../desk.mjs';
import { closed, held, stale } from '../guards.mjs';
import { write } from '../journal.mjs';
import { permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { parseRef } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { readNote } from '../text.mjs';

const NAME = 'hold';
const OWN = Object.freeze(['ref', 'reason', 'until', 'expectedVersion']);

/** Why the desk puts parcels on hold. */
export const HOLD_REASONS = Object.freeze(['customs', 'damage', 'dispute', 'customer']);

export function hold(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const ref = parseRef(input.ref);
  const reason = readChoice(input.reason, HOLD_REASONS, 'INVALID_REASON');
  const until = readDayWithin(desk, input.until, 0, desk.tariff.maxHoldDays);
  const note = readNote(input.note);
  const options = readOptions(input);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { ref, reason, until, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const parcel = findParcel(desk, ref);
  const code = closed(parcel) ?? stale(parcel, options.expectedVersion) ?? held(parcel);
  if (code !== null) return refused(NAME, options, [problem(code, ref)]);

  const next = amend(desk, operator, parcel, { status: 'held', hold: { reason, until } });
  const outcome = { parcels: [view(next)] };
  if (options.dryRun) return done(NAME, options, outcome);

  const entries = write(desk, { command: NAME, operator, note }, [{ before: parcel, after: next }]);
  store(desk, next);
  const result = done(NAME, options, { ...outcome, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
