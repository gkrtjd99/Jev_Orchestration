// Permissions and permission patterns.
//
// A permission names one action on one kind of resource: 'stock:adjust', 'dock:assign'. Both parts are
// lower-case words (letters, digits and hyphens, starting with a letter).
// A pattern is what a role lists. It is a permission in which either part may be '*', which stands for
// any word: 'stock:*' is every action on stock, '*:read' is reading anything. A bare '*' is short for
// '*:*'. Patterns are kept in their full 'resource:action' form.
import { ValidationError } from '../util/errors.mjs';

const WORD = /^[a-z][a-z0-9-]*$/;
const ANY = '*';

function invalid(text) {
  return new ValidationError('INVALID_PERMISSION', `Not a permission: ${String(text)}`);
}

function split(text) {
  if (typeof text !== 'string') throw invalid(text);
  const parts = text.split(':');
  if (parts.length !== 2) throw invalid(text);
  return parts;
}

/** The permission as { resource, action }. Wildcards are not permissions. */
export function parsePermission(text) {
  const [resource, action] = split(text);
  if (!WORD.test(resource) || !WORD.test(action)) throw invalid(text);
  return { resource, action };
}

/** The pattern as { resource, action }, either of which may be '*'. */
export function parsePattern(text) {
  if (text === ANY) return { resource: ANY, action: ANY };
  const [resource, action] = split(text);
  if (!(resource === ANY || WORD.test(resource)) || !(action === ANY || WORD.test(action))) throw invalid(text);
  return { resource, action };
}

/** The full 'resource:action' form of a pattern: '*' becomes '*:*'. */
export function normalizePattern(text) {
  const { resource, action } = parsePattern(text);
  return `${resource}:${action}`;
}

/** True when the pattern (full form) covers the permission ({ resource, action }). */
export function patternMatches(pattern, permission) {
  const [resource, action] = pattern.split(':');
  return (resource === ANY || resource === permission.resource) && (action === ANY || action === permission.action);
}

/** A list of patterns in full form, without repeats, in the order given. */
export function normalizePatterns(list, what) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new ValidationError('INVALID_ROLE', `${what} is a list of permission patterns`);
  return [...new Set(list.map(normalizePattern))];
}
