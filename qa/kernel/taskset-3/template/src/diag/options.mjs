// The options every rendering function of this subsystem accepts, checked and completed.
import { ValidationError } from '../util/errors.mjs';

const DEFAULTS = Object.freeze({
  depth: 2,
  compact: 3,
  breakLength: 80,
  sorted: false,
  showHidden: false,
  maxArrayLength: 100,
  maxStringLength: 10000,
  numericSeparator: false,
  customInspect: true,
});

const isCount = (value) => Number.isInteger(value) && value >= 0;
const isFlag = (value) => typeof value === 'boolean';
const isLimit = (value) => value === null || value === Infinity || isCount(value);

const CHECKS = {
  depth: isLimit,
  compact: (value) => isFlag(value) || isCount(value),
  breakLength: (value) => value === Infinity || (Number.isInteger(value) && value >= 1),
  sorted: isFlag,
  showHidden: isFlag,
  maxArrayLength: isLimit,
  maxStringLength: isLimit,
  numericSeparator: isFlag,
  customInspect: isFlag,
};

/** The names of the options a caller may set, in the order the README lists them. */
export const optionNames = () => Object.keys(DEFAULTS);

/**
 * The complete, frozen set of options for one rendering: the defaults, then `overrides`.
 *
 *   depth             how many levels of nesting are written out; null or Infinity for all of them
 *   compact           true: as few lines as possible; false: one entry per line; a number n: the
 *                     innermost n levels share a line when they fit
 *   breakLength       the width a line may take before entries go on lines of their own
 *   sorted            entries of objects, maps and sets in the order of their text
 *   showHidden        also list what is not enumerable
 *   maxArrayLength    how many entries of lists, sets and maps are written; null or Infinity for all
 *   maxStringLength   how many characters of a text are written; null or Infinity for all
 *   numericSeparator  thousands separated by '_'
 *   customInspect     whether a value's own RENDER_HOOK method is used
 *
 * Colours are never used and getters are never called; neither can be switched on.
 * Throws ValidationError BAD_OPTION for an unknown name, a value of the wrong kind, or overrides
 * that are not a plain record.
 */
export function renderOptions(overrides = {}) {
  if (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new ValidationError('BAD_OPTION', 'Options are given as a record');
  }
  const options = { ...DEFAULTS };
  for (const name of Object.keys(overrides)) {
    if (!Object.hasOwn(CHECKS, name)) throw new ValidationError('BAD_OPTION', `Unknown option ${name}`);
    if (!CHECKS[name](overrides[name])) throw new ValidationError('BAD_OPTION', `Option ${name} has a value of the wrong kind`);
    options[name] = overrides[name];
  }
  options.getters = false;
  options.colors = false;
  return Object.freeze(options);
}

/**
 * Checked options with some of them set to fixed values afterwards, for the functions that do not
 * leave every choice to the caller. Throws ValidationError BAD_OPTION.
 */
export function fixedOptions(overrides, fixed) {
  return Object.freeze({ ...renderOptions(overrides), ...fixed });
}
