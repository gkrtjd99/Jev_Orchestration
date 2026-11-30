// Lists: reading the query of a list call, ordering the matches and cutting them into pages.
import { ValidationError } from './errors.mjs';
import { view } from './records.mjs';

export const DEFAULT_LIMIT = 25;
export const MAX_LIMIT = 100;
const ORDERS = ['asc', 'desc'];

/**
 * Reads { limit, cursor, sort, order, includeDeleted, ...filters }. `sortable` and `filters` are what the
 * resource offers. The values of the filters come back as the caller wrote them, for the resource to read.
 */
export function readQuery(query, { sortable, filters }) {
  if (query === null || typeof query !== 'object' || Array.isArray(query)) throw new ValidationError('INVALID_QUERY');
  const read = { limit: DEFAULT_LIMIT, cursor: null, sort: 'id', order: 'asc', includeDeleted: false, filters: {} };
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (name === 'limit') {
      if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) throw new ValidationError('INVALID_LIMIT');
      read.limit = value;
    } else if (name === 'cursor') {
      if (value !== null && typeof value !== 'string') throw new ValidationError('INVALID_CURSOR');
      read.cursor = value;
    } else if (name === 'sort') {
      if (!sortable.includes(value)) throw new ValidationError('INVALID_SORT');
      read.sort = value;
    } else if (name === 'order') {
      if (!ORDERS.includes(value)) throw new ValidationError('INVALID_ORDER');
      read.order = value;
    } else if (name === 'includeDeleted') {
      if (typeof value !== 'boolean') throw new ValidationError('INVALID_FILTER');
      read.includeDeleted = value;
    } else if (filters.includes(name)) {
      read.filters[name] = value;
    } else {
      throw new ValidationError('INVALID_FILTER');
    }
  }
  return read;
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const encodeCursor = (sort, order, row) => Buffer.from(JSON.stringify([sort, order, row[sort], row.id])).toString('base64url');

function decodeCursor(cursor, sort, order) {
  let parts;
  try { parts = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')); } catch { parts = null; }
  if (!Array.isArray(parts) || parts.length !== 4 || parts[0] !== sort || parts[1] !== order || typeof parts[3] !== 'string') {
    throw new ValidationError('INVALID_CURSOR');
  }
  return { value: parts[2], id: parts[3] };
}

/**
 * One page of `rows`: { items, total, nextCursor }. Rows are ordered by the sort field in the asked direction;
 * rows that are equal in it follow each other by id. `total` counts all rows, `nextCursor` is null on the last page.
 */
export function page(rows, { limit, cursor, sort, order }) {
  const direction = order === 'desc' ? -1 : 1;
  const position = (row, value, id) => direction * compare(row[sort], value) || compare(row.id, id);
  const ordered = [...rows].sort((a, b) => position(a, b[sort], b.id));
  let start = 0;
  if (cursor !== null) {
    const after = decodeCursor(cursor, sort, order);
    start = ordered.findIndex((row) => position(row, after.value, after.id) > 0);
    if (start === -1) start = ordered.length;
  }
  const slice = ordered.slice(start, start + limit);
  const more = start + slice.length < ordered.length;
  return { items: slice.map(view), total: ordered.length, nextCursor: more ? encodeCursor(sort, order, slice.at(-1)) : null };
}
