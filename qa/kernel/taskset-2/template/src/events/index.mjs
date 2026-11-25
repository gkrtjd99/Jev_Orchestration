// Event processing: the log, the projections that are folded from it and what runs them.
export { normalizeEvent, KNOWN_TYPES } from './event.mjs';
export { EventLog } from './log.mjs';
export { defineProjection } from './projection.mjs';
export { Projector } from './projector.mjs';
export { SnapshotStore } from './snapshot-store.mjs';
export { bayStock } from './projections/bay-stock.mjs';
export { palletLedger } from './projections/pallet-ledger.mjs';
