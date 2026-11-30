// Contracts: the agreements under which a carrier moves a customer's freight.
import { ConflictError, NotFoundError, ValidationError } from '../errors.mjs';
import {
  cleanCode, cleanDate, cleanId, cleanNotes, cleanOptionalDate, expectFields, readVersion,
} from '../fields.mjs';
import { readIdempotencyKey } from '../idempotency.mjs';
import { page, readQuery } from '../listing.mjs';
import { diff, view } from '../records.mjs';
import { assertLive, assertUnused } from '../references.mjs';

const KIND = 'contract';
const NUMBER = /^C[0-9]{4,8}$/;
const FIELDS = ['number', 'customerId', 'carrierId', 'validFrom', 'validTo', 'notes'];
const SORTABLE = ['id', 'createdAt', 'updatedAt', 'number', 'validFrom'];
const FILTERS = ['customerId', 'carrierId', 'activeOn'];
/** Where live records point at a contract: [collection, field]. */
const DEPENDENTS = [['rates', 'contractId']];

function readFields(input, partial) {
  expectFields(input, FIELDS);
  const fields = {};
  if (!partial || 'number' in input) fields.number = cleanCode(input.number, NUMBER, 'INVALID_NUMBER');
  if (!partial || 'customerId' in input) fields.customerId = cleanId(input.customerId, 'INVALID_CUSTOMER_ID');
  if (!partial || 'carrierId' in input) fields.carrierId = cleanId(input.carrierId, 'INVALID_CARRIER_ID');
  if (!partial || 'validFrom' in input) fields.validFrom = cleanDate(input.validFrom, 'INVALID_VALID_FROM');
  if (!partial || 'validTo' in input) fields.validTo = cleanOptionalDate(input.validTo, 'INVALID_VALID_TO');
  if (!partial || 'notes' in input) fields.notes = cleanNotes(input.notes, 'INVALID_NOTES');
  return fields;
}

function checkPeriod({ validFrom, validTo }) {
  if (validTo !== null && validTo < validFrom) throw new ValidationError('INVALID_PERIOD');
}

export function createContracts(ctx) {
  const rows = ctx.store.contracts;

  function live(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt !== null) throw new NotFoundError('NOT_FOUND');
    return row;
  }

  const numberTaken = (number, exceptId) => [...rows.values()]
    .some((row) => row.deletedAt === null && row.number === number && row.id !== exceptId);

  function checkReferences(candidate) {
    assertLive(ctx, 'customers', candidate.customerId);
    assertLive(ctx, 'carriers', candidate.carrierId);
  }

  /** Adds a contract. A call repeated with the same options.idempotencyKey returns the contract made the first time. */
  function create(actor, input, options) {
    ctx.access.require(actor, 'contracts:write');
    const fields = readFields(input, false);
    checkPeriod(fields);
    const key = readIdempotencyKey(options);
    const earlier = ctx.idempotency.find(KIND, actor.id, key, fields);
    if (earlier !== null) return view(rows.get(earlier));
    checkReferences(fields);
    if (numberTaken(fields.number, null)) throw new ConflictError('DUPLICATE');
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
    ctx.events.publish({ topic: 'contract.created', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** One contract. A removed one only with options.includeDeleted. */
  function get(actor, id, options = {}) {
    ctx.access.require(actor, 'contracts:read');
    const row = rows.get(id);
    if (!row || (row.deletedAt !== null && options.includeDeleted !== true)) throw new NotFoundError('NOT_FOUND');
    return view(row);
  }

  /** Changes the given fields of a contract that is still at expectedVersion. */
  function update(actor, id, expectedVersion, patch) {
    ctx.access.require(actor, 'contracts:write');
    const version = readVersion(expectedVersion);
    const fields = readFields(patch, true);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const next = { ...row, ...fields };
    checkPeriod(next);
    const changes = diff(FIELDS, row, next);
    if (Object.keys(changes).length === 0) return view(row);
    checkReferences(next);
    if (numberTaken(next.number, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, fields, { version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'update', kind: KIND, id: row.id, version: row.version, changes,
    });
    ctx.events.publish({ topic: 'contract.updated', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Takes a contract out of use. It stays on record and can be restored. */
  function remove(actor, id, expectedVersion) {
    ctx.access.require(actor, 'contracts:delete');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    assertUnused(ctx, DEPENDENTS, row.id);
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: at, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'remove', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'contract.removed', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Brings a removed contract back. */
  function restore(actor, id, expectedVersion) {
    ctx.access.require(actor, 'contracts:delete');
    const version = readVersion(expectedVersion);
    const row = rows.get(id);
    if (!row) throw new NotFoundError('NOT_FOUND');
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    if (row.deletedAt === null) throw new ConflictError('NOT_DELETED');
    checkReferences(row);
    if (numberTaken(row.number, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: null, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'restore', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'contract.restored', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** A page of contracts: { items, total, nextCursor }. */
  function list(actor, query = {}) {
    ctx.access.require(actor, 'contracts:read');
    const { filters, includeDeleted, ...paging } = readQuery(query, { sortable: SORTABLE, filters: FILTERS });
    const customerId = 'customerId' in filters ? cleanId(filters.customerId, 'INVALID_FILTER') : null;
    const carrierId = 'carrierId' in filters ? cleanId(filters.carrierId, 'INVALID_FILTER') : null;
    const activeOn = 'activeOn' in filters ? cleanDate(filters.activeOn, 'INVALID_FILTER') : null;
    const matches = (row) => (includeDeleted || row.deletedAt === null)
      && (customerId === null || row.customerId === customerId)
      && (carrierId === null || row.carrierId === carrierId)
      && (activeOn === null || (row.validFrom <= activeOn && (row.validTo === null || activeOn <= row.validTo)));
    return page([...rows.values()].filter(matches), paging);
  }

  return Object.freeze({ create, get, update, remove, restore, list });
}
