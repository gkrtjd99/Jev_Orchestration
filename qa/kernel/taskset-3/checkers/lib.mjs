// Helpers for the per-task check files in probes/. Model-authored synthetic material.
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const settle = (promises) => Promise.allSettled(promises);
export const fulfilled = (results) => results.filter((r) => r.status === 'fulfilled');
export const rejectedWith = (results, code) => results.filter((r) => r.status === 'rejected' && r.reason?.code === code);
export function throwsCode(fn, code, name) {
  try { fn(); } catch (error) { return error?.code === code && (name === undefined || error?.name === name); }
  return false;
}
export async function rejectsCode(promiseOrFn, code, name) {
  try { await (typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn); } catch (error) { return error?.code === code && (name === undefined || error?.name === name); }
  return false;
}
