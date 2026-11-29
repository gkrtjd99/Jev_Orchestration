// Roles. A role lists the permission patterns it allows and may inherit from other roles: it then also
// has everything those roles have, and everything they inherit in turn.
//   roles: {
//     viewer: { allow: ['stock:read', 'dock:read'] },
//     clerk:  { inherits: ['viewer'], allow: ['stock:adjust'] },
//     lead:   { inherits: ['clerk'], allow: ['dock:*'] },
//   }
import { ValidationError } from '../util/errors.mjs';
import { normalizePatterns } from './permissions.mjs';

const ROLE_NAME = /^[a-z][a-z0-9-]*$/;

function readRole(name, spec) {
  if (!ROLE_NAME.test(name)) throw new ValidationError('INVALID_ROLE', `Not a role name: ${name}`);
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) throw new ValidationError('INVALID_ROLE', `Role ${name} is not an object`);
  const inherits = spec.inherits ?? [];
  if (!Array.isArray(inherits) || inherits.some((parent) => typeof parent !== 'string')) {
    throw new ValidationError('INVALID_ROLE', `inherits of ${name} is a list of role names`);
  }
  return { name, inherits: [...new Set(inherits)], allow: normalizePatterns(spec.allow, `allow of ${name}`) };
}

function findCycle(roles) {
  const state = new Map(); // name -> 'open' while its parents are being walked, 'done' afterwards
  const walk = (name) => {
    if (state.get(name) === 'done') return false;
    if (state.get(name) === 'open') return true;
    state.set(name, 'open');
    for (const parent of roles.get(name).inherits) if (walk(parent)) return true;
    state.set(name, 'done');
    return false;
  };
  return [...roles.keys()].some(walk);
}

/**
 * The roles of a policy as a Map from name to { name, inherits, allow }.
 * ValidationError INVALID_ROLE (malformed), UNKNOWN_ROLE (inherits from a role that is not defined),
 * ROLE_CYCLE (a role inherits from itself, directly or through others).
 */
export function buildRoles(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new ValidationError('INVALID_ROLE', 'roles is an object of roles by name');
  const roles = new Map();
  for (const [name, spec] of Object.entries(input)) roles.set(name, readRole(name, spec));
  for (const role of roles.values()) {
    for (const parent of role.inherits) {
      if (!roles.has(parent)) throw new ValidationError('UNKNOWN_ROLE', `${role.name} inherits from ${parent}, which is not defined`);
    }
  }
  if (findCycle(roles)) throw new ValidationError('ROLE_CYCLE', 'A role inherits from itself');
  return roles;
}

/** The role and every role it inherits from, directly or not; each name once, the role itself first. */
export function lineage(roles, name) {
  const seen = [];
  const walk = (current) => {
    if (seen.includes(current)) return;
    seen.push(current);
    for (const parent of roles.get(current).inherits) walk(parent);
  };
  walk(name);
  return seen;
}

/** Every pattern the role allows, its own and inherited, without repeats. */
export function allowedPatterns(roles, name) {
  return [...new Set(lineage(roles, name).flatMap((member) => roles.get(member).allow))];
}
