// Who may do what. An actor is { id, roles }. A permission is "<area>:<action>", for example "carriers:write".
import { ForbiddenError } from './errors.mjs';

const ROLES = Object.freeze({
  viewer: ['*:read'],
  editor: ['*:read', '*:write'],
  manager: ['*:read', '*:write', '*:delete'],
  admin: ['*:*'],
});

function covers(pattern, permission) {
  const [area, action] = pattern.split(':');
  const [wantedArea, wantedAction] = permission.split(':');
  return (area === '*' || area === wantedArea) && (action === '*' || action === wantedAction);
}

const isActor = (actor) => actor !== null && typeof actor === 'object' && typeof actor.id === 'string' && actor.id.length > 0 && Array.isArray(actor.roles);

export function createAccess() {
  const allows = (actor, permission) => isActor(actor)
    && actor.roles.some((role) => (ROLES[role] ?? []).some((pattern) => covers(pattern, permission)));
  return {
    allows,
    /** Throws ForbiddenError unless one of the actor's roles grants the permission. Unknown roles grant nothing. */
    require(actor, permission) {
      if (!allows(actor, permission)) throw new ForbiddenError('FORBIDDEN');
    },
  };
}
