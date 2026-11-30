// Calls SyncService.flush() again and again.
//
//   const loop = startSyncLoop({ service, clock, intervalMs: 5000 });
//   ...
//   await loop.stop();
//
// A flush is never started while the previous one is still under way: the pause of intervalMs begins when a
// flush has finished. A flush that throws does not end the loop; the error goes to onError.
import { systemClock } from './clock.mjs';
import { ValidationError } from '../util/errors.mjs';

export function startSyncLoop({ service, clock = systemClock, intervalMs = 5000, onError = () => {} } = {}) {
  if (!service || typeof service.flush !== 'function') throw new ValidationError('INVALID_LOOP', 'the sync loop needs a service');
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new ValidationError('INVALID_LOOP', '"intervalMs" must be more than 0');
  let stopped = false;
  let timer = null;
  let current = Promise.resolve();
  let flushes = 0;

  const round = () => {
    timer = null;
    current = (async () => {
      try {
        await service.flush();
      } catch (error) {
        onError(error);
      }
      flushes += 1;
      if (!stopped) timer = clock.setTimeout(round, intervalMs);
    })();
  };
  round();

  return {
    /** How many flushes have finished. */
    get flushes() {
      return flushes;
    },
    /** Ends the loop and resolves when the flush that is under way, if any, has finished. */
    async stop() {
      stopped = true;
      if (timer !== null) {
        clock.clearTimeout(timer);
        timer = null;
      }
      await current;
    },
  };
}
