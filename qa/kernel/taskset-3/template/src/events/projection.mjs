// Projections: read models that are folded from the committed events of a log.
//
// A projection is described once and can then be run by any number of projectors:
//
//   defineProjection({
//     name:     'bay-stock',            identifies the projection, also in snapshots
//     version:  2,                      raise it when the shape of the state changes; older snapshots
//                                       are then refused
//     init:     () => state,            the state before the first event
//     handlers: { 'pallet.moved'(state, event) { ... } }
//   })
//
// A handler receives the current state and one committed event. It may change the state in place or return
// a new state. Events without a handler leave the state as it is.
import { ValidationError } from '../util/errors.mjs';

const invalid = (message) => new ValidationError('INVALID_PROJECTION', message);

/** Checks a projection description and returns the projection: { name, version, init, apply }. */
export function defineProjection({ name, version = 1, init, handlers } = {}) {
  if (typeof name !== 'string' || name === '') throw invalid('a projection needs a name');
  if (!Number.isSafeInteger(version) || version < 1) throw invalid(`${name}: "version" must be a whole number, 1 or more`);
  if (typeof init !== 'function') throw invalid(`${name}: "init" must be a function`);
  if (handlers === null || typeof handlers !== 'object') throw invalid(`${name}: "handlers" must be an object`);
  const table = new Map();
  for (const [type, handler] of Object.entries(handlers)) {
    if (typeof handler !== 'function') throw invalid(`${name}: the handler of ${type} must be a function`);
    table.set(type, handler);
  }
  return Object.freeze({
    name,
    version,
    init,
    /** Folds one committed event into the state and returns the state to carry on with. */
    apply(state, event) {
      const handler = table.get(event.type);
      if (!handler) return state;
      const next = handler(state, event);
      return next === undefined ? state : next;
    },
  });
}
