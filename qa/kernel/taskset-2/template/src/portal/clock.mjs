// Clocks. The portal never asks the system for the time itself: it is handed a clock, which is any object
// with now() returning the current instant as an ISO-8601 string in UTC with milliseconds
// ("2026-03-02T08:00:00.000Z").

/** The real time. */
export const systemClock = () => ({ now: () => new Date().toISOString() });

/** A clock that stands still until it is moved. */
export function fixedClock(start) {
  let instant = Date.parse(start);
  if (Number.isNaN(instant)) throw new TypeError(`not an instant: ${start}`);
  return {
    now: () => new Date(instant).toISOString(),
    set(iso) { instant = Date.parse(iso); },
    advance(ms) { instant += ms; },
  };
}

/** A clock that moves on by `stepMs` every time it is read. */
export function steppingClock(start, stepMs = 1000) {
  let instant = Date.parse(start);
  if (Number.isNaN(instant)) throw new TypeError(`not an instant: ${start}`);
  return {
    now() {
      const iso = new Date(instant).toISOString();
      instant += stepMs;
      return iso;
    },
  };
}
