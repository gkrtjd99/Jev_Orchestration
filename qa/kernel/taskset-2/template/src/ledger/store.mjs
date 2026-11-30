// Where the journal is kept. The production store is a database behind the same five asynchronous
// methods; this one keeps everything in memory and gives way to other work on every call, as a database
// round trip does. Records are copied on the way in and out, so callers cannot change what is stored.
import { ConflictError } from '../util/errors.mjs';

const roundTrip = () => new Promise((resolve) => { setImmediate(resolve); });
const copy = (value) => (value === undefined ? undefined : structuredClone(value));

export class MemoryStore {
  #entries = new Map();
  #meta = new Map();

  /** Adds a journal entry under its id. ConflictError DUPLICATE_ENTRY when the id is taken. */
  async insertEntry(entry) {
    await roundTrip();
    if (this.#entries.has(entry.id)) throw new ConflictError('DUPLICATE_ENTRY', `Entry ${entry.id} exists already`);
    this.#entries.set(entry.id, copy(entry));
  }

  /** The entry with this id, or null. */
  async getEntry(id) {
    await roundTrip();
    return copy(this.#entries.get(id)) ?? null;
  }

  /** Every entry in the order of insertion. */
  async listEntries() {
    await roundTrip();
    return [...this.#entries.values()].map(copy);
  }

  /** A small value kept next to the journal (counters and the like), or undefined. */
  async getMeta(key) {
    await roundTrip();
    return copy(this.#meta.get(key));
  }

  async setMeta(key, value) {
    await roundTrip();
    this.#meta.set(key, copy(value));
  }
}

export const createMemoryStore = () => new MemoryStore();
