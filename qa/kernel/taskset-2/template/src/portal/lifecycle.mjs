// Status tables: { status: { action: next status } }. A status without actions is final.
import { ConflictError } from './errors.mjs';

/** The status an action leads to from `status`; ConflictError ILLEGAL_TRANSITION when the table has no such move. */
export function step(transitions, status, action) {
  const to = transitions[status]?.[action];
  if (to === undefined) throw new ConflictError('ILLEGAL_TRANSITION');
  return to;
}

export const isFinal = (transitions, status) => Object.keys(transitions[status] ?? {}).length === 0;
