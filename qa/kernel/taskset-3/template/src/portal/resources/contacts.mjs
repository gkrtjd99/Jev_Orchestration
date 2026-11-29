// Contacts: the people to call at a carrier or a customer.
import { ConflictError, NotFoundError } from '../errors.mjs';
import {
  cleanEmail, cleanEnum, cleanId, cleanNotes, cleanOptionalId, cleanTag, cleanTags, cleanText, expectFields,
  readVersion,
} from '../fields.mjs';
import { readIdempotencyKey } from '../idempotency.mjs';
import { page, readQuery } from '../listing.mjs';
import { diff, view } from '../records.mjs';
import { assertLive } from '../references.mjs';

const KIND = 'contact';
export const CONTACT_ROLES = Object.freeze(['operations', 'billing', 'sales']);
const FIELDS = ['name', 'email', 'carrierId', 'customerId', 'role', 'tags', 'notes'];
const SORTABLE = ['id', 'createdAt', 'updatedAt', 'name'];
const FILTERS = ['carrierId', 'customerId', 'role', 'tag'];

function readFields(input, partial) {
  expectFields(input, FIELDS);
  const fields = {};
  if (!partial || 'name' in input) fields.name = cleanText(input.name, 'INVALID_NAME');
  if (!partial || 'email' in input) fields.email = cleanEmail(input.email, 'INVALID_EMAIL');
  if (!partial || 'carrierId' in input) fields.carrierId = cleanOptionalId(input.carrierId, 'INVALID_CARRIER_ID');
  if (!partial || 'customerId' in input) fields.customerId = cleanOptionalId(input.customerId, 'INVALID_CUSTOMER_ID');
  if (!partial || 'role' in input) fields.role = cleanEnum(input.role, CONTACT_ROLES, 'INVALID_ROLE');
  if (!partial || 'tags' in input) fields.tags = cleanTags(input.tags ?? [], 'INVALID_TAGS');
  if (!partial || 'notes' in input) fields.notes = cleanNotes(input.notes, 'INVALID_NOTES');
  return fields;
}

export function createContacts(ctx) {
  const rows = ctx.store.contacts;

  function live(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt !== null) throw new NotFoundError('NOT_FOUND');
    return row;
  }

  function checkReferences(candidate) {
    if (candidate.carrierId !== null) assertLive(ctx, 'carriers', candidate.carrierId);
    if (candidate.customerId !== null) assertLive(ctx, 'customers', candidate.customerId);
  }

  /** Adds a contact. A call repeated with the same options.idempotencyKey returns the contact made the first time. */
  function create(actor, input, options) {
    ctx.access.require(actor, 'contacts:write');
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
    ctx.events.publish({ topic: 'contact.created', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** One contact. A removed one only with options.includeDeleted. */
  function get(actor, id, options = {}) {
    ctx.access.require(actor, 'contacts:read');
    const row = rows.get(id);
    if (!row || (row.deletedAt !== null && options.includeDeleted !== true)) throw new NotFoundError('NOT_FOUND');
    return view(row);
  }

  /** Changes the given fields of a contact that is still at expectedVersion. */
  function update(actor, id, expectedVersion, patch) {
    ctx.access.require(actor, 'contacts:write');
    const version = readVersion(expectedVersion);
    const fields = readFields(patch, true);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const next = { ...row, ...fields };
    const changes = diff(FIELDS, row, next);
    if (Object.keys(changes).length === 0) return view(row);
    checkReferences(next);
    const at = ctx.clock.now();
    Object.assign(row, fields, { version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'update', kind: KIND, id: row.id, version: row.version, changes,
    });
    ctx.events.publish({ topic: 'contact.updated', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Takes a contact out of use. It stays on record and can be restored. */
  function remove(actor, id, expectedVersion) {
    ctx.access.require(actor, 'contacts:delete');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: at, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'remove', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'contact.removed', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Brings a removed contact back. */
  function restore(actor, id, expectedVersion) {
    ctx.access.require(actor, 'contacts:delete');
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
    ctx.events.publish({ topic: 'contact.restored', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** A page of contacts: { items, total, nextCursor }. */
  function list(actor, query = {}) {
    ctx.access.require(actor, 'contacts:read');
    const { filters, includeDeleted, ...paging } = readQuery(query, { sortable: SORTABLE, filters: FILTERS });
    const carrierId = 'carrierId' in filters ? cleanId(filters.carrierId, 'INVALID_FILTER') : null;
    const customerId = 'customerId' in filters ? cleanId(filters.customerId, 'INVALID_FILTER') : null;
    const role = 'role' in filters ? cleanEnum(filters.role, CONTACT_ROLES, 'INVALID_FILTER') : null;
    const tag = 'tag' in filters ? cleanTag(filters.tag, 'INVALID_FILTER') : null;
    const matches = (row) => (includeDeleted || row.deletedAt === null)
      && (carrierId === null || row.carrierId === carrierId)
      && (customerId === null || row.customerId === customerId)
      && (role === null || row.role === role)
      && (tag === null || row.tags.includes(tag));
    return page([...rows.values()].filter(matches), paging);
  }

  return Object.freeze({ create, get, update, remove, restore, list });
}
