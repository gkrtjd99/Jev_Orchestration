// The queue the pushes to the partners go through.
//
//   const queue = new SyncQueue();
//   const answer = await queue.enqueue({ id: 'ob-17', key: 'acme/shipment-4411', run: (ctx) => push(...) });
//
// A job is { id, key, run }:
//   id    names the job
//   key   names what the job is about, usually partner and record; jobs with the same key must reach the
//         partner in the order they were enqueued
//   run   does the work. It is called with { id, key, attempt } (attempt is 1) and may return a value or a
//         promise, or throw.
//
// enqueue() returns a promise that settles the way run() does: with its value, or with the error it threw or
// rejected with. Jobs run one at a time in the order they were enqueued. A job that finds the queue idle
// starts at once: its run() has been called by the time enqueue() returns.
import { ValidationError } from '../util/errors.mjs';

const isName = (value) => typeof value === 'string' && value !== '';

function assertJob(job) {
  if (job === null || typeof job !== 'object') throw new ValidationError('INVALID_JOB', 'a job must be an object');
  if (!isName(job.id)) throw new ValidationError('INVALID_JOB', 'a job needs an id');
  if (!isName(job.key)) throw new ValidationError('INVALID_JOB', 'a job needs a key');
  if (typeof job.run !== 'function') throw new ValidationError('INVALID_JOB', 'a job needs a run function');
}

export class SyncQueue {
  /** Jobs that have not started, in the order they were enqueued. */
  #waiting = [];
  #running = null;
  #succeeded = 0;
  #failed = 0;
  #idleWaiters = [];

  /**
   * Adds a job and returns the promise of its outcome. Throws ValidationError INVALID_JOB (right away, not
   * through the promise) when the job is not usable.
   */
  enqueue(job) {
    assertJob(job);
    return new Promise((resolve, reject) => {
      this.#waiting.push({ id: job.id, key: job.key, run: job.run, resolve, reject });
      this.#next();
    });
  }

  /** { queued, running, succeeded, failed }: jobs waiting, jobs being run, jobs done with either outcome. */
  stats() {
    return {
      queued: this.#waiting.length,
      running: this.#running === null ? 0 : 1,
      succeeded: this.#succeeded,
      failed: this.#failed,
    };
  }

  /** Resolves when nothing is waiting or running; at once when that is the case already. */
  onIdle() {
    if (this.#isIdle()) return Promise.resolve();
    return new Promise((resolve) => { this.#idleWaiters.push(resolve); });
  }

  #isIdle() {
    return this.#running === null && this.#waiting.length === 0;
  }

  #next() {
    if (this.#running !== null || this.#waiting.length === 0) return;
    const entry = this.#waiting.shift();
    this.#running = entry;
    let outcome;
    try {
      outcome = Promise.resolve(entry.run({ id: entry.id, key: entry.key, attempt: 1 }));
    } catch (error) {
      outcome = Promise.reject(error);
    }
    outcome.then(
      (value) => { this.#succeeded += 1; entry.resolve(value); },
      (error) => { this.#failed += 1; entry.reject(error); },
    ).then(() => {
      this.#running = null;
      this.#next();
      if (this.#isIdle()) for (const resolve of this.#idleWaiters.splice(0)) resolve();
    });
  }
}
