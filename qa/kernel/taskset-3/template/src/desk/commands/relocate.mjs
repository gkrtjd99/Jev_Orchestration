// relocate: move parcels to another shelf.
//
//   execute(desk, 'relocate', { operator, refs, shelf, note?, requestId?, dryRun?, expectedVersions? })
//
//   refs   the parcels on the trolley
//   shelf  the shelf they go to
//
// All of the parcels move or none does. A parcel that is already on that shelf is declined with
// SAME_SHELF; the command as a whole is declined with SHELF_FULL when the shelf does not take them all.
import { readArgs, readBatchOptions, readOperator } from '../args.mjs';
import { amend, findParcels, store, view } from '../desk.mjs';
import { closed, held, stale } from '../guards.mjs';
import { write } from '../journal.mjs';
import { permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { parseRefs } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { hasRoom, readShelf } from '../shelves.mjs';
import { readNote } from '../text.mjs';

const NAME = 'relocate';
const OWN = Object.freeze(['refs', 'shelf', 'expectedVersions']);

export function relocate(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const refs = parseRefs(input.refs);
  const shelf = readShelf(desk, input.shelf);
  const note = readNote(input.note);
  const options = readBatchOptions(input, refs);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { refs, shelf, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const parcels = findParcels(desk, refs);
  const problems = [];
  for (const parcel of parcels) {
    const code = closed(parcel)
      ?? stale(parcel, options.expectedVersions[parcel.ref])
      ?? held(parcel)
      ?? (parcel.shelf === shelf ? 'SAME_SHELF' : null);
    if (code !== null) problems.push(problem(code, parcel.ref));
  }
  if (problems.length > 0) return refused(NAME, options, problems);
  if (!hasRoom(desk, shelf, parcels.length)) return refused(NAME, options, [problem('SHELF_FULL')]);

  const moved = parcels.map((parcel) => amend(desk, operator, parcel, { shelf }));
  const outcome = { parcels: moved.map(view) };
  if (options.dryRun) return done(NAME, options, outcome);

  const lines = parcels.map((parcel, index) => ({ before: parcel, after: moved[index] }));
  const entries = write(desk, { command: NAME, operator, note }, lines);
  for (const record of moved) store(desk, record);
  const result = done(NAME, options, { ...outcome, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
