// Rates: what a contract charges per consignment, by mode of transport and period.
import { ConflictError, NotFoundError, ValidationError } from '../errors.mjs';
import {
  cleanDate, cleanEnum, cleanId, cleanInteger, cleanOptionalDate, expectFields, readVersion,
} from '../fields.mjs';
import { readIdempotencyKey } from '../idempotency.mjs';
import { page, readQuery } from '../listing.mjs';
import { diff, view } from '../records.mjs';
import { assertLive } from '../references.mjs';

const KIND = 'rate';
export const MODES = Object.freeze(['road', 'rail', 'sea']);
export const CURRENCIES = Object.freeze(['EUR', 'USD', 'KRW']);
const FIELDS = ['contractId', 'mode', 'validFrom', 'validTo', 'amountMinor', 'currency'];
const SORTABLE = ['id', 'createdAt', 'updatedAt', 'validFrom'];
const FILTERS = ['contractId', 'mode', 'currency', 'activeOn'];

function readFields(input, partial) {
  expectFields(input, FIELDS);
  const fields = {};
  if (!partial || 'contractId' in input) fields.contractId = cleanId(input.contractId, 'INVALID_CONTRACT_ID');
  if (!partial || 'mode' in input) fields.mode = cleanEnum(input.mode, MODES, 'INVALID_MODE');
  if (!partial || 'validFrom' in input) fields.validFrom = cleanDate(input.validFrom, 'INVALID_VALID_FROM');
  if (!partial || 'validTo' in input) fields.validTo = cleanOptionalDate(input.validTo, 'INVALID_VALID_TO');
  if (!partial || 'amountMinor' in input) fields.amountMinor = cleanInteger(input.amountMinor, 'INVALID_AMOUNT_MINOR', { min: 0, max: 100000000 });
  if (!partial || 'currency' in input) fields.currency = cleanEnum(input.currency, CURRENCIES, 'INVALID_CURRENCY');
  return fields;
}

function checkPeriod({ validFrom, validTo }) {
  if (validTo !== null && validTo < validFrom) throw new ValidationError('INVALID_PERIOD');
}

export function createRates(ctx) {
  const rows = ctx.store.rates;

  function live(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt !== null) throw new NotFoundError('NOT_FOUND');
    return row;
  }

  function checkReferences(candidate) {
    assertLive(ctx, 'contracts', candidate.contractId);
  }

  /** Adds a rate. A call repeated with the same options.idempotencyKey returns the rate made the first time. */
  function create(actor, input, options) {
    ctx.access.require(actor, 'rates:write');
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
    ctx.events.publish({ topic: 'rate.created', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** One rate. A removed one only with options.includeDeleted. */
  function get(actor, id, options = {}) {
    ctx.access.require(actor, 'rates:read');
    const row = rows.get(id);
    if (!row || (row.deletedAt !== null && options.includeDeleted !== true)) throw new NotFoundError('NOT_FOUND');
    return view(row);
  }

  /** Changes the given fields of a rate that is still at expectedVersion. */
  function update(actor, id, expectedVersion, patch) {
    ctx.access.require(actor, 'rates:write');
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
    ctx.events.publish({ topic: 'rate.updated', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Takes a rate out of use. It stays on record and can be restored. */
  function remove(actor, id, expectedVersion) {
    ctx.access.require(actor, 'rates:delete');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: at, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'remove', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'rate.removed', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Brings a removed rate back. */
  function restore(actor, id, expectedVersion) {
    ctx.access.require(actor, 'rates:delete');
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
    ctx.events.publish({ topic: 'rate.restored', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** A page of rates: { items, total, nextCursor }. */
  function list(actor, query = {}) {
    ctx.access.require(actor, 'rates:read');
    const { filters, includeDeleted, ...paging } = readQuery(query, { sortable: SORTABLE, filters: FILTERS });
    const contractId = 'contractId' in filters ? cleanId(filters.contractId, 'INVALID_FILTER') : null;
    const mode = 'mode' in filters ? cleanEnum(filters.mode, MODES, 'INVALID_FILTER') : null;
    const currency = 'currency' in filters ? cleanEnum(filters.currency, CURRENCIES, 'INVALID_FILTER') : null;
    const activeOn = 'activeOn' in filters ? cleanDate(filters.activeOn, 'INVALID_FILTER') : null;
    const matches = (row) => (includeDeleted || row.deletedAt === null)
      && (contractId === null || row.contractId === contractId)
      && (mode === null || row.mode === mode)
      && (currency === null || row.currency === currency)
      && (activeOn === null || (row.validFrom <= activeOn && (row.validTo === null || activeOn <= row.validTo)));
    return page([...rows.values()].filter(matches), paging);
  }

  /** The live rates of a contract for a mode of transport that apply on a day, the most recent one first. */
  function applicable(actor, contractId, mode, on) {
    ctx.access.require(actor, 'rates:read');
    const wantedContract = cleanId(contractId, 'INVALID_CONTRACT_ID');
    const wantedMode = cleanEnum(mode, MODES, 'INVALID_MODE');
    const day = cleanDate(on, 'INVALID_DATE');
    return [...rows.values()]
      .filter((row) => row.deletedAt === null && row.contractId === wantedContract && row.mode === wantedMode)
      .filter((row) => row.validFrom <= day && (row.validTo === null || day <= row.validTo))
      .sort((a, b) => (a.validFrom < b.validFrom ? 1 : a.validFrom > b.validFrom ? -1 : a.id < b.id ? -1 : 1))
      .map(view);
  }

  return Object.freeze({ create, get, update, remove, restore, list, applicable });
}
