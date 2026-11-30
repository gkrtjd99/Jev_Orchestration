// handover: give parcels to the person who came for them.
//
//   execute(desk, 'handover', { operator, refs, receivedBy, note?, requestId?, dryRun?, expectedVersions? })
//
//   refs        the parcels on the counter
//   receivedBy  the name on the identity document of the person who takes them
//
// All of the parcels are handed over or none is. A parcel that still owes money is declined with
// BALANCE_DUE. A parcel that was handed over is closed: it has the status 'collected' and is on no
// shelf any more.
import { readArgs, readBatchOptions, readOperator } from '../args.mjs';
import { amend, balanceOf, findParcels, store, view } from '../desk.mjs';
import { closed, held, stale } from '../guards.mjs';
import { write } from '../journal.mjs';
import { permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { parseRefs } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { readName, readNote } from '../text.mjs';

const NAME = 'handover';
const OWN = Object.freeze(['refs', 'receivedBy', 'expectedVersions']);

export function handover(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const refs = parseRefs(input.refs);
  const receivedBy = readName(input.receivedBy);
  const note = readNote(input.note);
  const options = readBatchOptions(input, refs);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { refs, receivedBy, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const parcels = findParcels(desk, refs);
  const problems = [];
  for (const parcel of parcels) {
    const code = closed(parcel)
      ?? stale(parcel, options.expectedVersions[parcel.ref])
      ?? held(parcel)
      ?? (balanceOf(parcel) > 0 ? 'BALANCE_DUE' : null);
    if (code !== null) problems.push(problem(code, parcel.ref));
  }
  if (problems.length > 0) return refused(NAME, options, problems);

  const collected = parcels.map((parcel) => amend(desk, operator, parcel, { status: 'collected', shelf: null }));
  const outcome = { parcels: collected.map(view) };
  if (options.dryRun) return done(NAME, options, outcome);

  const lines = parcels.map((parcel, index) => ({ before: parcel, after: collected[index] }));
  const entries = write(desk, { command: NAME, operator, detail: { receivedBy }, note }, lines);
  for (const record of collected) store(desk, record);
  const result = done(NAME, options, { ...outcome, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
