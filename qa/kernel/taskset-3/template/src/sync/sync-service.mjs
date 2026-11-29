// Pushes what is in the outbox to the partners.
//
//   const service = new SyncService({ outbox, transport, queue, clock, retry });
//   await service.flush();      // called by the scheduler every few seconds and after every booking
//
// flush() hands every entry that is due to the queue, keyed by partner and record so that two changes of
// the same record arrive in order, and books the outcome: sent, failed for good, or deferred to a later
// flush when the failure is worth another try (see transport.mjs and backoff.mjs).
import { systemClock } from './clock.mjs';
import { normalizeRetry, retryDelay } from './backoff.mjs';
import { isRetryable } from './transport.mjs';
import { ValidationError } from '../util/errors.mjs';

export class SyncService {
  #outbox;
  #transport;
  #queue;
  #clock;
  #retry;

  constructor({ outbox, transport, queue, clock = systemClock, retry } = {}) {
    if (!outbox || !transport || !queue) throw new ValidationError('INVALID_SERVICE', 'a sync service needs an outbox, a transport and a queue');
    this.#outbox = outbox;
    this.#transport = transport;
    this.#queue = queue;
    this.#clock = clock;
    this.#retry = normalizeRetry(retry ?? { maxAttempts: 5 });
  }

  /**
   * Pushes every entry that is due. Resolves with { sent, deferred, failed }: the ids of the entries by
   * what became of them in this flush.
   */
  async flush() {
    const due = this.#outbox.due(this.#clock.now());
    const outcomes = await Promise.allSettled(due.map((entry) => this.#queue.enqueue({
      id: entry.id,
      key: `${entry.partner}/${entry.record}`,
      run: () => this.#transport.push(entry),
    })));
    const report = { sent: [], deferred: [], failed: [] };
    outcomes.forEach((outcome, index) => {
      const entry = due[index];
      if (outcome.status === 'fulfilled') {
        this.#outbox.markSent(entry.id);
        report.sent.push(entry.id);
        return;
      }
      const error = outcome.reason;
      const attempt = entry.attempts + 1;
      if (isRetryable(error) && attempt < this.#retry.maxAttempts) {
        this.#outbox.defer(entry.id, error, this.#clock.now() + retryDelay(error, attempt, this.#retry));
        report.deferred.push(entry.id);
      } else {
        this.#outbox.markFailed(entry.id, error);
        report.failed.push(entry.id);
      }
    });
    return report;
  }
}
