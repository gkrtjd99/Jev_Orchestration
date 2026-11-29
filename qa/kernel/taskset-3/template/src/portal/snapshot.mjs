// Moving a portal: everything it holds as one piece of plain data, and a fresh portal filled from it.
import { ConflictError, ValidationError } from './errors.mjs';
import { deepFreeze } from './records.mjs';

const FORMAT = 1;
const COLLECTIONS = [
  'carriers', 'depots', 'customers', 'zones', 'drivers', 'vehicles', 'contracts', 'rates', 'contacts', 'closures', 'gates',
  'certificates', 'equipment',
];

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function createSnapshots(ctx) {
  return {
    /** { format, takenAt, sequences, collections }: every record, removed ones included, and where the ids stand. */
    export(actor) {
      ctx.access.require(actor, 'portal:admin');
      const collections = {};
      for (const plural of COLLECTIONS) collections[plural] = [...ctx.store[plural].values()].map((row) => structuredClone(row));
      return deepFreeze({ format: FORMAT, takenAt: ctx.clock.now(), sequences: ctx.ids.sequences(), collections });
    },
    /** Fills this portal from a snapshot. The portal has to be empty. The audit trail does not travel. */
    import(actor, snapshot) {
      ctx.access.require(actor, 'portal:admin');
      if (!isPlainObject(snapshot) || snapshot.format !== FORMAT || !isPlainObject(snapshot.sequences) || !isPlainObject(snapshot.collections)) {
        throw new ValidationError('INVALID_SNAPSHOT');
      }
      for (const [plural, records] of Object.entries(snapshot.collections)) {
        if (!COLLECTIONS.includes(plural) || !Array.isArray(records)) throw new ValidationError('INVALID_SNAPSHOT');
        if (records.some((row) => !isPlainObject(row) || typeof row.id !== 'string')) throw new ValidationError('INVALID_SNAPSHOT');
      }
      if (COLLECTIONS.some((plural) => ctx.store[plural].size > 0)) throw new ConflictError('NOT_EMPTY');
      ctx.ids.resume(snapshot.sequences);
      for (const plural of COLLECTIONS) {
        for (const row of snapshot.collections[plural] ?? []) ctx.store[plural].set(row.id, structuredClone(row));
      }
    },
  };
}
