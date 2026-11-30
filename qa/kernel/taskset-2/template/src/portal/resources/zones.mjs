// Zones: the storage areas a depot is divided into.
import { ConflictError, NotFoundError } from '../errors.mjs';
import { cleanEnum, cleanId, cleanInteger, cleanText, expectFields, readVersion } from '../fields.mjs';
import { readIdempotencyKey } from '../idempotency.mjs';
import { page, readQuery } from '../listing.mjs';
import { diff, view } from '../records.mjs';
import { assertLive, assertUnused } from '../references.mjs';

const KIND = 'zone';
export const ZONE_KINDS = Object.freeze(['ambient', 'chilled', 'frozen', 'hazmat']);
const FIELDS = ['name', 'depotId', 'kind', 'capacity'];
const SORTABLE = ['id', 'createdAt', 'updatedAt', 'name'];
const FILTERS = ['depotId', 'kind'];
/** Where live records point at a zone: [collection, field]. */
const DEPENDENTS = [['equipment', 'zoneId']];
/** Those of them that have to be of the same depot as the zone. */
const SAME_DEPOT = [['equipment', 'zoneId']];

function readFields(input, partial) {
  expectFields(input, FIELDS);
  const fields = {};
  if (!partial || 'name' in input) fields.name = cleanText(input.name, 'INVALID_NAME', { max: 60 });
  if (!partial || 'depotId' in input) fields.depotId = cleanId(input.depotId, 'INVALID_DEPOT_ID');
  if (!partial || 'kind' in input) fields.kind = cleanEnum(input.kind, ZONE_KINDS, 'INVALID_KIND');
  if (!partial || 'capacity' in input) fields.capacity = cleanInteger(input.capacity, 'INVALID_CAPACITY', { min: 1, max: 10000 });
  return fields;
}

export function createZones(ctx) {
  const rows = ctx.store.zones;

  function live(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt !== null) throw new NotFoundError('NOT_FOUND');
    return row;
  }

  function checkReferences(candidate) {
    assertLive(ctx, 'depots', candidate.depotId);
  }

  /** Adds a zone. A call repeated with the same options.idempotencyKey returns the zone made the first time. */
  function create(actor, input, options) {
    ctx.access.require(actor, 'zones:write');
    const fields = readFields(input, false);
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
    ctx.events.publish({ topic: 'zone.created', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** One zone. A removed one only with options.includeDeleted. */
  function get(actor, id, options = {}) {
    ctx.access.require(actor, 'zones:read');
    const row = rows.get(id);
    if (!row || (row.deletedAt !== null && options.includeDeleted !== true)) throw new NotFoundError('NOT_FOUND');
    return view(row);
  }

  /** Changes the given fields of a zone that is still at expectedVersion. */
  function update(actor, id, expectedVersion, patch) {
    ctx.access.require(actor, 'zones:write');
    const version = readVersion(expectedVersion);
    const fields = readFields(patch, true);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const next = { ...row, ...fields };
    const changes = diff(FIELDS, row, next);
    if (Object.keys(changes).length === 0) return view(row);
    // Equipment standing in the zone would be left behind in the old depot.
    if ('depotId' in changes) assertUnused(ctx, SAME_DEPOT, row.id);
    checkReferences(next);
    const at = ctx.clock.now();
    Object.assign(row, fields, { version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'update', kind: KIND, id: row.id, version: row.version, changes,
    });
    ctx.events.publish({ topic: 'zone.updated', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Takes a zone out of use. It stays on record and can be restored. */
  function remove(actor, id, expectedVersion) {
    ctx.access.require(actor, 'zones:delete');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    assertUnused(ctx, DEPENDENTS, row.id);
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: at, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'remove', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'zone.removed', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Brings a removed zone back. */
  function restore(actor, id, expectedVersion) {
    ctx.access.require(actor, 'zones:delete');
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
    ctx.events.publish({ topic: 'zone.restored', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** A page of zones: { items, total, nextCursor }. */
  function list(actor, query = {}) {
    ctx.access.require(actor, 'zones:read');
    const { filters, includeDeleted, ...paging } = readQuery(query, { sortable: SORTABLE, filters: FILTERS });
    const depotId = 'depotId' in filters ? cleanId(filters.depotId, 'INVALID_FILTER') : null;
    const kind = 'kind' in filters ? cleanEnum(filters.kind, ZONE_KINDS, 'INVALID_FILTER') : null;
    const matches = (row) => (includeDeleted || row.deletedAt === null)
      && (depotId === null || row.depotId === depotId)
      && (kind === null || row.kind === kind);
    return page([...rows.values()].filter(matches), paging);
  }

  return Object.freeze({ create, get, update, remove, restore, list });
}
