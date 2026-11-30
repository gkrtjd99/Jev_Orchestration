// release: lift the hold on a parcel.
//
//   execute(desk, 'release', { operator, ref, note?, requestId?, dryRun?, expectedVersion? })
//
//   ref  the parcel
//
// This is the one command a parcel on hold accepts. Declines with NOT_HELD when there is no hold to
// lift.
import { readArgs, readOperator, readOptions } from '../args.mjs';
import { amend, findParcel, store, view } from '../desk.mjs';
import { closed, stale } from '../guards.mjs';
import { write } from '../journal.mjs';
import { permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { parseRef } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { readNote } from '../text.mjs';

const NAME = 'release';
const OWN = Object.freeze(['ref', 'expectedVersion']);

export function release(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const ref = parseRef(input.ref);
  const note = readNote(input.note);
  const options = readOptions(input);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { ref, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const parcel = findParcel(desk, ref);
  const code = closed(parcel)
    ?? stale(parcel, options.expectedVersion)
    ?? (parcel.status === 'held' ? null : 'NOT_HELD');
  if (code !== null) return refused(NAME, options, [problem(code, ref)]);

  const next = amend(desk, operator, parcel, { status: 'stored', hold: null });
  const outcome = { parcels: [view(next)] };
  if (options.dryRun) return done(NAME, options, outcome);

  const entries = write(desk, { command: NAME, operator, note }, [{ before: parcel, after: next }]);
  store(desk, next);
  const result = done(NAME, options, { ...outcome, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
