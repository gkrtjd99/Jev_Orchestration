// The audit trail: one entry per change of a record, in the order the changes happened.
import { deepFreeze } from './records.mjs';

export function createAudit() {
  const log = [];
  return {
    /** Appends { at, actorId, action, kind, id, version, changes } and numbers it. */
    record(entry) {
      const stored = deepFreeze({ seq: log.length + 1, ...structuredClone(entry) });
      log.push(stored);
      return stored;
    },
    /** The entries, oldest first, optionally only those of one kind, record or action. */
    entries({ kind, id, action } = {}) {
      return log.filter((entry) => (kind === undefined || entry.kind === kind)
        && (id === undefined || entry.id === id)
        && (action === undefined || entry.action === action));
    },
  };
}
