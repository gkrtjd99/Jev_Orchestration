// Drivers: the people a carrier sends to the gate.
import { ConflictError, NotFoundError } from '../errors.mjs';
import { cleanCode, cleanEnum, cleanId, cleanNotes, cleanText, expectFields, readVersion } from '../fields.mjs';
import { readIdempotencyKey } from '../idempotency.mjs';
import { isFinal, step } from '../lifecycle.mjs';
import { page, readQuery } from '../listing.mjs';
import { diff, view } from '../records.mjs';
import { assertLive } from '../references.mjs';

const KIND = 'driver';
const LICENCE = /^[A-Z0-9]{5,12}$/;
const FIELDS = ['name', 'licence', 'carrierId', 'notes'];
const SORTABLE = ['id', 'createdAt', 'updatedAt', 'name', 'licence'];
const FILTERS = ['carrierId', 'status'];
const TRANSITIONS = Object.freeze({
  active: { suspend: 'suspended', retire: 'retired' },
  suspended: { reinstate: 'active', retire: 'retired' },
  retired: {},
});
export const STATUSES = Object.freeze(Object.keys(TRANSITIONS));
const INITIAL = 'active';

function readFields(input, partial) {
  expectFields(input, FIELDS);
  const fields = {};
  if (!partial || 'name' in input) fields.name = cleanText(input.name, 'INVALID_NAME');
  if (!partial || 'licence' in input) fields.licence = cleanCode(input.licence, LICENCE, 'INVALID_LICENCE');
  if (!partial || 'carrierId' in input) fields.carrierId = cleanId(input.carrierId, 'INVALID_CARRIER_ID');
  if (!partial || 'notes' in input) fields.notes = cleanNotes(input.notes, 'INVALID_NOTES');
  return fields;
}

export function createDrivers(ctx) {
  const rows = ctx.store.drivers;

  function live(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt !== null) throw new NotFoundError('NOT_FOUND');
    return row;
  }

  const licenceTaken = (licence, exceptId) => [...rows.values()]
    .some((row) => row.deletedAt === null && row.licence === licence && row.id !== exceptId);

  function checkReferences(candidate) {
    assertLive(ctx, 'carriers', candidate.carrierId);
  }

  /** Adds a driver. A call repeated with the same options.idempotencyKey returns the driver made the first time. */
  function create(actor, input, options) {
    ctx.access.require(actor, 'drivers:write');
    const fields = readFields(input, false);
    const key = readIdempotencyKey(options);
    const earlier = ctx.idempotency.find(KIND, actor.id, key, fields);
    if (earlier !== null) return view(rows.get(earlier));
    checkReferences(fields);
    if (licenceTaken(fields.licence, null)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    const row = {
      id: ctx.ids.next(KIND), version: 1, createdAt: at, createdBy: actor.id, updatedAt: at, updatedBy: actor.id, deletedAt: null,
      status: INITIAL, ...fields,
    };
    rows.set(row.id, row);
    ctx.idempotency.remember(KIND, actor.id, key, fields, row.id);
    ctx.audit.record({
      at, actorId: actor.id, action: 'create', kind: KIND, id: row.id, version: row.version, changes: diff(FIELDS, null, row),
    });
    ctx.events.publish({ topic: 'driver.created', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** One driver. A removed one only with options.includeDeleted. */
  function get(actor, id, options = {}) {
    ctx.access.require(actor, 'drivers:read');
    const row = rows.get(id);
    if (!row || (row.deletedAt !== null && options.includeDeleted !== true)) throw new NotFoundError('NOT_FOUND');
    return view(row);
  }

  /** Changes the given fields of a driver that is still at expectedVersion. */
  function update(actor, id, expectedVersion, patch) {
    ctx.access.require(actor, 'drivers:write');
    const version = readVersion(expectedVersion);
    const fields = readFields(patch, true);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    if (isFinal(TRANSITIONS, row.status)) throw new ConflictError('READ_ONLY');
    const next = { ...row, ...fields };
    const changes = diff(FIELDS, row, next);
    if (Object.keys(changes).length === 0) return view(row);
    checkReferences(next);
    if (licenceTaken(next.licence, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, fields, { version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'update', kind: KIND, id: row.id, version: row.version, changes,
    });
    ctx.events.publish({ topic: 'driver.updated', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Takes a driver out of use. It stays on record and can be restored. */
  function remove(actor, id, expectedVersion) {
    ctx.access.require(actor, 'drivers:delete');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: at, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'remove', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'driver.removed', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Brings a removed driver back. */
  function restore(actor, id, expectedVersion) {
    ctx.access.require(actor, 'drivers:delete');
    const version = readVersion(expectedVersion);
    const row = rows.get(id);
    if (!row) throw new NotFoundError('NOT_FOUND');
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    if (row.deletedAt === null) throw new ConflictError('NOT_DELETED');
    checkReferences(row);
    if (licenceTaken(row.licence, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: null, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'restore', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'driver.restored', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** A page of drivers: { items, total, nextCursor }. */
  function list(actor, query = {}) {
    ctx.access.require(actor, 'drivers:read');
    const { filters, includeDeleted, ...paging } = readQuery(query, { sortable: SORTABLE, filters: FILTERS });
    const carrierId = 'carrierId' in filters ? cleanId(filters.carrierId, 'INVALID_FILTER') : null;
    const status = 'status' in filters ? cleanEnum(filters.status, STATUSES, 'INVALID_FILTER') : null;
    const matches = (row) => (includeDeleted || row.deletedAt === null)
      && (carrierId === null || row.carrierId === carrierId)
      && (status === null || row.status === status);
    return page([...rows.values()].filter(matches), paging);
  }

  function move(actor, id, expectedVersion, action, topic) {
    ctx.access.require(actor, 'drivers:write');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const from = row.status;
    const to = step(TRANSITIONS, from, action);
    const at = ctx.clock.now();
    Object.assign(row, { status: to, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action, kind: KIND, id: row.id, version: row.version, changes: { status: { from, to } },
    });
    ctx.events.publish({ topic, at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Bars an active driver from the gate until further notice. */
  const suspend = (actor, id, expectedVersion) => move(actor, id, expectedVersion, 'suspend', 'driver.suspended');

  /** Lifts a suspension. */
  const reinstate = (actor, id, expectedVersion) => move(actor, id, expectedVersion, 'reinstate', 'driver.reinstated');

  /** Marks a driver as no longer driving for the carrier. */
  const retire = (actor, id, expectedVersion) => move(actor, id, expectedVersion, 'retire', 'driver.retired');

  return Object.freeze({ create, get, update, remove, restore, list, suspend, reinstate, retire });
}
