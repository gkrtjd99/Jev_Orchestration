// annotate: put tags on a parcel or take them off.
//
//   execute(desk, 'annotate', { operator, ref, add?, remove?, note?, requestId?, dryRun?, expectedVersion? })
//
//   ref     the parcel
//   add     tags to put on, optional
//   remove  tags to take off, optional; at least one of the two lists has to name a tag
//
// A tag that is in both lists is taken off. Declines with NO_CHANGE when the parcel would carry the same
// tags as before and with TOO_MANY_TAGS when it would carry more than the label has room for.
import { ValidationError } from '../../util/errors.mjs';
import { readArgs, readOperator, readOptions } from '../args.mjs';
import { amend, findParcel, store, view } from '../desk.mjs';
import { closed, held, stale } from '../guards.mjs';
import { write } from '../journal.mjs';
import { permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { parseRef } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { MAX_TAGS, mergeTags, readTags } from '../tags.mjs';
import { readNote } from '../text.mjs';

const NAME = 'annotate';
const OWN = Object.freeze(['ref', 'add', 'remove', 'expectedVersion']);

const sameTags = (a, b) => a.length === b.length && a.every((tag, index) => tag === b[index]);

function tagProblem(parcel, tags) {
  if (sameTags(parcel.tags, tags)) return 'NO_CHANGE';
  if (tags.length > MAX_TAGS) return 'TOO_MANY_TAGS';
  return null;
}

export function annotate(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const ref = parseRef(input.ref);
  const add = readTags(input.add ?? []);
  const remove = readTags(input.remove ?? []);
  if (add.length === 0 && remove.length === 0) throw new ValidationError('NOTHING_TO_DO', 'name at least one tag to add or remove');
  const note = readNote(input.note);
  const options = readOptions(input);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { ref, add, remove, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const parcel = findParcel(desk, ref);
  const tags = mergeTags(parcel.tags, add, remove);
  const code = closed(parcel)
    ?? stale(parcel, options.expectedVersion)
    ?? held(parcel)
    ?? tagProblem(parcel, tags);
  if (code !== null) return refused(NAME, options, [problem(code, ref)]);

  const next = amend(desk, operator, parcel, { tags });
  const outcome = { parcels: [view(next)] };
  if (options.dryRun) return done(NAME, options, outcome);

  const entries = write(desk, { command: NAME, operator, note }, [{ before: parcel, after: next }]);
  store(desk, next);
  const result = done(NAME, options, { ...outcome, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
