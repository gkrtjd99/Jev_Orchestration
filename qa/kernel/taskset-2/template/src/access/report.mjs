// Read-only reports for the admin screens.
import { ValidationError } from '../util/errors.mjs';
import { effectivePermissions, grantsReaching, isAllowed } from './evaluator.mjs';
import { requirePolicy } from './policy.mjs';

function requireList(list, what) {
  if (!Array.isArray(list)) throw new ValidationError('INVALID_REPORT', `${what} is a list`);
  return list;
}

/**
 * Who may do what at a scope. One row per user, in the order given:
 * { user, granted: [...], missing: [...] } with the permissions in the order given.
 */
export function accessMatrix(policy, { users, permissions, scope } = {}) {
  requirePolicy(policy);
  requireList(users, 'users');
  requireList(permissions, 'permissions');
  return users.map((user) => {
    const granted = permissions.filter((permission) => isAllowed(policy, { user, permission, scope }));
    return { user, granted, missing: permissions.filter((permission) => !granted.includes(permission)) };
  });
}

/** One line per grant of the user that reaches the scope: 'g-104: clerk at depot/north (stock:adjust, stock:read)'. */
export function describeAccess(policy, user, scope) {
  return grantsReaching(policy, user, scope)
    .map((grant) => `${grant.id}: ${grant.role} at ${grant.scope} (${effectivePermissions(policy, grant.role).join(', ')})`);
}

/** The users that hold at least one grant, sorted. */
export function usersWithGrants(policy) {
  requirePolicy(policy);
  return [...policy.byUser.keys()].sort();
}
