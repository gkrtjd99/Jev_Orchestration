// Event envelopes of the depot's event log.
//
// Scanners, dock gateways and the back office report what happened as events:
//
//   { id:     unique id of the event, chosen by the producer; a redelivery repeats it
//     stream: the thing the event is about, e.g. 'pallet:P-1042'
//     seq:    place of the event in its stream (1, 2, 3, ...), assigned by the producer
//     type:   what happened, e.g. 'pallet.received'
//     at:     when it happened, an ISO 8601 instant
//     data:   payload of that type, plain JSON data }
//
// normalizeEvent() checks an incoming event and returns the envelope the log works with. The payloads of
// the pallet events are checked here as well, so that projections can rely on their shape. Events of other
// types pass with any plain object as payload.
import { ValidationError } from '../util/errors.mjs';

const fail = (message) => { throw new ValidationError('INVALID_EVENT', message); };

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const isName = (value) => typeof value === 'string' && value.trim() !== '' && value === value.trim();
const isCount = (value, min) => Number.isSafeInteger(value) && value >= min;

function requireNames(type, data, fields) {
  for (const field of fields) if (!isName(data[field])) fail(`${type}: "${field}" must be a non-empty string`);
}

/** Payload checks per event type. Each throws INVALID_EVENT when the payload is not usable. */
const PAYLOADS = {
  // A pallet arrives and is put into a bay. `lines` says what is on it: one line per SKU.
  'pallet.received'(data) {
    requireNames('pallet.received', data, ['pallet', 'bay']);
    if (!Array.isArray(data.lines) || data.lines.length === 0) fail('pallet.received: "lines" must be a non-empty list');
    const seen = new Set();
    for (const line of data.lines) {
      if (!isPlainObject(line) || !isName(line.sku) || !isCount(line.units, 1)) fail('pallet.received: a line needs a sku and a positive whole number of units');
      if (seen.has(line.sku)) fail(`pallet.received: sku ${line.sku} is listed twice`);
      seen.add(line.sku);
    }
  },
  // The pallet is put into another bay.
  'pallet.moved'(data) {
    requireNames('pallet.moved', data, ['pallet', 'bay']);
  },
  // Units of one SKU are taken off the pallet.
  'pallet.picked'(data) {
    requireNames('pallet.picked', data, ['pallet', 'sku']);
    if (!isCount(data.units, 1)) fail('pallet.picked: "units" must be a positive whole number');
  },
  // A stock count found a different number of units of one SKU on the pallet; `units` is the counted number.
  'pallet.adjusted'(data) {
    requireNames('pallet.adjusted', data, ['pallet', 'sku']);
    if (!isCount(data.units, 0)) fail('pallet.adjusted: "units" must be a whole number, zero or more');
  },
  // The pallet leaves the depot.
  'pallet.shipped'(data) {
    requireNames('pallet.shipped', data, ['pallet']);
  },
};

/** The event types whose payload is checked. */
export const KNOWN_TYPES = Object.freeze(Object.keys(PAYLOADS));

/**
 * Checks an incoming event and returns its envelope: { id, stream, seq, type, at, data }.
 * `at` comes back as a normalized UTC instant. Throws ValidationError INVALID_EVENT.
 */
export function normalizeEvent(input) {
  if (!isPlainObject(input)) fail('an event must be an object');
  const { id, stream, seq, type, at } = input;
  if (!isName(id)) fail('"id" must be a non-empty string');
  if (!isName(stream)) fail('"stream" must be a non-empty string');
  if (!isCount(seq, 1)) fail('"seq" must be a whole number, 1 or more');
  if (!isName(type)) fail('"type" must be a non-empty string');
  const instant = typeof at === 'string' ? Date.parse(at) : Number.NaN;
  if (Number.isNaN(instant)) fail('"at" must be an ISO 8601 instant');
  const data = input.data === undefined ? {} : input.data;
  if (!isPlainObject(data)) fail('"data" must be an object');
  PAYLOADS[type]?.(data);
  return { id, stream, seq, type, at: new Date(instant).toISOString(), data: { ...data } };
}
