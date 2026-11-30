// A policy is the complete answer to "who may do what, where": the roles and the grants of the depot.
//
// createPolicy reads the plain description (see roles.mjs and grants.mjs), checks it and prepares what
// the evaluator needs. The policy it returns is a snapshot: it shares nothing with the description it
// was made from, so changing that description afterwards does not change the policy, and the policy
// itself never changes. A new description means a new policy.
import { ValidationError } from '../util/errors.mjs';
import { buildGrants } from './grants.mjs';
import { allowedPatterns, buildRoles } from './roles.mjs';

const POLICIES = new WeakSet();

/**
 * @param {{ roles: object, grants?: object[] }} description
 * @returns the policy to pass to isAllowed and the other functions of this subsystem
 */
export function createPolicy(description) {
  if (description === null || typeof description !== 'object') throw new ValidationError('INVALID_POLICY', 'A policy description is an object');
  const roles = buildRoles(description.roles);
  const grants = buildGrants(description.grants, roles);
  // What each role allows once inheritance is resolved; evaluating a request never walks the roles again.
  const allowed = new Map();
  for (const name of roles.keys()) allowed.set(name, allowedPatterns(roles, name));
  const byUser = new Map();
  for (const grant of grants) {
    if (!byUser.has(grant.user)) byUser.set(grant.user, []);
    byUser.get(grant.user).push(grant);
  }
  const policy = Object.freeze({ roles, grants, allowed, byUser, answers: new Map() });
  POLICIES.add(policy);
  return policy;
}

/** Throws ValidationError INVALID_POLICY unless `policy` came from createPolicy. */
export function requirePolicy(policy) {
  if (!POLICIES.has(policy)) throw new ValidationError('INVALID_POLICY', 'Not a policy made by createPolicy');
  return policy;
}
