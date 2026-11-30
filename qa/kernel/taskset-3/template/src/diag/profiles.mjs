// Named sets of options: one per place where rendered values end up.
import { ValidationError } from '../util/errors.mjs';
import { renderOptions } from './options.mjs';

const PROFILES = Object.freeze({
  // Support tickets: read by people, wide, deep enough for a nested payload, stable key order.
  ticket: renderOptions({ depth: 4, breakLength: 100, sorted: true, maxArrayLength: 50, maxStringLength: 2000 }),
  // Audit lines: one entry per line of the audit file whenever the value allows it.
  audit: renderOptions({ depth: 3, compact: true, breakLength: Infinity, maxArrayLength: 20, maxStringLength: 200 }),
  // Operator screens: narrow, shallow, large numbers readable.
  screen: renderOptions({ depth: 3, compact: 1, breakLength: 60, numericSeparator: true, maxArrayLength: 30, maxStringLength: 400 }),
  // Full dumps attached to an incident: everything, one entry per line.
  dump: renderOptions({ depth: null, compact: false, showHidden: true, maxArrayLength: null, maxStringLength: null }),
  // What goes to another system: the value as it is stored, never through a value's own hook.
  wire: renderOptions({ depth: 6, customInspect: false, breakLength: 120 }),
});

/** The names of the profiles. */
export const profileNames = () => Object.keys(PROFILES);

/**
 * The options of a profile, optionally with overrides on top.
 * Throws ValidationError UNKNOWN_PROFILE, BAD_OPTION.
 */
export function profile(name, overrides = {}) {
  if (typeof name !== 'string' || !Object.hasOwn(PROFILES, name)) {
    throw new ValidationError('UNKNOWN_PROFILE', 'No such profile');
  }
  renderOptions(overrides);
  return Object.freeze({ ...PROFILES[name], ...overrides });
}
