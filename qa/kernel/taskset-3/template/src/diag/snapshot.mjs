// Snapshots: the complete, stable text of a value, kept next to a regression case and compared
// with the next run.
import { inspect } from 'node:util';
import { ValidationError } from '../util/errors.mjs';
import { renderOptions } from './options.mjs';

const OPTIONS = renderOptions({ depth: null, compact: false, sorted: true, maxArrayLength: null, maxStringLength: null, breakLength: 100 });
const isName = (value) => typeof value === 'string' && /^[a-z][a-z0-9-]*$/.test(value);

/**
 * The snapshot of one value: a comment line with the name, then the value in full with sorted
 * keys and one entry per line, then a line break.
 *
 *   snapshot('empty-dock', { dock: 7, pallets: [] })   -> "// empty-dock\n{\n  dock: 7,\n  pallets: []\n}\n"
 *
 * Throws ValidationError BAD_NAME unless the name is lower-case letters, digits and dashes.
 */
export function snapshot(name, value) {
  if (!isName(name)) throw new ValidationError('BAD_NAME', 'A snapshot name is lower-case letters, digits and dashes');
  return `// ${name}\n${inspect(value, OPTIONS)}\n`;
}

/**
 * The snapshots of every entry of a record, in the order of their names, separated by an empty line.
 * Throws ValidationError BAD_SNAPSHOTS when `values` is not a plain record, BAD_NAME.
 */
export function snapshotAll(values) {
  if (values === null || typeof values !== 'object' || Array.isArray(values)) {
    throw new ValidationError('BAD_SNAPSHOTS', 'A record of named values is required');
  }
  const names = Object.keys(values).sort();
  return names.map((name) => snapshot(name, values[name])).join('\n');
}
