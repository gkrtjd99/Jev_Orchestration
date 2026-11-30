// Keeps the snapshots projectors take, so that a projector can be brought back without folding the whole log.
//
// A snapshot is what Projector.snapshot() returns:
//   { name, version, position, state }
// name and version are those of the projection, state is the projection's state after the event at
// `position` (0: before the first event).
//
// The store keeps the newest `keep` snapshots of every projection name and drops older ones.
import { ValidationError } from '../util/errors.mjs';

const DEFAULT_KEEP = 5;

function assertSnapshot(snapshot) {
  const usable = snapshot !== null && typeof snapshot === 'object'
    && typeof snapshot.name === 'string' && snapshot.name !== ''
    && Number.isSafeInteger(snapshot.version)
    && Number.isSafeInteger(snapshot.position) && snapshot.position >= 0
    && snapshot.state !== undefined;
  if (!usable) throw new ValidationError('INVALID_SNAPSHOT', 'a snapshot needs name, version, position and state');
}

export class SnapshotStore {
  #keep;
  /** projection name -> snapshots, oldest first */
  #byName = new Map();

  constructor({ keep = DEFAULT_KEEP } = {}) {
    if (!Number.isSafeInteger(keep) || keep < 1) throw new ValidationError('INVALID_KEEP', '"keep" must be a whole number, 1 or more');
    this.#keep = keep;
  }

  /** Stores a snapshot and drops the oldest ones of that projection beyond `keep`. */
  save(snapshot) {
    assertSnapshot(snapshot);
    const kept = this.#byName.get(snapshot.name) ?? [];
    kept.push({ ...snapshot });
    while (kept.length > this.#keep) kept.shift();
    this.#byName.set(snapshot.name, kept);
  }

  /** The snapshot of the projection that was saved last, or null. */
  latest(name) {
    const kept = this.#byName.get(name);
    return kept && kept.length > 0 ? { ...kept[kept.length - 1] } : null;
  }

  /** The kept snapshots of the projection, oldest first. */
  list(name) {
    return (this.#byName.get(name) ?? []).map((snapshot) => ({ ...snapshot }));
  }
}
