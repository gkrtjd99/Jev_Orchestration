// Records point at each other by id. These two checks keep the pointers whole.
import { ConflictError } from './errors.mjs';

/** The live record `id` of a collection; ConflictError BROKEN_REFERENCE when there is none. */
export function assertLive(ctx, plural, id) {
  const row = ctx.store[plural].get(id);
  if (!row || row.deletedAt !== null) throw new ConflictError('BROKEN_REFERENCE');
  return row;
}

/** ConflictError IN_USE when a live record of one of the `dependents` ([collection, field] pairs) points at `id`. */
export function assertUnused(ctx, dependents, id) {
  for (const [plural, field] of dependents) {
    for (const row of ctx.store[plural].values()) {
      if (row.deletedAt === null && row[field] === id) throw new ConflictError('IN_USE');
    }
  }
}
