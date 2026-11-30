// The life of every pallet the depot has seen, for the claims desk.
//
//   { pallets: { [pallet]: {
//       status:     'stored' | 'shipped'
//       bay:        where it is, or where it was when it left
//       receivedAt: instant of the pallet.received event
//       shippedAt:  instant of the pallet.shipped event, null while it is stored
//       moves:      how often it changed bay
//       picks:      how many picks were taken off it
//       manifest:   [{ sku, units }] what is on it now, in the order of the delivery note; a SKU that
//                   a stock count found in addition is appended, a line that is picked empty stays with 0
//   } } }
//
// The ledger never forgets a pallet. Events for a pallet that is not stored (unknown, or already shipped),
// a second receipt of a known pallet and picks of more than the line carries are ignored.
import { defineProjection } from '../projection.mjs';

const stored = (state, id) => {
  const entry = state.pallets[id];
  return entry && entry.status === 'stored' ? entry : null;
};

export const palletLedger = defineProjection({
  name: 'pallet-ledger',
  version: 1,
  init: () => ({ pallets: {} }),
  handlers: {
    'pallet.received'(state, { data, at }) {
      if (state.pallets[data.pallet]) return;
      state.pallets[data.pallet] = {
        status: 'stored',
        bay: data.bay,
        receivedAt: at,
        shippedAt: null,
        moves: 0,
        picks: 0,
        manifest: [...data.lines],
      };
    },

    'pallet.moved'(state, { data }) {
      const entry = stored(state, data.pallet);
      if (!entry || entry.bay === data.bay) return;
      entry.bay = data.bay;
      entry.moves += 1;
    },

    'pallet.picked'(state, { data }) {
      const entry = stored(state, data.pallet);
      const line = entry?.manifest.find((candidate) => candidate.sku === data.sku);
      if (!line || line.units < data.units) return;
      line.units -= data.units;
      entry.picks += 1;
    },

    'pallet.adjusted'(state, { data }) {
      const entry = stored(state, data.pallet);
      if (!entry) return;
      const line = entry.manifest.find((candidate) => candidate.sku === data.sku);
      if (line) line.units = data.units;
      else entry.manifest.push({ sku: data.sku, units: data.units });
    },

    'pallet.shipped'(state, { data, at }) {
      const entry = stored(state, data.pallet);
      if (!entry) return;
      entry.status = 'shipped';
      entry.shippedAt = at;
    },
  },
});
