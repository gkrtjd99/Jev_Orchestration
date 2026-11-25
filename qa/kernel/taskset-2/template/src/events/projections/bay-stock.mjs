// What is in which bay.
//
//   { bays:    { [bay]: { [sku]: units } }          only what is there: no zero entries, no empty bays
//     pallets: { [pallet]: { bay, lines: { [sku]: units } } }   the pallets that are in the depot
//     skipped: number of pallet events that could not be applied }
//
// An event that cannot be applied (a pallet the depot does not have, a pick of more units than the pallet
// carries, a pallet that is received a second time) is counted in `skipped` and changes nothing else.
import { defineProjection } from '../projection.mjs';

const EMPTY = Object.freeze({ bays: {}, pallets: {}, skipped: 0 });

/** Adds `units` (which may be negative) of a SKU to a bay and tidies up entries that reach zero. */
function shift(bays, bay, sku, units) {
  if (units === 0) return;
  const shelf = bays[bay] ?? (bays[bay] = {});
  const next = (shelf[sku] ?? 0) + units;
  if (next === 0) delete shelf[sku];
  else shelf[sku] = next;
  if (Object.keys(shelf).length === 0) delete bays[bay];
}

export const bayStock = defineProjection({
  name: 'bay-stock',
  version: 2,
  init: () => ({ ...EMPTY }),
  handlers: {
    'pallet.received'(state, { data }) {
      if (state.pallets[data.pallet]) { state.skipped += 1; return; }
      const lines = {};
      for (const { sku, units } of data.lines) {
        lines[sku] = units;
        shift(state.bays, data.bay, sku, units);
      }
      state.pallets[data.pallet] = { bay: data.bay, lines };
    },

    'pallet.moved'(state, { data }) {
      const pallet = state.pallets[data.pallet];
      if (!pallet) { state.skipped += 1; return; }
      if (pallet.bay === data.bay) return;
      for (const [sku, units] of Object.entries(pallet.lines)) {
        shift(state.bays, pallet.bay, sku, -units);
        shift(state.bays, data.bay, sku, units);
      }
      pallet.bay = data.bay;
    },

    'pallet.picked'(state, { data }) {
      const pallet = state.pallets[data.pallet];
      if (!pallet || (pallet.lines[data.sku] ?? 0) < data.units) { state.skipped += 1; return; }
      pallet.lines[data.sku] -= data.units;
      if (pallet.lines[data.sku] === 0) delete pallet.lines[data.sku];
      shift(state.bays, pallet.bay, data.sku, -data.units);
    },

    'pallet.adjusted'(state, { data }) {
      const pallet = state.pallets[data.pallet];
      if (!pallet) { state.skipped += 1; return; }
      const difference = data.units - (pallet.lines[data.sku] ?? 0);
      if (data.units === 0) delete pallet.lines[data.sku];
      else pallet.lines[data.sku] = data.units;
      shift(state.bays, pallet.bay, data.sku, difference);
    },

    'pallet.shipped'(state, { data }) {
      const pallet = state.pallets[data.pallet];
      if (!pallet) { state.skipped += 1; return; }
      for (const [sku, units] of Object.entries(pallet.lines)) shift(state.bays, pallet.bay, sku, -units);
      delete state.pallets[data.pallet];
    },
  },
});
