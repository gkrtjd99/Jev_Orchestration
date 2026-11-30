// Reading query strings.
//
// A query is a list of name/value pairs in the order they were written. Names may repeat. Pairs are
// given as [name, value] arrays of decoded text.
import { ValidationError } from '../util/errors.mjs';
import { parse } from './parse.mjs';

/**
 * A query string as its list of pairs:
 *
 *   parseQuery('carrier=DHL+Express&ref=A%2FB&ref=C&flag')
 *   -> [['carrier', 'DHL Express'], ['ref', 'A/B'], ['ref', 'C'], ['flag', '']]
 *
 * One leading '?' is ignored. Throws ValidationError BAD_QUERY when `text` is not text.
 */
export function parseQuery(text) {
  if (typeof text !== 'string') throw new ValidationError('BAD_QUERY', 'A query must be text');
  return [...new URLSearchParams(text)];
}

const isScalar = (value) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

/**
 * Pairs as a query string (without a leading '?'):
 *
 *   formatQuery([['carrier', 'DHL Express'], ['ref', 'A/B']])   -> 'carrier=DHL+Express&ref=A%2FB'
 *   formatQuery({ page: 2, tag: ['a', 'b'] })                   -> 'page=2&tag=a&tag=b'
 *
 * `entries` is a list of [name, value] pairs or a plain record; a record value may be a list, which
 * repeats the name. Values are text, numbers or booleans. Anything else is ValidationError BAD_QUERY.
 */
export function formatQuery(entries) {
  const params = new URLSearchParams();
  const add = (name, value) => {
    if (typeof name !== 'string' || !isScalar(value)) throw new ValidationError('BAD_QUERY', 'Query names are text, values are text, numbers or booleans');
    params.append(name, String(value));
  };
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length !== 2) throw new ValidationError('BAD_QUERY', 'A pair is [name, value]');
      add(entry[0], entry[1]);
    }
  } else if (entries !== null && typeof entries === 'object') {
    for (const [name, value] of Object.entries(entries)) {
      if (Array.isArray(value)) for (const item of value) add(name, item);
      else add(name, value);
    }
  } else throw new ValidationError('BAD_QUERY', 'Pairs or a record are required');
  return params.toString();
}

/** The pairs of an address's query, in order. Throws ValidationError BAD_ADDRESS. */
export function queryEntries(address) {
  return [...parse(address).searchParams];
}

/** The first value of a query parameter, or null when the address has no such parameter. */
export function getParam(address, name) {
  return parse(address).searchParams.get(name);
}

/** Every value of a query parameter, in order. */
export function getParams(address, name) {
  return parse(address).searchParams.getAll(name);
}

/** Whether the query has a parameter of that name (and, when `value` is given, with that value). */
export function hasParam(address, name, value) {
  const params = parse(address).searchParams;
  return value === undefined ? params.has(name) : params.has(name, value);
}

/** The number of pairs in the query of an address. */
export function countParams(address) {
  return parse(address).searchParams.size;
}

/**
 * The query of an address as a record, for handlers that do not care about order. A name that occurs
 * once maps to its value, a name that occurs several times to the list of its values.
 */
export function queryRecord(address) {
  const params = parse(address).searchParams;
  const record = {};
  for (const name of new Set(params.keys())) {
    const values = params.getAll(name);
    Object.defineProperty(record, name, { value: values.length === 1 ? values[0] : values, enumerable: true, configurable: true, writable: true });
  }
  return record;
}
