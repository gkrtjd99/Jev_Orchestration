// A value as text.
//
// This is what the rest of the subsystem is built on. The text is the one the platform's inspector
// produces, and callers depend on it character by character: tickets are compared with earlier
// tickets, audit lines are parsed again by the archive job, and screens have fixed widths.
import { inspect } from 'node:util';
import { ValidationError } from '../util/errors.mjs';
import { fixedOptions, renderOptions } from './options.mjs';
import { profile } from './profiles.mjs';

/**
 * The method name under which a caller's object can supply its own rendering:
 *
 *   class Pallet {
 *     [RENDER_HOOK](depth, options, render) { return `Pallet<${render(this.items, options)}>`; }
 *   }
 *
 * `depth` is the number of levels left, `options` the options in force, and `render` renders a
 * value with the options given to it. A hook may return text (used as it is) or any other value
 * (rendered in its place).
 */
export const RENDER_HOOK = inspect.custom;

/**
 * Any value as text, with the options of options.mjs.
 *
 *   render({ dock: 7, pallets: ['P-1', 'P-2'] })   -> "{ dock: 7, pallets: [ 'P-1', 'P-2' ] }"
 *
 * Throws ValidationError BAD_OPTION. Whatever a value's own hook throws is passed on.
 */
export function render(value, options = {}) {
  return inspect(value, renderOptions(options));
}

/**
 * A value on as few lines as possible, whatever its size (a text with line breaks inside a value
 * is written with escapes, so most values end up on one line).
 */
export function renderLine(value, options = {}) {
  return inspect(value, fixedOptions(options, { compact: true, breakLength: Infinity }));
}

/** A value with every entry of every object and list on a line of its own. */
export function renderBlock(value, options = {}) {
  return inspect(value, fixedOptions(options, { compact: false }));
}

/**
 * A value with the options of a named profile (profiles.mjs), optionally with overrides.
 * Throws ValidationError UNKNOWN_PROFILE, BAD_OPTION.
 */
export function renderAs(profileName, value, overrides = {}) {
  return inspect(value, profile(profileName, overrides));
}

/**
 * Every value of a list, each as its own text.
 * Throws ValidationError BAD_LIST when `values` is not a list, BAD_OPTION.
 */
export function renderEach(values, options = {}) {
  if (!Array.isArray(values)) throw new ValidationError('BAD_LIST', 'A list of values is required');
  const checked = renderOptions(options);
  return values.map((value) => inspect(value, checked));
}
