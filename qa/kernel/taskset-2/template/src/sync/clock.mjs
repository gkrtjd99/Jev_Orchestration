// Time, as the sync subsystem sees it.
//
// Nothing in src/sync/ reads the system time or sets a timer on its own. Whatever needs the time or has to
// wait takes a clock:
//
//   clock.now()                  -> the current time in milliseconds
//   clock.setTimeout(fn, ms)     -> calls fn once, ms milliseconds from now; returns a handle
//   clock.clearTimeout(handle)   -> the timer of that handle will not fire
//
// The handle is whatever the clock hands out; pass it back to clearTimeout and do nothing else with it.

/** The real thing. */
export const systemClock = Object.freeze({
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle),
});

const settled = () => new Promise((resolve) => { setImmediate(resolve); });

/**
 * A clock that only moves when it is told to, for tests.
 *
 *   const clock = createManualClock();
 *   await clock.advance(250);      // fires the timers that fall due within the next 250 ms
 *
 * advance() fires every timer at its own time, in the order the timers fall due (timers for the same instant
 * in the order they were set), and lets pending promise callbacks run after each of them, so code that
 * awaits something a timer resolved has run before the next timer fires.
 */
export function createManualClock(start = 0) {
  let now = start;
  let counter = 0;
  const timers = new Map();

  const nextDue = (limit) => {
    let first = null;
    for (const timer of timers.values()) {
      if (timer.at > limit) continue;
      if (first === null || timer.at < first.at || (timer.at === first.at && timer.order < first.order)) first = timer;
    }
    return first;
  };

  return {
    now: () => now,
    setTimeout(fn, ms = 0) {
      counter += 1;
      const handle = Object.freeze({ timer: counter });
      timers.set(handle, { handle, fn, at: now + Math.max(0, Number(ms) || 0), order: counter });
      return handle;
    },
    clearTimeout(handle) {
      timers.delete(handle);
    },
    /** How many timers are set and have not fired. */
    get pending() {
      return timers.size;
    },
    async advance(ms) {
      const target = now + Math.max(0, ms);
      await settled();
      for (let timer = nextDue(target); timer !== null; timer = nextDue(target)) {
        timers.delete(timer.handle);
        now = Math.max(now, timer.at);
        timer.fn();
        await settled();
      }
      now = target;
    },
  };
}
