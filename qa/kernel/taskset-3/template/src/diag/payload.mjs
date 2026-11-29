// Payloads (what carriers and scanners send us) for logs and incident reports.
import { inspect } from 'node:util';
import { ValidationError } from '../util/errors.mjs';
import { renderOptions } from './options.mjs';
import { profile } from './profiles.mjs';

const isCount = (value) => Number.isInteger(value) && value >= 0;

/**
 * A short preview of a payload: at most `limits.items` entries per list, set or map (default 10),
 * `limits.chars` characters per text (default 60) and `limits.depth` levels (default 2).
 *
 *   payloadPreview({ scans: [1, 2, 3, 4] }, { items: 2 })   -> '{ scans: [ 1, 2, ... 2 more items ] }'
 *
 * Throws ValidationError BAD_LIMIT when a limit is not a whole number of at least 0, or when
 * `limits` has a key other than items, chars and depth.
 */
export function payloadPreview(payload, limits = {}) {
  if (limits === null || typeof limits !== 'object') throw new ValidationError('BAD_LIMIT', 'Limits are given as a record');
  const { items = 10, chars = 60, depth = 2, ...unknown } = limits;
  if (Object.keys(unknown).length > 0 || !isCount(items) || !isCount(chars) || !isCount(depth)) {
    throw new ValidationError('BAD_LIMIT', 'A limit is a whole number of at least 0');
  }
  return inspect(payload, renderOptions({ maxArrayLength: items, maxStringLength: chars, depth }));
}

/** A payload in full for an incident report ('dump' profile: everything, hidden parts included). */
export function payloadDump(payload) {
  return inspect(payload, profile('dump'));
}

/** A payload as it is sent on to another system ('wire' profile: no value renders itself). */
export function payloadWire(payload) {
  return inspect(payload, profile('wire'));
}
