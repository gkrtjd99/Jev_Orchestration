// Runs one projection against a log.
//
//   const stock = new Projector(log, bayStock).start();
//   stock.state        the projection's state after every event committed so far
//   stock.position     position of the last event the state includes
//
// A projector that is started first catches up with what the log already holds and then follows the log
// event by event. It can be stopped and started again; it then catches up with what it missed.
//
// Snapshots make a restart cheap: snapshot() captures state and position, restore() puts a projector on
// that state, and start() then only has to fold the events after it. With `snapshotEvery: n` and a
// `snapshots` store the projector saves a snapshot of its own after every n events it applies.
//
// rebuild() throws the state away and folds the log from its first event. The result is the state the
// projector had before, unless the projection itself was changed in between.
import { ValidationError } from '../util/errors.mjs';

const PAGE = 200;

export class Projector {
  #log;
  #projection;
  #state;
  #position = 0;
  #applied = 0;
  #unsubscribe = null;
  #snapshotEvery;
  #snapshots;

  /**
   * @param log         an EventLog
   * @param projection  what defineProjection() returned
   * @param options     snapshotEvery: save a snapshot after every n applied events (0: never)
   *                    snapshots: the SnapshotStore to save them to
   */
  constructor(log, projection, { snapshotEvery = 0, snapshots = null } = {}) {
    if (!log || typeof log.read !== 'function' || typeof log.subscribe !== 'function') {
      throw new ValidationError('INVALID_PROJECTOR', 'a projector needs an event log');
    }
    if (!projection || typeof projection.apply !== 'function' || typeof projection.init !== 'function') {
      throw new ValidationError('INVALID_PROJECTOR', 'a projector needs a projection');
    }
    if (!Number.isSafeInteger(snapshotEvery) || snapshotEvery < 0) {
      throw new ValidationError('INVALID_PROJECTOR', '"snapshotEvery" must be a whole number, 0 or more');
    }
    if (snapshotEvery > 0 && (!snapshots || typeof snapshots.save !== 'function')) {
      throw new ValidationError('INVALID_PROJECTOR', '"snapshotEvery" needs a "snapshots" store');
    }
    this.#log = log;
    this.#projection = projection;
    this.#snapshotEvery = snapshotEvery;
    this.#snapshots = snapshots;
    this.#state = projection.init();
  }

  /** Position of the last event the state includes; 0 before the first one. */
  get position() {
    return this.#position;
  }

  /** A copy of the current state. */
  get state() {
    return { ...this.#state };
  }

  /** Whether the projector follows the log. */
  get running() {
    return this.#unsubscribe !== null;
  }

  /** Catches up with the log and follows it from now on. Returns the projector. */
  start() {
    if (this.running) return this;
    this.#catchUp();
    this.#unsubscribe = this.#log.subscribe((event) => this.#apply(event));
    return this;
  }

  /** Stops following the log. State and position stay as they are. Returns the projector. */
  stop() {
    if (this.running) {
      this.#unsubscribe();
      this.#unsubscribe = null;
    }
    return this;
  }

  /** The current state as a snapshot: { name, version, position, state }. */
  snapshot() {
    return {
      name: this.#projection.name,
      version: this.#projection.version,
      position: this.#position,
      state: { ...this.#state },
    };
  }

  /**
   * Puts the projector on the state of a snapshot. A running projector catches up with the log right away,
   * a stopped one when it is started. Throws ValidationError SNAPSHOT_MISMATCH when the snapshot belongs to
   * another projection or another version of it, and INVALID_SNAPSHOT when it points behind the log's head.
   */
  restore(snapshot) {
    if (snapshot === null || typeof snapshot !== 'object' || snapshot.state === undefined) {
      throw new ValidationError('INVALID_SNAPSHOT', 'not a snapshot');
    }
    if (snapshot.name !== this.#projection.name || snapshot.version !== this.#projection.version) {
      throw new ValidationError('SNAPSHOT_MISMATCH', `the snapshot is of ${snapshot.name} v${snapshot.version}, not of ${this.#projection.name} v${this.#projection.version}`);
    }
    if (!Number.isSafeInteger(snapshot.position) || snapshot.position < 0 || snapshot.position > this.#log.head) {
      throw new ValidationError('INVALID_SNAPSHOT', 'the snapshot does not belong to this log');
    }
    this.#state = { ...snapshot.state };
    this.#position = snapshot.position;
    if (this.running) this.#catchUp();
    return this;
  }

  /** Folds the whole log again, from an empty state. Returns the projector. */
  rebuild() {
    this.#state = this.#projection.init();
    this.#position = 0;
    this.#catchUp();
    return this;
  }

  #catchUp() {
    for (;;) {
      const page = this.#log.read({ after: this.#position, limit: PAGE });
      for (const event of page) this.#apply(event);
      if (page.length < PAGE) return;
    }
  }

  #apply(event) {
    if (event.position <= this.#position) return;
    this.#state = this.#projection.apply(this.#state, event);
    this.#applied += 1;
    if (this.#snapshotEvery > 0 && this.#applied % this.#snapshotEvery === 0) {
      this.#snapshots.save(this.snapshot());
    }
    this.#position = event.position;
  }
}
