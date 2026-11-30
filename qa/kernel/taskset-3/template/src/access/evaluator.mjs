// Answers access questions against a policy.
//
// A user may do something at a scope when one of the user's grants reaches that scope (scopes.mjs) and
// the role of that grant allows the permission, by a pattern of its own or an inherited one (roles.mjs).
import { ValidationError } from '../util/errors.mjs';
import { requireUser } from './grants.mjs';
import { parsePermission, patternMatches } from './permissions.mjs';
import { requirePolicy } from './policy.mjs';
import { parseScope, scopeCovers } from './scopes.mjs';

// The gate terminals ask the same few questions thousands of times a shift. A policy never changes, so
// an answer is remembered for as long as the policy lives; the map is emptied when it grows too large.
const MAX_REMEMBERED = 20000;

/** Checks a request and returns its parts: { user, permission: { resource, action }, scope, target }. */
function readRequest(request) {
  if (request === null || typeof request !== 'object') throw new ValidationError('INVALID_REQUEST', 'A request is an object');
  const user = requireUser(request.user);
  const permission = parsePermission(request.permission);
  const target = parseScope(request.scope);
  return { user, permission, scope: request.scope, target };
}

/**
 * May `user` do `permission` at `scope`?
 * @param policy  from createPolicy
 * @param {{ user: string, permission: string, scope: string }} request
 * @returns {boolean}
 * ValidationError INVALID_REQUEST, INVALID_USER, INVALID_PERMISSION, INVALID_SCOPE for a malformed
 * request. A user without grants is simply not allowed.
 */
export function isAllowed(policy, request) {
  requirePolicy(policy);
  const { user, permission, scope, target } = readRequest(request);
  const key = `${user}\n${request.permission}\n${scope}`;
  const remembered = policy.answers.get(key);
  if (remembered !== undefined) return remembered;
  const answer = (policy.byUser.get(user) ?? []).some((grant) => scopeCovers(grant.segments, target)
    && policy.allowed.get(grant.role).some((pattern) => patternMatches(pattern, permission)));
  if (policy.answers.size >= MAX_REMEMBERED) policy.answers.clear();
  policy.answers.set(key, answer);
  return answer;
}

/**
 * Every pattern a role allows, its own and inherited, in full form and sorted.
 * ValidationError UNKNOWN_ROLE when the policy has no such role.
 */
export function effectivePermissions(policy, roleName) {
  requirePolicy(policy);
  if (!policy.roles.has(roleName)) throw new ValidationError('UNKNOWN_ROLE', `No role ${String(roleName)}`);
  return [...policy.allowed.get(roleName)].sort();
}

/** The grants of a user that reach `scope`, in policy order: [{ id, role, scope }]. */
export function grantsReaching(policy, user, scope) {
  requirePolicy(policy);
  requireUser(user);
  const target = parseScope(scope);
  return (policy.byUser.get(user) ?? []).filter((grant) => scopeCovers(grant.segments, target))
    .map((grant) => ({ id: grant.id, role: grant.role, scope: grant.scope }));
}
