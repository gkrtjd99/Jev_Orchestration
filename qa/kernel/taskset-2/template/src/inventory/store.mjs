// In-memory stand-in for the document database client that every worker of the depot talks to.
//
// The real client offers exactly the three calls below and nothing else: no transactions, no locks, no
// server-side scripts. Every call is a network round trip, so it resolves on a later turn of the event
// loop and other requests run in between. Values are copied in and out: changing a value you read does
// not change the database until you put it back.
//
// Every stored record carries a `version`: the database stamps each write with a number that is higher
// than every number it has handed out before, across all keys. A record that is written again therefore
// never gets an old version back.
import { ConflictError, ValidationError } from '../util/errors.mjs';

const turn = () => new Promise((resolve) => setImmediate(resolve));
const copy = (value) => structuredClone(value);

function requireKey(key) {
  if (typeof key !== 'string' || key === '') throw new ValidationError('INVALID_KEY', 'A key is a non-empty string');
}

export class MemoryStore {
  #records = new Map();
  #revision = 0;

  /** The record under `key` as { value, version }, or null when there is none. */
  async get(key) {
    requireKey(key);
    await turn();
    const record = this.#records.get(key);
    return record ? { value: copy(record.value), version: record.version } : null;
  }

  /**
   * Writes `value` under `key` and resolves to the record's new version.
   *
   * Without `ifVersion` the write is unconditional. With `ifVersion` it only happens when the record's
   * current version is exactly that number; `ifVersion: 0` means "only when there is no record yet".
   * Otherwise nothing is written and the call rejects with ConflictError, code 'VERSION_MISMATCH'.
   */
  async put(key, value, { ifVersion } = {}) {
    requireKey(key);
    if (ifVersion !== undefined && (!Number.isInteger(ifVersion) || ifVersion < 0)) {
      throw new ValidationError('INVALID_VERSION', 'ifVersion is a version number or 0');
    }
    const stored = copy(value);
    await turn();
    const current = this.#records.get(key)?.version ?? 0;
    if (ifVersion !== undefined && ifVersion !== current) {
      throw new ConflictError('VERSION_MISMATCH', `${key} is at version ${current}, not ${ifVersion}`);
    }
    this.#revision += 1;
    this.#records.set(key, { value: stored, version: this.#revision });
    return this.#revision;
  }

  /** Every record whose key starts with `prefix`, ordered by key: [{ key, value, version }]. */
  async list(prefix = '') {
    if (typeof prefix !== 'string') throw new ValidationError('INVALID_KEY', 'A prefix is a string');
    await turn();
    return [...this.#records.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, record]) => ({ key, value: copy(record.value), version: record.version }));
  }
}
