// Retried creations. A client that is not sure its request arrived sends it again with the same key.
import { ConflictError, ValidationError } from './errors.mjs';

const MAX_KEY_LENGTH = 64;

/** The idempotency key of a create call's options, or null when the caller sent none. */
export function readIdempotencyKey(options) {
  if (options === undefined || options === null) return null;
  if (typeof options !== 'object' || Array.isArray(options)) throw new ValidationError('INVALID_OPTIONS');
  const key = options.idempotencyKey;
  if (key === undefined) return null;
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH) throw new ValidationError('INVALID_IDEMPOTENCY_KEY');
  return key;
}

const fingerprint = (fields) => JSON.stringify(Object.keys(fields).sort().map((name) => [name, fields[name]]));

export function createIdempotency() {
  const seen = new Map();
  const slot = (kind, actorId, key) => JSON.stringify([kind, actorId, key]);
  return {
    /**
     * The id of the record this actor created earlier with this key, or null.
     * ConflictError IDEMPOTENCY_MISMATCH when the key was used for a different request.
     */
    find(kind, actorId, key, fields) {
      if (key === null) return null;
      const earlier = seen.get(slot(kind, actorId, key));
      if (earlier === undefined) return null;
      if (earlier.fingerprint !== fingerprint(fields)) throw new ConflictError('IDEMPOTENCY_MISMATCH');
      return earlier.id;
    },
    remember(kind, actorId, key, fields, id) {
      if (key !== null) seen.set(slot(kind, actorId, key), { fingerprint: fingerprint(fields), id });
    },
  };
}
