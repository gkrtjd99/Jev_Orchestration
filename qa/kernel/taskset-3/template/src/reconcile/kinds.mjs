// What kind of value a feeder handed over. Used by the import report ("the counts column of
// depot 4 arrives as a map of boxed numbers") and by callers that pick a rule per kind.
import { types } from 'node:util';

const boxedKind = (value) => {
  if (types.isNumberObject(value)) return 'boxed-number';
  if (types.isStringObject(value)) return 'boxed-string';
  if (types.isBooleanObject(value)) return 'boxed-boolean';
  if (types.isBigIntObject(value)) return 'boxed-bigint';
  return 'boxed-symbol';
};

const typedKind = (value) => {
  if (types.isBigInt64Array(value) || types.isBigUint64Array(value)) return 'typed-array-bigint';
  if (types.isFloat32Array(value) || types.isFloat64Array(value) || types.isFloat16Array(value)) return 'typed-array-float';
  return types.isUint8Array(value) || types.isUint8ClampedArray(value) ? 'bytes' : 'typed-array';
};

/**
 * The kind of a value: "null", the `typeof` of a primitive or function, or for objects one of
 * "array", "arguments", "boxed-number", "boxed-string", "boxed-boolean", "boxed-bigint",
 * "boxed-symbol", "date", "pattern", "error", "map", "set", "weak-map", "weak-set", "promise",
 * "shared-buffer", "buffer", "view", "bytes", "typed-array", "typed-array-float",
 * "typed-array-bigint", "record" (a plain object) and "instance" (any other object).
 * @param {unknown} value
 * @returns {string}
 */
export function kindOf(value) {
  if (value === null) return 'null';
  if (typeof value !== 'object') return typeof value;
  if (Array.isArray(value)) return 'array';
  if (types.isArgumentsObject(value)) return 'arguments';
  if (types.isBoxedPrimitive(value)) return boxedKind(value);
  if (types.isDate(value)) return 'date';
  if (types.isRegExp(value)) return 'pattern';
  if (types.isNativeError(value)) return 'error';
  if (types.isMap(value)) return 'map';
  if (types.isSet(value)) return 'set';
  if (types.isWeakMap(value)) return 'weak-map';
  if (types.isWeakSet(value)) return 'weak-set';
  if (types.isPromise(value)) return 'promise';
  if (types.isSharedArrayBuffer(value)) return 'shared-buffer';
  if (types.isArrayBuffer(value)) return 'buffer';
  if (types.isDataView(value)) return 'view';
  if (types.isTypedArray(value)) return typedKind(value);
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype ? 'record' : 'instance';
}

/**
 * How often each kind occurs among the values, as a plain record ordered by first occurrence.
 * @param {Iterable<unknown>} values
 * @returns {Record<string, number>}
 */
export function kindCounts(values) {
  const counts = {};
  for (const value of values) {
    const kind = kindOf(value);
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return counts;
}
