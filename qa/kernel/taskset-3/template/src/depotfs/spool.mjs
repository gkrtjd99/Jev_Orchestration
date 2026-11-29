// The label spool and the search path of the print tools.
//
// A label job is a file <spool>/<printer>/<job number, eight digits>.<format>. The spooler runs on
// the job host; the search path helpers also serve the Windows packing stations, whose tool
// folders are listed the Windows way (separated by ";").
import path from 'node:path';
import { ValidationError } from '../util/errors.mjs';
import { flavour, requireList } from './style.mjs';

const posix = path.posix;

/** The formats a label job can have. */
export const LABEL_FORMATS = Object.freeze(['zpl', 'pdf', 'png']);

/**
 * The file of a label job.
 *
 *   spoolFile('/var/spool/labels', 'zebra-1', 4711, 'zpl')  -> '/var/spool/labels/zebra-1/00004711.zpl'
 *
 * Throws ValidationError: BAD_BASE (spool folder not absolute), BAD_PRINTER (not a plain folder
 * name), BAD_JOB (not a whole number from 1 to 99999999), BAD_FORMAT.
 */
export function spoolFile(spool, printer, job, format) {
  if (!posix.isAbsolute(spool)) throw new ValidationError('BAD_BASE', `Not an absolute path: ${spool}`);
  if (typeof printer !== 'string' || printer === '' || printer === '.' || printer === '..' || posix.basename(printer) !== printer || printer.includes('/')) {
    throw new ValidationError('BAD_PRINTER', `Not a printer name: ${String(printer)}`);
  }
  if (!Number.isInteger(job) || job < 1 || job > 99999999) throw new ValidationError('BAD_JOB', `Not a job number: ${String(job)}`);
  if (!LABEL_FORMATS.includes(format)) throw new ValidationError('BAD_FORMAT', `Not a label format: ${String(format)}`);
  return posix.join(spool, printer, `${String(job).padStart(8, '0')}.${format}`);
}

/**
 * The job a spool file belongs to: { printer, job, format }, or null when the path does not end
 * in <printer>/<eight digits>.<format>.
 */
export function spoolJob(file) {
  const extension = posix.extname(file);
  const number = posix.basename(file, extension);
  const printer = posix.basename(posix.dirname(file));
  if (!LABEL_FORMATS.includes(extension.slice(1)) || !/^\d{8}$/.test(number) || Number(number) === 0) return null;
  if (printer === '' || printer === '.' || printer === '..') return null;
  return { printer, job: Number(number), format: extension.slice(1) };
}

/**
 * The folders of a search path, each in its normal spelling, without empty entries and without
 * repeats (the first one stays).
 *
 *   searchFolders('/opt/labels/bin::/usr/bin/:/opt/labels/./bin', 'posix')  -> ['/opt/labels/bin', '/usr/bin/']
 */
export function searchFolders(text, style) {
  const paths = flavour(style);
  if (typeof text !== 'string') throw new ValidationError('BAD_SEARCH_PATH', 'A search path is text');
  const folders = [];
  for (const entry of text.split(paths.delimiter)) {
    if (entry === '') continue;
    const folder = paths.normalize(entry);
    if (!folders.includes(folder)) folders.push(folder);
  }
  return folders;
}

/**
 * A search path from a list of folders. Throws ValidationError BAD_SEARCH_PATH when `folders` is
 * not a list or a folder contains the character that separates the entries.
 */
export function searchPath(folders, style) {
  const paths = flavour(style);
  requireList(folders, 'BAD_SEARCH_PATH');
  return folders.map((folder) => {
    const tidy = paths.normalize(folder);
    if (tidy.includes(paths.delimiter)) throw new ValidationError('BAD_SEARCH_PATH', `Cannot be listed in a search path: ${folder}`);
    return tidy;
  }).join(paths.delimiter);
}

/** The candidates for a tool: its name in every folder of a search path, in order. */
export function searchCandidates(text, name, style) {
  const paths = flavour(style);
  return searchFolders(text, style).map((folder) => paths.join(folder, name));
}
