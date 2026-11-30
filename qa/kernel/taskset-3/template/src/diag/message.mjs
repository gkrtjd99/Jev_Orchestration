// Messages: a template with placeholders, filled with values.
//
//   %s text        %d number      %i whole number     %f decimal number     %j JSON
//   %O a value as render() shows it         %o a value with its hidden parts, four levels deep
//   %c takes a value and writes nothing     %% a percent sign
//
// A placeholder without a value stays as it is; values without a placeholder are appended,
// separated by spaces, text as it is and everything else as render() shows it.
import { format, formatWithOptions } from 'node:util';
import { ValidationError } from '../util/errors.mjs';
import { renderOptions } from './options.mjs';

/**
 * A message from a template and values.
 *
 *   message('dock %s holds %d pallets', 'D7', 12)   -> 'dock D7 holds 12 pallets'
 *   message('weights', [120, 80])                   -> 'weights [ 120, 80 ]'
 *
 * The first argument does not have to be text; without a template all values are joined.
 */
export function message(...parts) {
  return format(...parts);
}

/**
 * A message whose values are rendered with the given options (options.mjs).
 *
 *   messageWith({ numericSeparator: true }, '%d parcels', 1250000)   -> '1_250_000 parcels'
 *
 * Throws ValidationError BAD_OPTION.
 */
export function messageWith(options, ...parts) {
  return formatWithOptions(renderOptions(options), ...parts);
}

const LEVELS = ['debug', 'info', 'warn', 'error'];

/**
 * One line for the operations log: the level in capitals, padded to five characters, then the
 * message.
 *
 *   logLine('warn', 'dock %s is over capacity by %d%%', 'D7', 12)   -> 'WARN  dock D7 is over capacity by 12%'
 *
 * Throws ValidationError BAD_LEVEL.
 */
export function logLine(level, ...parts) {
  if (!LEVELS.includes(level)) throw new ValidationError('BAD_LEVEL', 'The level is one of debug, info, warn, error');
  return `${level.toUpperCase().padEnd(5)} ${format(...parts)}`;
}
