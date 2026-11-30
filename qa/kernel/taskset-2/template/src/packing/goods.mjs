// Kinds of goods, and which of them may travel in the same container.
//
// The table lists the pairs that have to be kept apart. Everything else may share a container,
// including two parcels of the same kind. Note that the table is about pairs: food may travel with
// general goods and general goods with chemicals, but food never with chemicals.

/** Every kind of goods a parcel can be declared as. */
export const GOODS = Object.freeze(['general', 'food', 'frozen', 'chemical', 'fragile', 'live']);

const KEEP_APART = Object.freeze([
  ['food', 'chemical'],
  ['frozen', 'chemical'],
  ['live', 'chemical'],
  ['live', 'frozen'],
  ['live', 'food'],
]);

export const isGoods = (value) => GOODS.includes(value);

/** Whether a parcel of kind `a` and a parcel of kind `b` may be in the same container. */
export function canShare(a, b) {
  return !KEEP_APART.some(([one, other]) => (one === a && other === b) || (one === b && other === a));
}

/** Whether goods of this kind have to travel in a refrigerated container. */
export const needsCold = (goods) => goods === 'frozen';
