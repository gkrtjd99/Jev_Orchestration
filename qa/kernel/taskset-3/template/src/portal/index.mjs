// The partner portal: the records carriers, customers and the depots' own staff maintain about each other.
import { systemClock } from './clock.mjs';
import { createContext } from './context.mjs';
import { createExpiry } from './expiry.mjs';
import { createOverview } from './overview.mjs';
import { createSnapshots } from './snapshot.mjs';
import { createTagUsage } from './tags.mjs';
import { createCarriers } from './resources/carriers.mjs';
import { createCertificates } from './resources/certificates.mjs';
import { createClosures } from './resources/closures.mjs';
import { createContacts } from './resources/contacts.mjs';
import { createContracts } from './resources/contracts.mjs';
import { createCustomers } from './resources/customers.mjs';
import { createDepots } from './resources/depots.mjs';
import { createDrivers } from './resources/drivers.mjs';
import { createEquipment } from './resources/equipment.mjs';
import { createGates } from './resources/gates.mjs';
import { createRates } from './resources/rates.mjs';
import { createVehicles } from './resources/vehicles.mjs';
import { createZones } from './resources/zones.mjs';

/** A portal of its own: nothing is shared between two of them. */
export function createPortal({ clock = systemClock() } = {}) {
  const ctx = createContext({ clock });
  return Object.freeze({
    carriers: createCarriers(ctx),
    depots: createDepots(ctx),
    customers: createCustomers(ctx),
    zones: createZones(ctx),
    drivers: createDrivers(ctx),
    vehicles: createVehicles(ctx),
    contracts: createContracts(ctx),
    rates: createRates(ctx),
    contacts: createContacts(ctx),
    closures: createClosures(ctx),
    gates: createGates(ctx),
    certificates: createCertificates(ctx),
    equipment: createEquipment(ctx),
    audit: Object.freeze({ entries: ctx.audit.entries }),
    events: Object.freeze({ subscribe: ctx.events.subscribe }),
    overview: createOverview(ctx),
    expiring: createExpiry(ctx),
    tags: createTagUsage(ctx),
    snapshot: createSnapshots(ctx),
  });
}

export { fixedClock, steppingClock, systemClock } from './clock.mjs';
export { ConflictError, ForbiddenError, NotFoundError, ValidationError } from './errors.mjs';
