// Scopes say where something is. A scope is a path of segments from the outside in:
//   'depot'                 the whole depot
//   'depot/north'           its north hall
//   'depot/north/dock-3'    one dock of that hall
// A grant made at a scope reaches that scope and everything inside it. A grant may also be made at '*',
// which is everywhere. Requests always name a real scope, never '*'.
import { ValidationError } from '../util/errors.mjs';

const SEGMENT = /^[a-z0-9][a-z0-9-]*$/;
export const EVERYWHERE = '*';

function invalid(text) {
  return new ValidationError('INVALID_SCOPE', `Not a scope: ${String(text)}`);
}

/**
 * The segments of a scope. '*' has no segments and is only accepted with `allowEverywhere`.
 * ValidationError INVALID_SCOPE for anything that is not a scope.
 */
export function parseScope(text, { allowEverywhere = false } = {}) {
  if (typeof text !== 'string' || text === '') throw invalid(text);
  if (text === EVERYWHERE) {
    if (!allowEverywhere) throw invalid(text);
    return [];
  }
  const segments = text.split('/');
  if (!segments.every((segment) => SEGMENT.test(segment))) throw invalid(text);
  return segments;
}

/** True when a grant made at `outer` reaches `inner` (both as segments): the same scope or one inside it. */
export function scopeCovers(outer, inner) {
  if (outer.length > inner.length) return false;
  return outer.every((segment, index) => segment === inner[index]);
}

/** How far in a scope is: the number of its segments. '*' is 0. */
export const scopeDepth = (segments) => segments.length;
