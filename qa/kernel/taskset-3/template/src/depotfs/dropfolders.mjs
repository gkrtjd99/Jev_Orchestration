// Export drop folders.
//
// Every carrier has a folder under the export root on the job host. The nightly export writes
// its files to <root>/<carrier>/<yyyy>/<mm>/<dd>/<file>, and the carrier's pick-up job reads them
// from there. The job host is a POSIX machine, so these paths are always POSIX paths.
import posix from 'node:path/posix';
import { ValidationError } from '../util/errors.mjs';

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function readDay(day) {
  const match = typeof day === 'string' ? DAY.exec(day) : null;
  if (match === null || Number(match[2]) < 1 || Number(match[2]) > 12 || Number(match[3]) < 1 || Number(match[3]) > 31) {
    throw new ValidationError('BAD_DAY', `Not a day: ${String(day)}`);
  }
  return match.slice(1, 4);
}

// A name that is one path segment and nothing else: no separators, not "." or "..".
function isPlainName(name) {
  return typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && posix.basename(name) === name && !name.includes('/');
}

/**
 * The folder a carrier's export files of one day go to.
 *
 *   dropFolder('/exports', 'dhl', '2024-03-07')  -> '/exports/dhl/2024/03/07'
 *
 * Throws ValidationError: BAD_BASE (root not absolute), BAD_CARRIER (not a plain folder name), BAD_DAY.
 */
export function dropFolder(root, carrier, day) {
  if (!posix.isAbsolute(root)) throw new ValidationError('BAD_BASE', `Not an absolute path: ${root}`);
  if (!isPlainName(carrier)) throw new ValidationError('BAD_CARRIER', `Not a carrier folder: ${String(carrier)}`);
  return posix.join(root, carrier.toLowerCase(), ...readDay(day));
}

/**
 * The path of one export file. Whatever folders the given file name carries are dropped: only its
 * last segment is used.
 *
 *   dropFile('/exports', 'DHL', '2024-03-07', 'out/manifest.csv')  -> '/exports/dhl/2024/03/07/manifest.csv'
 *
 * Throws what dropFolder throws, and ValidationError BAD_NAME when no usable file name is left.
 */
export function dropFile(root, carrier, day, fileName) {
  const folder = dropFolder(root, carrier, day);
  const name = posix.basename(fileName);
  if (name === '' || name === '.' || name === '..') throw new ValidationError('BAD_NAME', `Not a file name: ${fileName}`);
  return posix.join(folder, name);
}

/**
 * What a path under the export root is: { carrier, day, file, extension } (the extension in lower
 * case, without its dot), or null when the path is not that of an export file.
 * Throws ValidationError BAD_BASE when root or path is not absolute.
 */
export function readDropPath(root, path) {
  if (!posix.isAbsolute(root) || !posix.isAbsolute(path)) throw new ValidationError('BAD_BASE', 'Absolute paths are required');
  const segments = posix.relative(root, path).split(posix.sep);
  if (segments.length !== 5 || segments.includes('..') || segments.includes('')) return null;
  const [carrier, year, month, date, file] = segments;
  const day = `${year}-${month}-${date}`;
  if (!DAY.test(day)) return null;
  return { carrier, day, file, extension: posix.extname(file).slice(1).toLowerCase() };
}
