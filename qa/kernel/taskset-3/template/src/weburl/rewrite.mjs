// Field-by-field changes and the gateway's rewrite rules.
//
// The gateway sits between the depot and the carriers' portals. Operations keeps a small rule set
// that moves addresses to another host, another port, a versioned path and so on. A rule changes
// fields of the parsed address; the result is serialised again.
import { ValidationError } from '../util/errors.mjs';
import { matchesHostPattern } from './hosts.mjs';
import { parse } from './parse.mjs';

/** The fields a change may set. Changes are always applied in this order, whatever order they are written in. */
export const CHANGE_FIELDS = Object.freeze([
  'protocol', 'username', 'password', 'host', 'hostname', 'port', 'pathname', 'search', 'hash',
]);

function assign(url, changes) {
  if (changes === null || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new ValidationError('BAD_CHANGE', 'A record of changes is required');
  }
  for (const [field, value] of Object.entries(changes)) {
    if (!CHANGE_FIELDS.includes(field)) throw new ValidationError('BAD_CHANGE', `Not a field that can be changed: ${field}`);
    if (typeof value !== 'string') throw new ValidationError('BAD_CHANGE', `The new ${field} must be text`);
  }
  for (const field of CHANGE_FIELDS) {
    if (Object.hasOwn(changes, field)) url[field] = changes[field];
  }
}

/**
 * The address with some of its fields changed:
 *
 *   applyChanges('https://portal.example/v1/track?id=7', { host: 'edge.example:8443', pathname: '/v2/track' })
 *   -> 'https://edge.example:8443/v2/track?id=7'
 *
 * Each field takes the text that the same field of a parsed address shows (see ADDRESS_FIELDS in
 * address.mjs) and is read as leniently as the URL Standard's setters read it. A value the address
 * cannot take is ignored, not rejected: that field keeps what it had.
 *
 * Throws ValidationError BAD_ADDRESS; BAD_CHANGE for an unknown field or a value that is not text
 * (checked for all fields before anything is applied).
 */
export function applyChanges(address, changes) {
  const url = parse(address);
  assign(url, changes);
  return url.href;
}

function matches(url, when) {
  if (when === undefined) return true;
  if (when.protocol !== undefined && url.protocol !== when.protocol) return false;
  if (when.host !== undefined && !matchesHostPattern(url.href, when.host)) return false;
  if (when.port !== undefined && url.port !== String(when.port)) return false;
  if (when.pathPrefix !== undefined && !url.pathname.startsWith(when.pathPrefix)) return false;
  if (when.param !== undefined && !url.searchParams.has(when.param)) return false;
  return true;
}

/**
 * Runs an address through a rule set.
 *
 * A rule is { name, when, set, stop }:
 *   when   optional conditions, all of which must hold for the rule to apply:
 *            protocol    the protocol of the address, e.g. 'https:'
 *            host        a host pattern (see matchesHostPattern)
 *            port        the port the address names ('' or absent for none), as text or number
 *            pathPrefix  the path starts with this text
 *            param       the query has a parameter of this name
 *   set    the changes to make (see applyChanges)
 *   stop   when true, no later rule is looked at once this one has applied
 *
 * Rules are tried in order, each against the address as the rules before it left it.
 * Returns { address, applied } with the names of the rules that applied, in order.
 * Throws ValidationError BAD_ADDRESS, BAD_RULE for a rule without a name or a `set`, BAD_CHANGE and
 * BAD_PATTERN as applyChanges and matchesHostPattern do.
 */
export function applyRules(address, rules) {
  const url = parse(address);
  if (!Array.isArray(rules)) throw new ValidationError('BAD_RULE', 'A list of rules is required');
  for (const rule of rules) {
    if (rule === null || typeof rule !== 'object' || typeof rule.name !== 'string' || rule.set === undefined) {
      throw new ValidationError('BAD_RULE', 'A rule needs a name and a set');
    }
  }
  const applied = [];
  for (const rule of rules) {
    if (!matches(url, rule.when)) continue;
    assign(url, rule.set);
    applied.push(rule.name);
    if (rule.stop === true) break;
  }
  return { address: url.href, applied };
}
