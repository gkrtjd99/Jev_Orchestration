// Grants. A grant gives one user one role at one scope:
//   grants: [
//     { id: 'g-104', user: 'mina', role: 'clerk', scope: 'depot/north' },
//     { id: 'g-007', user: 'ravi', role: 'lead', scope: '*' },
//   ]
// The id is what the audit log and the admin screens refer to; it is unique within a policy.
import { ValidationError } from '../util/errors.mjs';
import { parseScope } from './scopes.mjs';

export function requireUser(user) {
  if (typeof user !== 'string' || user.trim() === '') throw new ValidationError('INVALID_USER', 'A user is a non-empty string');
  return user;
}

function readGrant(spec, roles) {
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) throw new ValidationError('INVALID_GRANT', 'A grant is an object');
  if (typeof spec.id !== 'string' || spec.id.trim() === '') throw new ValidationError('INVALID_GRANT', 'A grant needs an id');
  const user = requireUser(spec.user);
  if (typeof spec.role !== 'string' || !roles.has(spec.role)) {
    throw new ValidationError('UNKNOWN_ROLE', `Grant ${spec.id} names the role ${String(spec.role)}, which is not defined`);
  }
  const segments = parseScope(spec.scope, { allowEverywhere: true });
  return { id: spec.id, user, role: spec.role, scope: spec.scope, segments };
}

/**
 * The grants of a policy in the order given, each as { id, user, role, scope, segments }.
 * ValidationError INVALID_GRANT, INVALID_USER, UNKNOWN_ROLE, INVALID_SCOPE, DUPLICATE_GRANT (an id twice).
 */
export function buildGrants(input, roles) {
  if (input === undefined) return [];
  if (!Array.isArray(input)) throw new ValidationError('INVALID_GRANT', 'grants is a list of grants');
  const ids = new Set();
  return input.map((spec) => {
    const grant = readGrant(spec, roles);
    if (ids.has(grant.id)) throw new ValidationError('DUPLICATE_GRANT', `Grant id ${grant.id} is used twice`);
    ids.add(grant.id);
    return grant;
  });
}
