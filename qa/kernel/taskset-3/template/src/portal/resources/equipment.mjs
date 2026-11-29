// Equipment: the forklifts, scanners and scales a depot owns.
import { ConflictError, NotFoundError } from '../errors.mjs';
import { cleanCode, cleanEnum, cleanId, cleanOptionalId, expectFields, readVersion } from '../fields.mjs';
import { readIdempotencyKey } from '../idempotency.mjs';
import { isFinal, step } from '../lifecycle.mjs';
import { page, readQuery } from '../listing.mjs';
import { diff, view } from '../records.mjs';
import { assertLive } from '../references.mjs';

const KIND = 'equipment';
const SERIAL = /^[A-Z0-9]{6,14}$/;
export const EQUIPMENT_TYPES = Object.freeze(['forklift', 'palletJack', 'scanner', 'scale']);
const FIELDS = ['serial', 'depotId', 'zoneId', 'type'];
const SORTABLE = ['id', 'createdAt', 'updatedAt', 'serial'];
const FILTERS = ['depotId', 'zoneId', 'type', 'status'];
const TRANSITIONS = Object.freeze({
  inService: { ground: 'maintenance', scrap: 'scrapped' },
  maintenance: { clear: 'inService', scrap: 'scrapped' },
  scrapped: {},
});
export const STATUSES = Object.freeze(Object.keys(TRANSITIONS));
const INITIAL = 'inService';

function readFields(input, partial) {
  expectFields(input, FIELDS);
  const fields = {};
  if (!partial || 'serial' in input) fields.serial = cleanCode(input.serial, SERIAL, 'INVALID_SERIAL');
  if (!partial || 'depotId' in input) fields.depotId = cleanId(input.depotId, 'INVALID_DEPOT_ID');
  if (!partial || 'zoneId' in input) fields.zoneId = cleanOptionalId(input.zoneId, 'INVALID_ZONE_ID');
  if (!partial || 'type' in input) fields.type = cleanEnum(input.type, EQUIPMENT_TYPES, 'INVALID_TYPE');
  return fields;
}

export function createEquipment(ctx) {
  const rows = ctx.store.equipment;

  function live(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt !== null) throw new NotFoundError('NOT_FOUND');
    return row;
  }

  const serialTaken = (serial, exceptId) => [...rows.values()]
    .some((row) => row.deletedAt === null && row.serial === serial && row.id !== exceptId);

  function checkReferences(candidate) {
    assertLive(ctx, 'depots', candidate.depotId);
    if (candidate.zoneId !== null) {
      // A zone has to be one of the depot the equipment belongs to.
      const zone = assertLive(ctx, 'zones', candidate.zoneId);
      if (zone.depotId !== candidate.depotId) throw new ConflictError('REFERENCE_MISMATCH');
    }
  }

  /** Adds a piece of equipment. A call repeated with the same options.idempotencyKey returns the piece of equipment made the first time. */
  function create(actor, input, options) {
    ctx.access.require(actor, 'equipment:write');
    const fields = readFields(input, false);
    const key = readIdempotencyKey(options);
    const earlier = ctx.idempotency.find(KIND, actor.id, key, fields);
    if (earlier !== null) return view(rows.get(earlier));
    checkReferences(fields);
    if (serialTaken(fields.serial, null)) throw new ConflictError('DUPLICATE');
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
    ctx.events.publish({ topic: 'equipment.created', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** One piece of equipment. A removed one only with options.includeDeleted. */
  function get(actor, id, options = {}) {
    ctx.access.require(actor, 'equipment:read');
    const row = rows.get(id);
    if (!row || (row.deletedAt !== null && options.includeDeleted !== true)) throw new NotFoundError('NOT_FOUND');
    return view(row);
  }

  /** Changes the given fields of a piece of equipment that is still at expectedVersion. */
  function update(actor, id, expectedVersion, patch) {
    ctx.access.require(actor, 'equipment:write');
    const version = readVersion(expectedVersion);
    const fields = readFields(patch, true);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    if (isFinal(TRANSITIONS, row.status)) throw new ConflictError('READ_ONLY');
    const next = { ...row, ...fields };
    const changes = diff(FIELDS, row, next);
    if (Object.keys(changes).length === 0) return view(row);
    checkReferences(next);
    if (serialTaken(next.serial, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, fields, { version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'update', kind: KIND, id: row.id, version: row.version, changes,
    });
    ctx.events.publish({ topic: 'equipment.updated', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Takes a piece of equipment out of use. It stays on record and can be restored. */
  function remove(actor, id, expectedVersion) {
    ctx.access.require(actor, 'equipment:delete');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: at, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'remove', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'equipment.removed', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Brings a removed piece of equipment back. */
  function restore(actor, id, expectedVersion) {
    ctx.access.require(actor, 'equipment:delete');
    const version = readVersion(expectedVersion);
    const row = rows.get(id);
    if (!row) throw new NotFoundError('NOT_FOUND');
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    if (row.deletedAt === null) throw new ConflictError('NOT_DELETED');
    checkReferences(row);
    if (serialTaken(row.serial, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: null, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'restore', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'equipment.restored', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** A page of equipment: { items, total, nextCursor }. */
  function list(actor, query = {}) {
    ctx.access.require(actor, 'equipment:read');
    const { filters, includeDeleted, ...paging } = readQuery(query, { sortable: SORTABLE, filters: FILTERS });
    const depotId = 'depotId' in filters ? cleanId(filters.depotId, 'INVALID_FILTER') : null;
    const zoneId = 'zoneId' in filters ? cleanId(filters.zoneId, 'INVALID_FILTER') : null;
    const type = 'type' in filters ? cleanEnum(filters.type, EQUIPMENT_TYPES, 'INVALID_FILTER') : null;
    const status = 'status' in filters ? cleanEnum(filters.status, STATUSES, 'INVALID_FILTER') : null;
    const matches = (row) => (includeDeleted || row.deletedAt === null)
      && (depotId === null || row.depotId === depotId)
      && (zoneId === null || row.zoneId === zoneId)
      && (type === null || row.type === type)
      && (status === null || row.status === status);
    return page([...rows.values()].filter(matches), paging);
  }

  function move(actor, id, expectedVersion, action, topic) {
    ctx.access.require(actor, 'equipment:write');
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

  /** Takes equipment out of service for maintenance. */
  const ground = (actor, id, expectedVersion) => move(actor, id, expectedVersion, 'ground', 'equipment.grounded');

  /** Returns equipment from maintenance. */
  const clear = (actor, id, expectedVersion) => move(actor, id, expectedVersion, 'clear', 'equipment.cleared');

  /** Writes equipment off. */
  const scrap = (actor, id, expectedVersion) => move(actor, id, expectedVersion, 'scrap', 'equipment.scrapped');

  return Object.freeze({ create, get, update, remove, restore, list, ground, clear, scrap });
}
