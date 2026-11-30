// The numbers on the portal's start page.
import { STATUSES as CUSTOMER_STATUSES } from './resources/customers.mjs';
import { STATUSES as DRIVER_STATUSES } from './resources/drivers.mjs';
import { STATUSES as EQUIPMENT_STATUSES } from './resources/equipment.mjs';

const SECTIONS = [
  { plural: 'carriers' },
  { plural: 'depots' },
  { plural: 'customers', statuses: CUSTOMER_STATUSES },
  { plural: 'zones' },
  { plural: 'drivers', statuses: DRIVER_STATUSES },
  { plural: 'vehicles' },
  { plural: 'contracts' },
  { plural: 'rates' },
  { plural: 'contacts' },
  { plural: 'closures' },
  { plural: 'gates' },
  { plural: 'certificates' },
  { plural: 'equipment', statuses: EQUIPMENT_STATUSES },
];

export function createOverview(ctx) {
  /** Per resource: how many records are live, how many are removed and, where records have a status, the live ones by status. */
  return function overview(actor) {
    ctx.access.require(actor, 'portal:read');
    const numbers = {};
    for (const { plural, statuses } of SECTIONS) {
      const section = { live: 0, deleted: 0 };
      if (statuses) section.byStatus = Object.fromEntries(statuses.map((status) => [status, 0]));
      for (const row of ctx.store[plural].values()) {
        if (row.deletedAt !== null) {
          section.deleted += 1;
        } else {
          section.live += 1;
          if (statuses) section.byStatus[row.status] += 1;
        }
      }
      numbers[plural] = section;
    }
    return numbers;
  };
}
