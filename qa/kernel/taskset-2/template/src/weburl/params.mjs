// Changing the query of an address.
//
// Every function takes an address and returns the changed address in its normal spelling. The rest
// of the address is left alone.
import { ValidationError } from '../util/errors.mjs';
import { parse } from './parse.mjs';

const text = (value, what) => {
  if (typeof value !== 'string') throw new ValidationError('BAD_PARAM', `${what} must be text`);
  return value;
};

/**
 * Sets a parameter: the first pair of that name gets the value and keeps its place, further pairs
 * of that name are removed; when there is none, the pair is added at the end.
 * Throws ValidationError BAD_ADDRESS, BAD_PARAM when name or value is not text.
 */
export function setParam(address, name, value) {
  const url = parse(address);
  url.searchParams.set(text(name, 'A parameter name'), text(value, 'A parameter value'));
  return url.href;
}

/** Adds a pair at the end of the query, whether or not the name is there already. */
export function appendParam(address, name, value) {
  const url = parse(address);
  url.searchParams.append(text(name, 'A parameter name'), text(value, 'A parameter value'));
  return url.href;
}

/** Removes every pair of that name; with `value`, only the pairs of that name with that value. */
export function removeParam(address, name, value) {
  const url = parse(address);
  if (value === undefined) url.searchParams.delete(text(name, 'A parameter name'));
  else url.searchParams.delete(text(name, 'A parameter name'), text(value, 'A parameter value'));
  return url.href;
}

/** Sorts the pairs by name. Pairs of the same name keep their order. */
export function sortParams(address) {
  const url = parse(address);
  url.searchParams.sort();
  return url.href;
}

/**
 * Applies a record of changes, key by key in the record's order:
 *   null or undefined   remove the parameter
 *   a list              replace the parameter by one pair per item, at the end of the query
 *   anything else       set the parameter (see setParam) to the value as text
 */
export function mergeParams(address, changes) {
  const url = parse(address);
  if (changes === null || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new ValidationError('BAD_PARAM', 'A record of changes is required');
  }
  for (const [name, value] of Object.entries(changes)) {
    if (value === null || value === undefined) url.searchParams.delete(name);
    else if (Array.isArray(value)) {
      url.searchParams.delete(name);
      for (const item of value) url.searchParams.append(name, String(item));
    } else url.searchParams.set(name, String(value));
  }
  return url.href;
}

const TRACKING_NAMES = new Set(['gclid', 'fbclid', 'msclkid', 'mc_eid', 'igshid']);
const isTracking = (name, extra) => name.startsWith('utm_') || TRACKING_NAMES.has(name) || extra.includes(name);

/**
 * The address without the parameters that marketing tools add (utm_*, gclid, fbclid, msclkid,
 * mc_eid, igshid) and without the parameters named in `extra`. Names are compared exactly.
 */
export function withoutTracking(address, extra = []) {
  const url = parse(address);
  const names = new Set([...url.searchParams.keys()].filter((name) => isTracking(name, extra)));
  for (const name of names) url.searchParams.delete(name);
  return url.href;
}

/**
 * Replaces the whole query. `query` is a query string (a leading '?' is optional, the empty string
 * removes the query) or a record as formatQuery takes it.
 */
export function replaceQuery(address, query) {
  const url = parse(address);
  if (typeof query === 'string') url.search = query;
  else if (query !== null && typeof query === 'object' && !Array.isArray(query)) {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) {
      if (Array.isArray(value)) for (const item of value) params.append(name, String(item));
      else params.append(name, String(value));
    }
    url.search = params.toString();
  } else throw new ValidationError('BAD_PARAM', 'A query string or a record is required');
  return url.href;
}
