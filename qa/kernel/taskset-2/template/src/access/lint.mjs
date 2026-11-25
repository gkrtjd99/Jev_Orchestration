// Findings about a policy that is valid but probably not what its author meant. The admin screen shows
// them next to the policy editor; nothing here changes what the policy allows.
import { lineage } from './roles.mjs';
import { parsePattern, patternMatches } from './permissions.mjs';
import { requirePolicy } from './policy.mjs';
import { scopeCovers } from './scopes.mjs';

const finding = (code, subject, message) => ({ code, subject, message });

/** True when everything `narrow` covers is also covered by `wide` (both in full form) and they differ. */
function patternCovers(wide, narrow) {
  if (wide === narrow) return false;
  const { resource, action } = parsePattern(narrow);
  // A wildcard part of the narrow pattern is only covered by a wildcard in the same place.
  const [wideResource, wideAction] = wide.split(':');
  if (resource === '*' && wideResource !== '*') return false;
  if (action === '*' && wideAction !== '*') return false;
  return patternMatches(wide, { resource, action });
}

/** Roles that no grant uses, neither directly nor through inheritance. */
function unusedRoles(policy) {
  const used = new Set();
  for (const grant of policy.grants) for (const member of lineage(policy.roles, grant.role)) used.add(member);
  return [...policy.roles.keys()].filter((name) => !used.has(name))
    .map((name) => finding('UNUSED_ROLE', name, `Role ${name} is not granted to anyone`));
}

/** Patterns a role lists although another pattern it has, its own or inherited, already covers them. */
function redundantPatterns(policy) {
  const findings = [];
  for (const role of policy.roles.values()) {
    const all = policy.allowed.get(role.name);
    for (const pattern of role.allow) {
      const wider = all.find((other) => patternCovers(other, pattern));
      if (wider) findings.push(finding('REDUNDANT_PATTERN', `${role.name} ${pattern}`, `${pattern} of ${role.name} is already covered by ${wider}`));
    }
  }
  return findings;
}

/** Grants that add nothing because the user holds the same role at a scope that reaches further. */
function shadowedGrants(policy) {
  const findings = [];
  for (const grants of policy.byUser.values()) {
    for (const grant of grants) {
      const wider = grants.find((other) => other !== grant && other.role === grant.role
        && other.segments.length < grant.segments.length && scopeCovers(other.segments, grant.segments));
      if (wider) findings.push(finding('SHADOWED_GRANT', grant.id, `Grant ${grant.id} is inside grant ${wider.id} of the same role`));
    }
  }
  return findings;
}

/**
 * Every finding as { code, subject, message }, sorted by code and then subject.
 * Codes: UNUSED_ROLE, REDUNDANT_PATTERN, SHADOWED_GRANT.
 */
export function lintPolicy(policy) {
  requirePolicy(policy);
  return [...unusedRoles(policy), ...redundantPatterns(policy), ...shadowedGrants(policy)]
    .sort((a, b) => (a.code + '\n' + a.subject < b.code + '\n' + b.subject ? -1 : 1));
}
