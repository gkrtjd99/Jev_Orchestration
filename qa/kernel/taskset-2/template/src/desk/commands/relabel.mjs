// relabel: correct what stands on the label of a parcel.
//
//   execute(desk, 'relabel', { operator, ref, recipient?, sizeClass?, note?, requestId?, dryRun?, expectedVersion? })
//
//   ref        the parcel
//   recipient  the corrected name, optional
//   sizeClass  the corrected size class, optional; at least one of the two has to be given
//
// Declines with NO_CHANGE when the label already says that. A corrected size class counts from now on:
// fees that were charged before stay as they are.
import { ValidationError } from '../../util/errors.mjs';
import { readArgs, readOperator, readOptions } from '../args.mjs';
import { amend, findParcel, store, view } from '../desk.mjs';
import { closed, held, stale } from '../guards.mjs';
import { write } from '../journal.mjs';
import { permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { parseRef } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { readSizeClass } from '../tariff.mjs';
import { readName, readNote } from '../text.mjs';

const NAME = 'relabel';
const OWN = Object.freeze(['ref', 'recipient', 'sizeClass', 'expectedVersion']);

const given = (value) => value !== undefined && value !== null;

export function relabel(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const ref = parseRef(input.ref);
  const recipient = given(input.recipient) ? readName(input.recipient) : null;
  const sizeClass = given(input.sizeClass) ? readSizeClass(input.sizeClass) : null;
  if (recipient === null && sizeClass === null) throw new ValidationError('NOTHING_TO_DO', 'give a recipient or a size class');
  const note = readNote(input.note);
  const options = readOptions(input);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { ref, recipient, sizeClass, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const parcel = findParcel(desk, ref);
  const patch = {};
  if (recipient !== null && recipient !== parcel.recipient) patch.recipient = recipient;
  if (sizeClass !== null && sizeClass !== parcel.sizeClass) patch.sizeClass = sizeClass;
  const code = closed(parcel)
    ?? stale(parcel, options.expectedVersion)
    ?? held(parcel)
    ?? (Object.keys(patch).length === 0 ? 'NO_CHANGE' : null);
  if (code !== null) return refused(NAME, options, [problem(code, ref)]);

  const next = amend(desk, operator, parcel, patch);
  const outcome = { parcels: [view(next)] };
  if (options.dryRun) return done(NAME, options, outcome);

  const entries = write(desk, { command: NAME, operator, note }, [{ before: parcel, after: next }]);
  store(desk, next);
  const result = done(NAME, options, { ...outcome, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
