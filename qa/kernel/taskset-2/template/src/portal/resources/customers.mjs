// Customers: the shippers whose freight passes through the depots.
import { ConflictError, NotFoundError } from '../errors.mjs';
import { cleanCode, cleanEnum, cleanTag, cleanTags, cleanText, expectFields, readVersion } from '../fields.mjs';
import { readIdempotencyKey } from '../idempotency.mjs';
import { isFinal, step } from '../lifecycle.mjs';
import { page, readQuery } from '../listing.mjs';
import { diff, view } from '../records.mjs';
import { assertUnused } from '../references.mjs';

const KIND = 'customer';
const ACCOUNT = /^[A-Z0-9]{6,10}$/;
export const SEGMENTS = Object.freeze(['retail', 'industrial', 'forwarder']);
const FIELDS = ['name', 'account', 'segment', 'tags'];
const SORTABLE = ['id', 'createdAt', 'updatedAt', 'name', 'account'];
const FILTERS = ['segment', 'status', 'tag'];
/** Where live records point at a customer: [collection, field]. */
const DEPENDENTS = [['contracts', 'customerId'], ['contacts', 'customerId']];
const TRANSITIONS = Object.freeze({
  active: { hold: 'onHold', close: 'closed' },
  onHold: { release: 'active', close: 'closed' },
  closed: {},
});
export const STATUSES = Object.freeze(Object.keys(TRANSITIONS));
const INITIAL = 'active';

function readFields(input, partial) {
  expectFields(input, FIELDS);
  const fields = {};
  if (!partial || 'name' in input) fields.name = cleanText(input.name, 'INVALID_NAME');
  if (!partial || 'account' in input) fields.account = cleanCode(input.account, ACCOUNT, 'INVALID_ACCOUNT');
  if (!partial || 'segment' in input) fields.segment = cleanEnum(input.segment, SEGMENTS, 'INVALID_SEGMENT');
  if (!partial || 'tags' in input) fields.tags = cleanTags(input.tags ?? [], 'INVALID_TAGS');
  return fields;
}

export function createCustomers(ctx) {
  const rows = ctx.store.customers;

  function live(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt !== null) throw new NotFoundError('NOT_FOUND');
    return row;
  }

  const accountTaken = (account, exceptId) => [...rows.values()]
    .some((row) => row.deletedAt === null && row.account === account && row.id !== exceptId);

  /** Adds a customer. A call repeated with the same options.idempotencyKey returns the customer made the first time. */
  function create(actor, input, options) {
    ctx.access.require(actor, 'customers:write');
    const fields = readFields(input, false);
    const key = readIdempotencyKey(options);
    const earlier = ctx.idempotency.find(KIND, actor.id, key, fields);
    if (earlier !== null) return view(rows.get(earlier));
    if (accountTaken(fields.account, null)) throw new ConflictError('DUPLICATE');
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
    ctx.events.publish({ topic: 'customer.created', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** One customer. A removed one only with options.includeDeleted. */
  function get(actor, id, options = {}) {
    ctx.access.require(actor, 'customers:read');
    const row = rows.get(id);
    if (!row || (row.deletedAt !== null && options.includeDeleted !== true)) throw new NotFoundError('NOT_FOUND');
    return view(row);
  }

  /** Changes the given fields of a customer that is still at expectedVersion. */
  function update(actor, id, expectedVersion, patch) {
    ctx.access.require(actor, 'customers:write');
    const version = readVersion(expectedVersion);
    const fields = readFields(patch, true);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    if (isFinal(TRANSITIONS, row.status)) throw new ConflictError('READ_ONLY');
    const next = { ...row, ...fields };
    const changes = diff(FIELDS, row, next);
    if (Object.keys(changes).length === 0) return view(row);
    if (accountTaken(next.account, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, fields, { version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'update', kind: KIND, id: row.id, version: row.version, changes,
    });
    ctx.events.publish({ topic: 'customer.updated', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Takes a customer out of use. It stays on record and can be restored. */
  function remove(actor, id, expectedVersion) {
    ctx.access.require(actor, 'customers:delete');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    assertUnused(ctx, DEPENDENTS, row.id);
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: at, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'remove', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'customer.removed', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Brings a removed customer back. */
  function restore(actor, id, expectedVersion) {
    ctx.access.require(actor, 'customers:delete');
    const version = readVersion(expectedVersion);
    const row = rows.get(id);
    if (!row) throw new NotFoundError('NOT_FOUND');
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    if (row.deletedAt === null) throw new ConflictError('NOT_DELETED');
    if (accountTaken(row.account, row.id)) throw new ConflictError('DUPLICATE');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: null, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'restore', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'customer.restored', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** A page of customers: { items, total, nextCursor }. */
  function list(actor, query = {}) {
    ctx.access.require(actor, 'customers:read');
    const { filters, includeDeleted, ...paging } = readQuery(query, { sortable: SORTABLE, filters: FILTERS });
    const segment = 'segment' in filters ? cleanEnum(filters.segment, SEGMENTS, 'INVALID_FILTER') : null;
    const status = 'status' in filters ? cleanEnum(filters.status, STATUSES, 'INVALID_FILTER') : null;
    const tag = 'tag' in filters ? cleanTag(filters.tag, 'INVALID_FILTER') : null;
    const matches = (row) => (includeDeleted || row.deletedAt === null)
      && (segment === null || row.segment === segment)
      && (status === null || row.status === status)
      && (tag === null || row.tags.includes(tag));
    return page([...rows.values()].filter(matches), paging);
  }

  function move(actor, id, expectedVersion, action, topic) {
    ctx.access.require(actor, 'customers:write');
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

  /** Puts an active customer on hold, for example while an invoice is disputed. */
  const hold = (actor, id, expectedVersion) => move(actor, id, expectedVersion, 'hold', 'customer.held');

  /** Ends a hold. */
  const release = (actor, id, expectedVersion) => move(actor, id, expectedVersion, 'release', 'customer.released');

  /** Closes the account for good. */
  const close = (actor, id, expectedVersion) => move(actor, id, expectedVersion, 'close', 'customer.closed');

  return Object.freeze({ create, get, update, remove, restore, list, hold, release, close });
}
