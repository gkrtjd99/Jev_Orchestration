// Append-only event log with per-stream ordering.
//
// Delivery from the gateways is at-least-once and unordered: an event may arrive twice, and the events of
// one stream may arrive in any order. The log sorts that out. For every stream it commits the events in the
// order of their seq, starting at 1 and without holes; an event that arrives before its predecessors waits
// until they are there. Every committed event gets the next position in the log (1, 2, 3, ...), and that
// order is the one projections fold over.
//
//   const log = new EventLog();
//   log.accept(event)            -> { status, committed }
//   log.read({ after, limit })   -> committed events in position order
//   log.readStream(stream)       -> committed events of one stream in seq order
//   log.subscribe(listener)      -> called for every committed event; returns a function that unsubscribes
//   log.version(stream)          -> seq of the last committed event of the stream, 0 if there is none
//   log.pending(stream)          -> seqs that have arrived but still wait for a predecessor, ascending
//   log.head                     -> position of the last committed event, 0 for an empty log
//
// A committed event is the envelope of event.mjs plus `position`.
import { ConflictError, ValidationError } from '../util/errors.mjs';
import { normalizeEvent } from './event.mjs';

export class EventLog {
  /** Every committed event; the event at index i has position i + 1. */
  #committed = [];
  /** stream name -> { version, records, waiting: Map<seq, event> } */
  #streams = new Map();
  /** Ids the log has seen, for redeliveries. */
  #ids = new Set();
  #listeners = [];

  /** Position of the last committed event. */
  get head() {
    return this.#committed.length;
  }

  /**
   * Takes one delivered event.
   *
   * status 'committed'  the event was next in its stream. `committed` lists it, followed by the events that
   *                     were waiting for it and could now be committed as well, in commit order.
   * status 'waiting'    the event is ahead of its stream and is kept until its predecessors arrive.
   * status 'duplicate'  the log already has an event with this id; nothing changes.
   *
   * Throws ValidationError INVALID_EVENT for an unusable event and ConflictError SEQ_CONFLICT when a
   * different event already has this seq in the stream.
   */
  accept(input) {
    const event = normalizeEvent(input);
    if (this.#ids.has(event.id)) return { status: 'duplicate', committed: [] };
    const stream = this.#streamOf(event.stream);
    if (event.seq <= stream.version) {
      throw new ConflictError('SEQ_CONFLICT', `${event.stream} already has an event with seq ${event.seq}`);
    }
    if (event.seq > stream.version + 1) {
      stream.waiting.set(event.seq, event);
      return { status: 'waiting', committed: [] };
    }
    const committed = [this.#commit(stream, event)];
    // The gap is closed: commit what was waiting behind it.
    for (const [seq, held] of stream.waiting) {
      if (seq !== stream.version + 1) continue;
      stream.waiting.delete(seq);
      committed.push(this.#commit(stream, held));
    }
    return { status: 'committed', committed };
  }

  /** Seq of the last committed event of the stream, 0 when nothing has been committed. */
  version(stream) {
    return this.#streams.get(stream)?.version ?? 0;
  }

  /** The seqs of the stream that have arrived and wait for a predecessor, in ascending order. */
  pending(stream) {
    const entry = this.#streams.get(stream);
    return entry ? [...entry.waiting.keys()].sort() : [];
  }

  /**
   * Committed events in position order: those with a position greater than `after`, at most `limit` of them.
   * Throws ValidationError INVALID_RANGE for a negative or fractional `after` and a `limit` below 1.
   */
  read({ after = 0, limit = Infinity } = {}) {
    if (!Number.isSafeInteger(after) || after < 0) throw new ValidationError('INVALID_RANGE', '"after" must be a position');
    if (limit !== Infinity && (!Number.isSafeInteger(limit) || limit < 1)) throw new ValidationError('INVALID_RANGE', '"limit" must be 1 or more');
    return this.#committed.slice(after, after + limit).map((record) => ({ ...record }));
  }

  /** Committed events of one stream in seq order, starting at `fromSeq`. An unknown stream has none. */
  readStream(stream, { fromSeq = 1 } = {}) {
    const entry = this.#streams.get(stream);
    if (!entry) return [];
    return Array.from(entry.records.slice(Math.max(0, fromSeq - 1)));
  }

  /**
   * Registers a listener for committed events. Listeners are called in the order they subscribed, once per
   * committed event, in position order. Returns a function that removes the listener again.
   */
  subscribe(listener) {
    if (typeof listener !== 'function') throw new ValidationError('INVALID_LISTENER', 'a listener must be a function');
    this.#listeners.push(listener);
    return () => {
      const index = this.#listeners.indexOf(listener);
      if (index >= 0) this.#listeners.splice(index, 1);
    };
  }

  #streamOf(name) {
    let entry = this.#streams.get(name);
    if (!entry) {
      entry = { version: 0, records: [], waiting: new Map() };
      this.#streams.set(name, entry);
    }
    return entry;
  }

  #commit(stream, event) {
    const record = { ...event, position: this.#committed.length + 1 };
    this.#committed.push(record);
    stream.records.push(record);
    stream.version = event.seq;
    this.#ids.add(event.id);
    for (const listener of [...this.#listeners]) listener(record);
    return record;
  }
}
