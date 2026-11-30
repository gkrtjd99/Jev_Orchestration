// Gates: where vehicles enter and leave a depot.
import { ConflictError, NotFoundError } from '../errors.mjs';
import { cleanEnum, cleanId, cleanTag, cleanTags, cleanText, expectFields, readVersion } from '../fields.mjs';
import { readIdempotencyKey } from '../idempotency.mjs';
import { page, readQuery } from '../listing.mjs';
import { diff, view } from '../records.mjs';
import { assertLive, assertUnused } from '../references.mjs';

const KIND = 'gate';
export const DIRECTIONS = Object.freeze(['inbound', 'outbound', 'both']);
const FIELDS = ['name', 'depotId', 'direction', 'tags'];
const SORTABLE = ['id', 'createdAt', 'updatedAt', 'name'];
const FILTERS = ['depotId', 'direction', 'tag'];
/** Where live records point at a gate: [collection, field]. */
const DEPENDENTS = [['closures', 'gateId']];
/** Those of them that have to be of the same depot as the gate. */
const SAME_DEPOT = [['closures', 'gateId']];

function readFields(input, partial) {
  expectFields(input, FIELDS);
  const fields = {};
  if (!partial || 'name' in input) fields.name = cleanText(input.name, 'INVALID_NAME', { max: 60 });
  if (!partial || 'depotId' in input) fields.depotId = cleanId(input.depotId, 'INVALID_DEPOT_ID');
  if (!partial || 'direction' in input) fields.direction = cleanEnum(input.direction, DIRECTIONS, 'INVALID_DIRECTION');
  if (!partial || 'tags' in input) fields.tags = cleanTags(input.tags ?? [], 'INVALID_TAGS');
  return fields;
}

export function createGates(ctx) {
  const rows = ctx.store.gates;

  function live(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt !== null) throw new NotFoundError('NOT_FOUND');
    return row;
  }

  function checkReferences(candidate) {
    assertLive(ctx, 'depots', candidate.depotId);
  }

  /** Adds a gate. A call repeated with the same options.idempotencyKey returns the gate made the first time. */
  function create(actor, input, options) {
    ctx.access.require(actor, 'gates:write');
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
    ctx.events.publish({ topic: 'gate.created', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** One gate. A removed one only with options.includeDeleted. */
  function get(actor, id, options = {}) {
    ctx.access.require(actor, 'gates:read');
    const row = rows.get(id);
    if (!row || (row.deletedAt !== null && options.includeDeleted !== true)) throw new NotFoundError('NOT_FOUND');
    return view(row);
  }

  /** Changes the given fields of a gate that is still at expectedVersion. */
  function update(actor, id, expectedVersion, patch) {
    ctx.access.require(actor, 'gates:write');
    const version = readVersion(expectedVersion);
    const fields = readFields(patch, true);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const next = { ...row, ...fields };
    const changes = diff(FIELDS, row, next);
    if (Object.keys(changes).length === 0) return view(row);
    // A closure of the gate would be left behind in the old depot.
    if ('depotId' in changes) assertUnused(ctx, SAME_DEPOT, row.id);
    checkReferences(next);
    const at = ctx.clock.now();
    Object.assign(row, fields, { version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'update', kind: KIND, id: row.id, version: row.version, changes,
    });
    ctx.events.publish({ topic: 'gate.updated', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Takes a gate out of use. It stays on record and can be restored. */
  function remove(actor, id, expectedVersion) {
    ctx.access.require(actor, 'gates:delete');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    assertUnused(ctx, DEPENDENTS, row.id);
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: at, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'remove', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'gate.removed', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Brings a removed gate back. */
  function restore(actor, id, expectedVersion) {
    ctx.access.require(actor, 'gates:delete');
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
    ctx.events.publish({ topic: 'gate.restored', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** A page of gates: { items, total, nextCursor }. */
  function list(actor, query = {}) {
    ctx.access.require(actor, 'gates:read');
    const { filters, includeDeleted, ...paging } = readQuery(query, { sortable: SORTABLE, filters: FILTERS });
    const depotId = 'depotId' in filters ? cleanId(filters.depotId, 'INVALID_FILTER') : null;
    const direction = 'direction' in filters ? cleanEnum(filters.direction, DIRECTIONS, 'INVALID_FILTER') : null;
    const tag = 'tag' in filters ? cleanTag(filters.tag, 'INVALID_FILTER') : null;
    const matches = (row) => (includeDeleted || row.deletedAt === null)
      && (depotId === null || row.depotId === depotId)
      && (direction === null || row.direction === direction)
      && (tag === null || row.tags.includes(tag));
    return page([...rows.values()].filter(matches), paging);
  }

  return Object.freeze({ create, get, update, remove, restore, list });
}
