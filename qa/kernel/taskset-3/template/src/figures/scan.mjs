// Lines of figures as the scanners and the weighbridge deliver them.
import { ValidationError } from '../util/errors.mjs';
import { text } from './guard.mjs';

const UNIT_TEXT = /([A-Za-z%]+[0-9]?)\s*$/;

/**
 * The cells of a scanned line (separated by semicolons, bars or tabs), each with the figure it
 * holds. A cell that is not a figure is kept, with `ok` false, so that the clerk can correct it.
 */
export function scanFigures(line) {
  return text(line).split(/[;|\t]/).map((cell) => {
    const value = Number(cell);
    return { text: cell.trim(), value, ok: !Number.isNaN(value) };
  });
}

/** A measure as typed, '12.5kg' or '3.2e3 lb': the figure it starts with and the unit it ends with. */
export function scanMeasure(source) {
  const value = parseFloat(text(source));
  if (Number.isNaN(value)) throw new ValidationError('NO_FIGURE', 'The text does not start with a figure');
  const unit = UNIT_TEXT.exec(source);
  return { value, unit: unit ? unit[1] : '' };
}
