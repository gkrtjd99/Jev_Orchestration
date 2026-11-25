// Change events for whoever wants to follow along (search index, notifications, partner webhooks).
import { deepFreeze } from './records.mjs';

export function createEvents() {
  const listeners = new Set();
  return {
    /** Calls `listener(event)` for every event from now on. Returns a function that stops it. */
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('a listener is a function');
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** Hands { topic, at, actorId, record } to every listener. A listener that throws does not stop the others. */
    publish(event) {
      const frozen = deepFreeze(event);
      for (const listener of [...listeners]) {
        try { listener(frozen); } catch { /* a listener's failure is its own */ }
      }
    },
  };
}
