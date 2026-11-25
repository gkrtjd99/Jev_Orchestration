// Everything the resources of one portal share.
import { createAccess } from './access.mjs';
import { createAudit } from './audit.mjs';
import { createEvents } from './events.mjs';
import { createIdempotency } from './idempotency.mjs';
import { createIds } from './ids.mjs';

export function createContext({ clock }) {
  if (typeof clock?.now !== 'function') throw new TypeError('the portal needs a clock');
  return {
    clock,
    ids: createIds(),
    access: createAccess(),
    audit: createAudit(),
    events: createEvents(),
    idempotency: createIdempotency(),
    store: {
      carriers: new Map(),
      depots: new Map(),
      customers: new Map(),
      zones: new Map(),
      drivers: new Map(),
      vehicles: new Map(),
      contracts: new Map(),
      rates: new Map(),
      contacts: new Map(),
      closures: new Map(),
      gates: new Map(),
      certificates: new Map(),
      equipment: new Map(),
    },
  };
}
