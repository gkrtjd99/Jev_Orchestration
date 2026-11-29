// Carriers: the haulage companies that collect from and deliver to the depots.
import { ConflictError, NotFoundError } from '../errors.mjs';
import { cleanCode, cleanNotes, cleanTag, cleanTags, cleanText, expectFields, readVersion } from '../fields.mjs';
import { readIdempotencyKey } from '../idempotency.mjs';
import { page, readQuery } from '../listing.mjs';
import { diff, view } from '../records.mjs';
import { assertUnused } from '../references.mjs';

const KIND = 'carrier';
const SCAC = /^[A-Z]{2,4}$/;
const FIELDS = ['name', 'scac', 'tags', 'notes'];
const SORTABLE = ['id', 'createdAt', 'updatedAt', 'name', 'scac'];
const FILTERS = ['tag'];
/** Where live records point at a carrier: [collection, field]. */
const DEPENDENTS = [['drivers', 'carrierId'], ['vehicles', 'carrierId'], ['contracts', 'carrierId'], ['contacts', 'carrierId'], ['certificates', 'carrierId']];

function readFields(input, partial) {
  expectFields(input, FIELDS);
  const fields = {};
  if (!partial || 'name' in input) fields.name = cleanText(input.name, 'INVALID_NAME');
  if (!partial || 'scac' in input) fields.scac = cleanCode(input.scac, SCAC, 'INVALID_SCAC');
  if (!partial || 'tags' in input) fields.tags = cleanTags(input.tags ?? [], 'INVALID_TAGS');
  if (!partial || 'notes' in input) fields.notes = cleanNotes(input.notes, 'INVALID_NOTES');
  return fields;
}

export function createCarriers(ctx) {
  const rows = ctx.store.carriers;

  function live(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt !== null) throw new NotFoundError('NOT_FOUND');
    return row;
  }

  const scacTaken = (scac, exceptId) => [...rows.values()]
    .some((row) => row.deletedAt === null && row.scac === scac && row.id !== exceptId);

  /** Adds a carrier. A call repeated with the same options.idempotencyKey returns the carrier made the first time. */
  function create(actor, input, options) {
    ctx.access.require(actor, 'carriers:write');
    const fields = readFields(input, false);
    const key = readIdempotencyKey(options);
    const earlier = ctx.idempotency.find(KIND, actor.id, key, fields);
    if (earlier !== null) return view(rows.get(earlier));
    if (scacTaken(fields.scac, null)) throw new ConflictError('DUPLICATE');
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
    ctx.events.publish({ topic: 'carrier.created', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** One carrier. A removed one only with options.includeDeleted. */
  function get(actor, id, options = {}) {
    ctx.access.require(actor, 'carriers:read');
    const row = rows.get(id);
    if (!row || (row.deletedAt !== null && options.includeDeleted !== true)) throw new NotFoundError('NOT_FOUND');
    return view(row);
  }

  /** Changes the given fields of a carrier that is still at expectedVersion. */
  function update(actor, id, expectedVersion, patch) {
    ctx.access.require(actor, 'carriers:write');
    const version = readVersion(expectedVersion);
    const fields = readFields(patch, true);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const next = { ...row, ...fields };
    const changes = diff(FIELDS, row, next);
    if (Object.keys(changes).length === 0) return view(row);
    if (scacTaken(next.scac, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, fields, { version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'update', kind: KIND, id: row.id, version: row.version, changes,
    });
    ctx.events.publish({ topic: 'carrier.updated', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Takes a carrier out of use. It stays on record and can be restored. */
  function remove(actor, id, expectedVersion) {
    ctx.access.require(actor, 'carriers:delete');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    assertUnused(ctx, DEPENDENTS, row.id);
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: at, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'remove', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'carrier.removed', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Brings a removed carrier back. */
  function restore(actor, id, expectedVersion) {
    ctx.access.require(actor, 'carriers:delete');
    const version = readVersion(expectedVersion);
    const row = rows.get(id);
    if (!row) throw new NotFoundError('NOT_FOUND');
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    if (row.deletedAt === null) throw new ConflictError('NOT_DELETED');
    if (scacTaken(row.scac, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: null, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'restore', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'carrier.restored', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** A page of carriers: { items, total, nextCursor }. */
  function list(actor, query = {}) {
    ctx.access.require(actor, 'carriers:read');
    const { filters, includeDeleted, ...paging } = readQuery(query, { sortable: SORTABLE, filters: FILTERS });
    const tag = 'tag' in filters ? cleanTag(filters.tag, 'INVALID_FILTER') : null;
    const matches = (row) => (includeDeleted || row.deletedAt === null)
      && (tag === null || row.tags.includes(tag));
    return page([...rows.values()].filter(matches), paging);
  }

  return Object.freeze({ create, get, update, remove, restore, list });
}
