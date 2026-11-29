// Depots: the sites the company runs.
import { ConflictError, NotFoundError } from '../errors.mjs';
import { cleanCode, cleanNotes, cleanText, expectFields, readVersion } from '../fields.mjs';
import { readIdempotencyKey } from '../idempotency.mjs';
import { page, readQuery } from '../listing.mjs';
import { diff, view } from '../records.mjs';
import { assertUnused } from '../references.mjs';

const KIND = 'depot';
const CODE = /^[A-Z]{3}[0-9]{2}$/;
const FIELDS = ['name', 'code', 'city', 'notes'];
const SORTABLE = ['id', 'createdAt', 'updatedAt', 'name', 'code'];
const FILTERS = [];
/** Where live records point at a depot: [collection, field]. */
const DEPENDENTS = [['zones', 'depotId'], ['gates', 'depotId'], ['vehicles', 'depotId'], ['closures', 'depotId'], ['equipment', 'depotId']];

function readFields(input, partial) {
  expectFields(input, FIELDS);
  const fields = {};
  if (!partial || 'name' in input) fields.name = cleanText(input.name, 'INVALID_NAME');
  if (!partial || 'code' in input) fields.code = cleanCode(input.code, CODE, 'INVALID_CODE');
  if (!partial || 'city' in input) fields.city = cleanText(input.city, 'INVALID_CITY', { max: 80 });
  if (!partial || 'notes' in input) fields.notes = cleanNotes(input.notes, 'INVALID_NOTES');
  return fields;
}

export function createDepots(ctx) {
  const rows = ctx.store.depots;

  function live(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt !== null) throw new NotFoundError('NOT_FOUND');
    return row;
  }

  const codeTaken = (code, exceptId) => [...rows.values()]
    .some((row) => row.deletedAt === null && row.code === code && row.id !== exceptId);

  /** Adds a depot. A call repeated with the same options.idempotencyKey returns the depot made the first time. */
  function create(actor, input, options) {
    ctx.access.require(actor, 'depots:write');
    const fields = readFields(input, false);
    const key = readIdempotencyKey(options);
    const earlier = ctx.idempotency.find(KIND, actor.id, key, fields);
    if (earlier !== null) return view(rows.get(earlier));
    if (codeTaken(fields.code, null)) throw new ConflictError('DUPLICATE');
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
    ctx.events.publish({ topic: 'depot.created', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** One depot. A removed one only with options.includeDeleted. */
  function get(actor, id, options = {}) {
    ctx.access.require(actor, 'depots:read');
    const row = rows.get(id);
    if (!row || (row.deletedAt !== null && options.includeDeleted !== true)) throw new NotFoundError('NOT_FOUND');
    return view(row);
  }

  /** Changes the given fields of a depot that is still at expectedVersion. */
  function update(actor, id, expectedVersion, patch) {
    ctx.access.require(actor, 'depots:write');
    const version = readVersion(expectedVersion);
    const fields = readFields(patch, true);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const next = { ...row, ...fields };
    const changes = diff(FIELDS, row, next);
    if (Object.keys(changes).length === 0) return view(row);
    if (codeTaken(next.code, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, fields, { version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'update', kind: KIND, id: row.id, version: row.version, changes,
    });
    ctx.events.publish({ topic: 'depot.updated', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Takes a depot out of use. It stays on record and can be restored. */
  function remove(actor, id, expectedVersion) {
    ctx.access.require(actor, 'depots:delete');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    assertUnused(ctx, DEPENDENTS, row.id);
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: at, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'remove', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'depot.removed', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Brings a removed depot back. */
  function restore(actor, id, expectedVersion) {
    ctx.access.require(actor, 'depots:delete');
    const version = readVersion(expectedVersion);
    const row = rows.get(id);
    if (!row) throw new NotFoundError('NOT_FOUND');
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    if (row.deletedAt === null) throw new ConflictError('NOT_DELETED');
    if (codeTaken(row.code, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: null, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'restore', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'depot.restored', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** A page of depots: { items, total, nextCursor }. */
  function list(actor, query = {}) {
    ctx.access.require(actor, 'depots:read');
    const { filters, includeDeleted, ...paging } = readQuery(query, { sortable: SORTABLE, filters: FILTERS });
    return page([...rows.values()].filter((row) => includeDeleted || row.deletedAt === null), paging);
  }

  return Object.freeze({ create, get, update, remove, restore, list });
}
