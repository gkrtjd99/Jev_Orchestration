// What leaves the portal is never the stored record itself.

export function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/** A frozen copy of a stored record (or of any plain data). */
export const view = (row) => deepFreeze(structuredClone(row));

const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What differs between two states of a record, looking at `fields` only: { field: { from, to } }.
 * `before` is null for a record that did not exist; its fields then count as null.
 */
export function diff(fields, before, after) {
  const changes = {};
  for (const field of fields) {
    const from = before === null ? null : before[field];
    const to = after[field];
    if (!sameValue(from, to)) changes[field] = { from: structuredClone(from), to: structuredClone(to) };
  }
  return changes;
}
