// What still has to be told to the partners.
//
// Every change a partner must hear about becomes an outbox entry:
//
//   { id, partner, record, payload,
//     state:         'pending' | 'sent' | 'failed'
//     attempts:      how often it has been pushed
//     nextAttemptAt: not to be pushed before this time (milliseconds)
//     error:         message of the last failure, or null }
//
// The outbox only keeps the books; SyncService does the pushing.
import { NotFoundError, ValidationError } from '../util/errors.mjs';

const isName = (value) => typeof value === 'string' && value !== '';

export class Outbox {
  #entries = new Map();
  #counter = 0;

  /** Adds a change for a partner and returns its entry. */
  add({ partner, record, payload = null } = {}) {
    if (!isName(partner) || !isName(record)) throw new ValidationError('INVALID_ENTRY', 'an outbox entry needs a partner and a record');
    this.#counter += 1;
    const entry = { id: `ob-${this.#counter}`, partner, record, payload, state: 'pending', attempts: 0, nextAttemptAt: 0, error: null };
    this.#entries.set(entry.id, entry);
    return { ...entry };
  }

  get(id) {
    const entry = this.#entries.get(id);
    if (!entry) throw new NotFoundError('ENTRY_NOT_FOUND', `no outbox entry ${id}`);
    return { ...entry };
  }

  /** The pending entries that may be pushed at `now`, oldest first. */
  due(now) {
    return [...this.#entries.values()].filter((entry) => entry.state === 'pending' && entry.nextAttemptAt <= now).map((entry) => ({ ...entry }));
  }

  /** Counts per state. */
  summary() {
    const counts = { pending: 0, sent: 0, failed: 0 };
    for (const entry of this.#entries.values()) counts[entry.state] += 1;
    return counts;
  }

  markSent(id) {
    const entry = this.#mutable(id);
    entry.state = 'sent';
    entry.attempts += 1;
    entry.error = null;
  }

  /** The push failed for good. */
  markFailed(id, error) {
    const entry = this.#mutable(id);
    entry.state = 'failed';
    entry.attempts += 1;
    entry.error = String(error?.message ?? error);
  }

  /** The push failed but will be tried again, not before `nextAttemptAt`. */
  defer(id, error, nextAttemptAt) {
    const entry = this.#mutable(id);
    entry.attempts += 1;
    entry.nextAttemptAt = nextAttemptAt;
    entry.error = String(error?.message ?? error);
  }

  #mutable(id) {
    const entry = this.#entries.get(id);
    if (!entry) throw new NotFoundError('ENTRY_NOT_FOUND', `no outbox entry ${id}`);
    if (entry.state !== 'pending') throw new ValidationError('ENTRY_CLOSED', `outbox entry ${id} is already ${entry.state}`);
    return entry;
  }
}
