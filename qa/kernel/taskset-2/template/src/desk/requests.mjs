// Requests that arrive twice.
//
// The terminals repeat a request when the answer did not get through. A caller that wants this to be
// safe names the request (requestId). The desk keeps the result of every named request that went
// through; when the same request comes again it gets that result back, marked replayed, and nothing is
// done a second time, whatever has happened to the parcels in between. A name stands for one request:
// the same name with a different command, operator or arguments is a mistake of the caller.
//
// Only what went through is kept. A request that was declined, or that failed, can be sent again under
// the same name once the obstacle is gone. A dry run does nothing, so it neither looks for the name nor
// keeps it.
import { ConflictError } from '../util/errors.mjs';
import { copyOf } from './outcome.mjs';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

const fingerprint = (command, operator, request) => JSON.stringify([command, operator.id, canonical(request)]);

/**
 * The kept result of a named request, as a copy with `replayed: true`, or null when the desk has not
 * seen the name (or the request has no name).
 *
 * @param {object} desk
 * @param {string | null} requestId
 * @param {string} command
 * @param {{ id: string }} operator
 * @param {object} request the arguments of the command as they were read, the note included
 * @throws {ConflictError} REQUEST_ID_REUSED when the name was used for a different request
 */
export function recall(desk, requestId, command, operator, request) {
  if (requestId === null) return null;
  const kept = desk.requests.get(requestId);
  if (!kept) return null;
  if (kept.fingerprint !== fingerprint(command, operator, request)) {
    throw new ConflictError('REQUEST_ID_REUSED', `request id ${requestId} was used for a different request`);
  }
  return copyOf(kept.result, { replayed: true });
}

/**
 * Keeps the result of a named request that went through. Does nothing for a request without a name.
 *
 * @param {object} desk
 * @param {string | null} requestId
 * @param {string} command
 * @param {{ id: string }} operator
 * @param {object} request the same object that was passed to recall
 * @param {object} result
 */
export function remember(desk, requestId, command, operator, request, result) {
  if (requestId === null) return;
  desk.requests.set(requestId, { fingerprint: fingerprint(command, operator, request), result });
}
