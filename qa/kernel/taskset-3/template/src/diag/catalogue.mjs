// The message catalogue: the wording of the notices the back office shows and logs, by code.
import { format } from 'node:util';
import { NotFoundError, ValidationError } from '../util/errors.mjs';

const CATALOGUE = Object.freeze({
  DOCK_BUSY: 'dock %s is busy until %s (%d pallets waiting)',
  DOCK_CLOSED: '%cdock %s%c is closed',
  WEIGHT_MISMATCH: 'declared %f kg, weighed %f kg, %i%% over',
  SCAN_RATE: '%d%% of %d scans matched',
  PAYLOAD_REJECTED: 'payload rejected by %s: %j',
  RECORD_CHANGED: 'record %s changed to %O',
  HANDLER_FAILED: 'handler %s failed with %o',
  SHIFT_DONE: 'shift complete: 100%% of pallets placed',
  TRANSFER: '%s -> %s: %i pallets, %f kg, ref %s',
});

/** The codes of the catalogue. */
export const catalogueCodes = () => Object.keys(CATALOGUE);

/**
 * The notice with the given code, filled with values (see message.mjs for the placeholders).
 *
 *   notice('DOCK_BUSY', 'D7', '14:30', 3)   -> 'dock D7 is busy until 14:30 (3 pallets waiting)'
 *
 * Throws ValidationError BAD_CODE when the code is not text, NotFoundError UNKNOWN_NOTICE.
 */
export function notice(code, ...values) {
  if (typeof code !== 'string') throw new ValidationError('BAD_CODE', 'A notice code is text');
  if (!Object.hasOwn(CATALOGUE, code)) throw new NotFoundError('UNKNOWN_NOTICE', 'No such notice');
  return format(CATALOGUE[code], ...values);
}
