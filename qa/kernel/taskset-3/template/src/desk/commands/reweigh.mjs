// reweigh: correct the weight of a parcel after it was put on the scale again.
//
//   execute(desk, 'reweigh', { operator, ref, weightKg, note?, requestId?, dryRun?, expectedVersion? })
//
//   ref       the parcel
//   weightKg  what the scale shows now, as text
//
// Declines with SAME_WEIGHT when that is the weight the desk already has.
import { readArgs, readOperator, readOptions } from '../args.mjs';
import { amend, findParcel, store, view } from '../desk.mjs';
import { closed, held, stale } from '../guards.mjs';
import { write } from '../journal.mjs';
import { permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { parseRef } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { readNote } from '../text.mjs';
import { parseWeight } from '../units.mjs';

const NAME = 'reweigh';
const OWN = Object.freeze(['ref', 'weightKg', 'expectedVersion']);

export function reweigh(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const ref = parseRef(input.ref);
  const weightGrams = parseWeight(input.weightKg);
  const note = readNote(input.note);
  const options = readOptions(input);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { ref, weightGrams, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const parcel = findParcel(desk, ref);
  const code = closed(parcel)
    ?? stale(parcel, options.expectedVersion)
    ?? held(parcel)
    ?? (parcel.weightGrams === weightGrams ? 'SAME_WEIGHT' : null);
  if (code !== null) return refused(NAME, options, [problem(code, ref)]);

  const next = amend(desk, operator, parcel, { weightGrams });
  const outcome = { parcels: [view(next)] };
  if (options.dryRun) return done(NAME, options, outcome);

  const entries = write(desk, { command: NAME, operator, note }, [{ before: parcel, after: next }]);
  store(desk, next);
  const result = done(NAME, options, { ...outcome, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
