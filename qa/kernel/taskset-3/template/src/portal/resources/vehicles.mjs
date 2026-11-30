// Vehicles: the trucks, vans and trailers a carrier brings to the depots.
import { ConflictError, NotFoundError } from '../errors.mjs';
import {
  cleanCode, cleanEnum, cleanId, cleanOptionalId, cleanTag, cleanTags, expectFields, readVersion,
} from '../fields.mjs';
import { readIdempotencyKey } from '../idempotency.mjs';
import { page, readQuery } from '../listing.mjs';
import { diff, view } from '../records.mjs';
import { assertLive } from '../references.mjs';

const KIND = 'vehicle';
const PLATE = /^[A-Z0-9-]{4,10}$/;
export const VEHICLE_TYPES = Object.freeze(['van', 'rigid', 'tractor', 'trailer']);
const FIELDS = ['plate', 'carrierId', 'depotId', 'type', 'tags'];
const SORTABLE = ['id', 'createdAt', 'updatedAt', 'plate'];
const FILTERS = ['carrierId', 'depotId', 'type', 'tag'];

function readFields(input, partial) {
  expectFields(input, FIELDS);
  const fields = {};
  if (!partial || 'plate' in input) fields.plate = cleanCode(input.plate, PLATE, 'INVALID_PLATE');
  if (!partial || 'carrierId' in input) fields.carrierId = cleanId(input.carrierId, 'INVALID_CARRIER_ID');
  if (!partial || 'depotId' in input) fields.depotId = cleanOptionalId(input.depotId, 'INVALID_DEPOT_ID');
  if (!partial || 'type' in input) fields.type = cleanEnum(input.type, VEHICLE_TYPES, 'INVALID_TYPE');
  if (!partial || 'tags' in input) fields.tags = cleanTags(input.tags ?? [], 'INVALID_TAGS');
  return fields;
}

export function createVehicles(ctx) {
  const rows = ctx.store.vehicles;

  function live(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt !== null) throw new NotFoundError('NOT_FOUND');
    return row;
  }

  const plateTaken = (plate, exceptId) => [...rows.values()]
    .some((row) => row.deletedAt === null && row.plate === plate && row.id !== exceptId);

  function checkReferences(candidate) {
    assertLive(ctx, 'carriers', candidate.carrierId);
    if (candidate.depotId !== null) assertLive(ctx, 'depots', candidate.depotId);
  }

  /** Adds a vehicle. A call repeated with the same options.idempotencyKey returns the vehicle made the first time. */
  function create(actor, input, options) {
    ctx.access.require(actor, 'vehicles:write');
    const fields = readFields(input, false);
    const key = readIdempotencyKey(options);
    const earlier = ctx.idempotency.find(KIND, actor.id, key, fields);
    if (earlier !== null) return view(rows.get(earlier));
    checkReferences(fields);
    if (plateTaken(fields.plate, null)) throw new ConflictError('DUPLICATE');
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
    ctx.events.publish({ topic: 'vehicle.created', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** One vehicle. A removed one only with options.includeDeleted. */
  function get(actor, id, options = {}) {
    ctx.access.require(actor, 'vehicles:read');
    const row = rows.get(id);
    if (!row || (row.deletedAt !== null && options.includeDeleted !== true)) throw new NotFoundError('NOT_FOUND');
    return view(row);
  }

  /** Changes the given fields of a vehicle that is still at expectedVersion. */
  function update(actor, id, expectedVersion, patch) {
    ctx.access.require(actor, 'vehicles:write');
    const version = readVersion(expectedVersion);
    const fields = readFields(patch, true);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const next = { ...row, ...fields };
    const changes = diff(FIELDS, row, next);
    if (Object.keys(changes).length === 0) return view(row);
    checkReferences(next);
    if (plateTaken(next.plate, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, fields, { version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'update', kind: KIND, id: row.id, version: row.version, changes,
    });
    ctx.events.publish({ topic: 'vehicle.updated', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Takes a vehicle out of use. It stays on record and can be restored. */
  function remove(actor, id, expectedVersion) {
    ctx.access.require(actor, 'vehicles:delete');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: at, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'remove', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'vehicle.removed', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Brings a removed vehicle back. */
  function restore(actor, id, expectedVersion) {
    ctx.access.require(actor, 'vehicles:delete');
    const version = readVersion(expectedVersion);
    const row = rows.get(id);
    if (!row) throw new NotFoundError('NOT_FOUND');
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    if (row.deletedAt === null) throw new ConflictError('NOT_DELETED');
    checkReferences(row);
    if (plateTaken(row.plate, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: null, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'restore', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'vehicle.restored', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** A page of vehicles: { items, total, nextCursor }. */
  function list(actor, query = {}) {
    ctx.access.require(actor, 'vehicles:read');
    const { filters, includeDeleted, ...paging } = readQuery(query, { sortable: SORTABLE, filters: FILTERS });
    const carrierId = 'carrierId' in filters ? cleanId(filters.carrierId, 'INVALID_FILTER') : null;
    const depotId = 'depotId' in filters ? cleanId(filters.depotId, 'INVALID_FILTER') : null;
    const type = 'type' in filters ? cleanEnum(filters.type, VEHICLE_TYPES, 'INVALID_FILTER') : null;
    const tag = 'tag' in filters ? cleanTag(filters.tag, 'INVALID_FILTER') : null;
    const matches = (row) => (includeDeleted || row.deletedAt === null)
      && (carrierId === null || row.carrierId === carrierId)
      && (depotId === null || row.depotId === depotId)
      && (type === null || row.type === type)
      && (tag === null || row.tags.includes(tag));
    return page([...rows.values()].filter(matches), paging);
  }

  return Object.freeze({ create, get, update, remove, restore, list });
}
