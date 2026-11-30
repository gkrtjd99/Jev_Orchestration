// Certificates: the proofs of insurance and licences a carrier has to keep current.
import { ConflictError, NotFoundError, ValidationError } from '../errors.mjs';
import {
  cleanDate, cleanEnum, cleanId, cleanNotes, cleanOptionalDate, cleanText, expectFields, readVersion,
} from '../fields.mjs';
import { readIdempotencyKey } from '../idempotency.mjs';
import { page, readQuery } from '../listing.mjs';
import { diff, view } from '../records.mjs';
import { assertLive } from '../references.mjs';

const KIND = 'certificate';
export const CERTIFICATE_TYPES = Object.freeze(['insurance', 'dangerousGoods', 'customs']);
const FIELDS = ['carrierId', 'type', 'issuer', 'validFrom', 'validTo', 'notes'];
const SORTABLE = ['id', 'createdAt', 'updatedAt', 'validFrom'];
const FILTERS = ['carrierId', 'type', 'activeOn'];

function readFields(input, partial) {
  expectFields(input, FIELDS);
  const fields = {};
  if (!partial || 'carrierId' in input) fields.carrierId = cleanId(input.carrierId, 'INVALID_CARRIER_ID');
  if (!partial || 'type' in input) fields.type = cleanEnum(input.type, CERTIFICATE_TYPES, 'INVALID_TYPE');
  if (!partial || 'issuer' in input) fields.issuer = cleanText(input.issuer, 'INVALID_ISSUER', { max: 80 });
  if (!partial || 'validFrom' in input) fields.validFrom = cleanDate(input.validFrom, 'INVALID_VALID_FROM');
  if (!partial || 'validTo' in input) fields.validTo = cleanOptionalDate(input.validTo, 'INVALID_VALID_TO');
  if (!partial || 'notes' in input) fields.notes = cleanNotes(input.notes, 'INVALID_NOTES');
  return fields;
}

function checkPeriod({ validFrom, validTo }) {
  if (validTo !== null && validTo < validFrom) throw new ValidationError('INVALID_PERIOD');
}

export function createCertificates(ctx) {
  const rows = ctx.store.certificates;

  function live(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt !== null) throw new NotFoundError('NOT_FOUND');
    return row;
  }

  function checkReferences(candidate) {
    assertLive(ctx, 'carriers', candidate.carrierId);
  }

  /** Adds a certificate. A call repeated with the same options.idempotencyKey returns the certificate made the first time. */
  function create(actor, input, options) {
    ctx.access.require(actor, 'certificates:write');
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
    ctx.events.publish({ topic: 'certificate.created', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** One certificate. A removed one only with options.includeDeleted. */
  function get(actor, id, options = {}) {
    ctx.access.require(actor, 'certificates:read');
    const row = rows.get(id);
    if (!row || (row.deletedAt !== null && options.includeDeleted !== true)) throw new NotFoundError('NOT_FOUND');
    return view(row);
  }

  /** Changes the given fields of a certificate that is still at expectedVersion. */
  function update(actor, id, expectedVersion, patch) {
    ctx.access.require(actor, 'certificates:write');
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
    ctx.events.publish({ topic: 'certificate.updated', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Takes a certificate out of use. It stays on record and can be restored. */
  function remove(actor, id, expectedVersion) {
    ctx.access.require(actor, 'certificates:delete');
    const version = readVersion(expectedVersion);
    const row = live(id);
    if (row.version !== version) throw new ConflictError('STALE_VERSION');
    const at = ctx.clock.now();
    Object.assign(row, { deletedAt: at, version: row.version + 1, updatedAt: at, updatedBy: actor.id });
    ctx.audit.record({
      at, actorId: actor.id, action: 'remove', kind: KIND, id: row.id, version: row.version, changes: {},
    });
    ctx.events.publish({ topic: 'certificate.removed', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** Brings a removed certificate back. */
  function restore(actor, id, expectedVersion) {
    ctx.access.require(actor, 'certificates:delete');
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
    ctx.events.publish({ topic: 'certificate.restored', at, actorId: actor.id, record: view(row) });
    return view(row);
  }

  /** A page of certificates: { items, total, nextCursor }. */
  function list(actor, query = {}) {
    ctx.access.require(actor, 'certificates:read');
    const { filters, includeDeleted, ...paging } = readQuery(query, { sortable: SORTABLE, filters: FILTERS });
    const carrierId = 'carrierId' in filters ? cleanId(filters.carrierId, 'INVALID_FILTER') : null;
    const type = 'type' in filters ? cleanEnum(filters.type, CERTIFICATE_TYPES, 'INVALID_FILTER') : null;
    const activeOn = 'activeOn' in filters ? cleanDate(filters.activeOn, 'INVALID_FILTER') : null;
    const matches = (row) => (includeDeleted || row.deletedAt === null)
      && (carrierId === null || row.carrierId === carrierId)
      && (type === null || row.type === type)
      && (activeOn === null || (row.validFrom <= activeOn && (row.validTo === null || activeOn <= row.validTo)));
    return page([...rows.values()].filter(matches), paging);
  }

  return Object.freeze({ create, get, update, remove, restore, list });
}
