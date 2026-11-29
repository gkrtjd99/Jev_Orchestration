// receive: take a parcel in at the counter and put it on a shelf.
//
//   execute(desk, 'receive', { operator, recipient, sizeClass, weightKg, shelf, tags?,
//                              note?, requestId?, dryRun? })
//
//   recipient  the name on the label
//   sizeClass  'S', 'M' or 'L' as read off the measuring frame
//   weightKg   the weight from the scale, as text
//   shelf      where the parcel is put
//   tags       words for the label, optional
//
// The parcel gets the next reference of the desk and may stay for the free days of the tariff, counted
// from the desk's today. Declines with SHELF_FULL when the shelf takes no more parcels.
import { ValidationError } from '../../util/errors.mjs';
import { readArgs, readOperator, readOptions } from '../args.mjs';
import { addDays, deskDay } from '../days.mjs';
import { firstRecord, store, view } from '../desk.mjs';
import { write } from '../journal.mjs';
import { permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { formatRef } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { hasRoom, readShelf } from '../shelves.mjs';
import { MAX_TAGS, readTags } from '../tags.mjs';
import { readSizeClass } from '../tariff.mjs';
import { readName, readNote } from '../text.mjs';
import { parseWeight } from '../units.mjs';

const NAME = 'receive';
const OWN = Object.freeze(['recipient', 'sizeClass', 'weightKg', 'shelf', 'tags']);

function readLabelTags(value) {
  const tags = readTags(value ?? []);
  if (tags.length > MAX_TAGS) throw new ValidationError('TOO_MANY_TAGS', `a parcel carries at most ${MAX_TAGS} tags`);
  return tags;
}

export function receive(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const recipient = readName(input.recipient);
  const sizeClass = readSizeClass(input.sizeClass);
  const weightGrams = parseWeight(input.weightKg);
  const shelf = readShelf(desk, input.shelf);
  const tags = readLabelTags(input.tags);
  const note = readNote(input.note);
  const options = readOptions(input);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { recipient, sizeClass, weightGrams, shelf, tags, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  if (!hasRoom(desk, shelf, 1)) return refused(NAME, options, [problem('SHELF_FULL')]);

  const today = deskDay(desk);
  const parcel = firstRecord(desk, operator, {
    ref: formatRef(desk.lastParcel + 1),
    shelf,
    sizeClass,
    weightGrams,
    recipient,
    receivedOn: today,
    storedUntil: addDays(today, desk.tariff.freeDays),
    tags,
  });
  const outcome = { parcels: [view(parcel)] };
  if (options.dryRun) return done(NAME, options, outcome);

  // The reference is taken only now: a dry run or a full shelf must not use up a label.
  desk.lastParcel += 1;
  const entries = write(desk, { command: NAME, operator, note }, [{ after: parcel }]);
  store(desk, parcel);
  const result = done(NAME, options, { ...outcome, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
