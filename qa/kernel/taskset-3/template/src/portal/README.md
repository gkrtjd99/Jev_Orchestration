# Partner portal

The records that carriers, customers and the depots' own staff keep about each other: who drives for whom, which
vehicles come to which depot, which contracts and rates apply, when a depot is closed.

    import { createPortal } from './index.mjs';

    const portal = createPortal({ clock });
    const carrier = portal.carriers.create(actor, { name: 'Nordic Freight', scac: 'NORF' });
    portal.vehicles.list(actor, { carrierId: carrier.id, sort: 'plate' });

A portal keeps everything in memory. Two portals share nothing.

## Layout

- `index.mjs` builds a portal: one service per resource, plus `audit`, `events`, `overview`, `expiring`, `tags` and
  `snapshot`.
- `context.mjs` is what the services of one portal share: the clock, the id counters, the access rules, the audit
  trail, the event stream, the idempotency keys and the collections of records.
- `resources/` holds one module per resource. A module exports a factory that takes the context and returns the
  service.
- `fields.mjs`, `listing.mjs`, `records.mjs`, `references.mjs`, `lifecycle.mjs` and `idempotency.mjs` are the
  building blocks the resource modules are written with.
- `access.mjs`, `audit.mjs`, `events.mjs`, `ids.mjs`, `clock.mjs` and `errors.mjs` are the parts behind the context.
- `overview.mjs` (the numbers on the start page), `expiry.mjs` (what runs out soon), `tags.mjs` (which tags are in
  use) and `snapshot.mjs` (moving a portal) work across the resources.

## Tests

    node --test test/portal.test.mjs test/portal-resources.test.mjs
