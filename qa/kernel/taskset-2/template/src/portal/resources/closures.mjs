// Closures: the days a depot does not take freight (stocktaking, works, local holidays).
import { ConflictError, NotFoundError, ValidationError } from '../errors.mjs';
import {
  cleanDate, cleanId, cleanNotes, cleanOptionalDate, cleanOptionalId, expectFields, readVersion,
} from '../fields.mjs';
import { readIdempotencyKey } from '../idempotency.mjs';
import { page, readQuery } from '../listing.mjs';
import { diff, view } from '../records.mjs';
import { assertLive } from '../references.mjs';

const KIND = 'closure';
const FIELDS = ['depotId', 'gateId', 'validFrom', 'validTo', 'notes'];
const SORTABLE = ['id', 'createdAt', 'updatedAt', 'validFrom'];
const FILTERS = ['depotId', 'gateId', 'activeOn'];

function readFields(input, partial) {
  expectFields(input, FIELDS);
  const fields = {};
  if (!partial || 'depotId' in input) fields.depotId = cleanId(input.depotId, 'INVALID_DEPOT_ID');
  if (!partial || 'gateId' in input) fields.gateId = cleanOptionalId(input.gateId, 'INVALID_GATE_ID');
  if (!partial || 'validFrom' in input) fields.validFrom = cleanDate(input.validFrom, 'INVALID_VALID_FROM');
  if (!partial || 'validTo' in input) fields.validTo = cleanOptionalDate(input.validTo, 'INVALID_VALID_TO');
  if (!partial || 'notes' in input) fields.notes = cleanNotes(input.notes, 'INVALID_NOTES');
  return fields;
}

function checkPeriod({ validFrom, validTo }) {
  if (validTo !== null && validTo < validFrom) throw new ValidationError('INVALID_PERIOD');
}

export function createClosures(ctx) {
  const rows = ctx.store.closures;

  function live(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt !== null) throw new NotFoundError('NOT_FOUND');
    return row;
  }

  function checkReferences(candidate) {
    assertLive(ctx, 'depots', candidate.depotId);
    if (candidate.gateId !== null) {
      // A closure of a single gate has to name a gate of the depot it is for.
      const gate = assertLive(ctx, 'gates', candidate.gateId);
      if (gate.depotId !== candidate.depotId) throw new ConflictError('REFERENCE_MISMATCH');
    }
  }

  /** Adds a closure. A call repeated with the same options.idempotencyKey returns the closure made the first time. */
  function create(actor, input, options) {
    ctx.access.require(actor, 'closures:write');
    const fields = readFields(input, false);
    checkPeriod(fields);
    const key = readIdempotencyKey(options);
    const earlier = ctx.idempotency.find(KIND, actor.id, key, fields);
    if (earlier !== null) return view(rows.get(earlier));
    checkReferences(fields);
    const at = ctx.clock.now();
    const row = {
      id: ctx.ids.next(KIND), version: 1, createdAt: at, createdBy: actor.id, updatedAt: at, updatedBy: actor.id, deletedAt: null,
      ...fields,
    };
    rows.set(row.id, row);
    ctx.idempotency.remember(KIND, actor.id, key, fields, row.id);
    ctx.audit.record({
      at, actorId: actor.id, action: 'create', kind: KIND, id: row.id, version: row.version, changes: diff(FIELDS, null, row),
    });
    ctx.events.publish({ topic: 'closure.created', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** One closure. A removed one only with options.includeDeleted. */
  function get(actor, id, options = {}) {
    ctx.access.require(actor, 'closures:read');
    const row = rows.get(id);
    if (!row || (row.deletedAt !== null && options.includeDeleted !== true)) throw new NotFoundError('NOT_FOUND');
    return view(row);
  }

  /** Changes the given fields of a closure that is still at expectedVersion. */
  function update(actor, id, expectedVersion, patch) {
    ctx.access.require(actor, 'closures:write');
    const version = readVersion(expectedVersion);
    const fields = readFields(patch, true);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const next = { ...row, ...fields };
    checkPeriod(next);
    const changes = diff(FIELDS, row, next);
    if (Object.keys(changes).length === 0) return view(row);
    checkReferences(next);
    const at = ctx.clock.now();
    Object.assign(row, fields, { version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'update', kind: KIND, id: row.id, version: row.version, changes,
    });
    ctx.events.publish({ topic: 'closure.updated', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Takes a closure out of use. It stays on record and can be restored. */
  function remove(actor, id, expectedVersion) {
    ctx.access.require(actor, 'closures:delete');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: at, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'remove', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'closure.removed', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Brings a removed closure back. */
  function restore(actor, id, expectedVersion) {
    ctx.access.require(actor, 'closures:delete');
    const version = readVersion(expectedVersion);
    const row = rows.get(id);
    if (!row) throw new NotFoundError('NOT_FOUND');
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    if (row.deletedAt === null) throw new ConflictError('NOT_DELETED');
    checkReferences(row);
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: null, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'restore', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'closure.restored', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** A page of closures: { items, total, nextCursor }. */
  function list(actor, query = {}) {
    ctx.access.require(actor, 'closures:read');
    const { filters, includeDeleted, ...paging } = readQuery(query, { sortable: SORTABLE, filters: FILTERS });
    const depotId = 'depotId' in filters ? cleanId(filters.depotId, 'INVALID_FILTER') : null;
    const gateId = 'gateId' in filters ? cleanId(filters.gateId, 'INVALID_FILTER') : null;
    const activeOn = 'activeOn' in filters ? cleanDate(filters.activeOn, 'INVALID_FILTER') : null;
    const matches = (row) => (includeDeleted || row.deletedAt === null)
      && (depotId === null || row.depotId === depotId)
      && (gateId === null || row.gateId === gateId)
      && (activeOn === null || (row.validFrom <= activeOn && (row.validTo === null || activeOn <= row.validTo)));
    return page([...rows.values()].filter(matches), paging);
  }

  /** Whether a depot as a whole is closed on a day. A closure of a single gate does not close the depot. */
  function closedOn(actor, depotId, on) {
    ctx.access.require(actor, 'closures:read');
    const depot = cleanId(depotId, 'INVALID_DEPOT_ID');
    const day = cleanDate(on, 'INVALID_DATE');
    return [...rows.values()].some((row) => row.deletedAt === null && row.depotId === depot && row.gateId === null
      && row.validFrom <= day && (row.validTo === null || day <= row.validTo));
  }

  return Object.freeze({ create, get, update, remove, restore, list, closedOn });
}
