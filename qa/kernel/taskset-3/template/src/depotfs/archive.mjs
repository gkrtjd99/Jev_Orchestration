// Locations in the scan archive.
//
// Scanned waybills and customs papers are kept as one image per page under the archive root:
// <root>/<year>/<group>/<reference>-p<page>.tif, where the group is the first three digits of the
// reference's running number. The archive is mounted on the job host (POSIX paths).
import { posix } from 'node:path';
import { ValidationError } from '../util/errors.mjs';

const REFERENCE = /^[A-Z]{2}-(\d{4})-(\d{6})$/;
const PAGE_FILE = /^([A-Z]{2}-\d{4}-\d{6})-p(\d{3})$/;

const isCount = (value) => Number.isInteger(value) && value >= 1;
const requireAbsolute = (path) => {
  if (!posix.isAbsolute(path)) throw new ValidationError('BAD_BASE', `Not an absolute path: ${path}`);
};

/**
 * Where the scan of one page is kept.
 *
 *   scanLocation('/archive', 'HL-2024-000123', 7)  -> '/archive/2024/000/HL-2024-000123-p007.tif'
 *
 * Throws ValidationError: BAD_BASE (root not absolute), BAD_REFERENCE, BAD_PAGE (not 1 to 999).
 */
export function scanLocation(root, reference, page) {
  requireAbsolute(root);
  const match = typeof reference === 'string' ? REFERENCE.exec(reference) : null;
  if (match === null) throw new ValidationError('BAD_REFERENCE', `Not a document reference: ${String(reference)}`);
  if (!isCount(page) || page > 999) throw new ValidationError('BAD_PAGE', `Not a page number: ${String(page)}`);
  return posix.join(root, match[1], match[2].slice(0, 3), `${reference}-p${String(page).padStart(3, '0')}.tif`);
}

/**
 * Which page of which document a path in the archive is: { reference, page }, or null when the
 * path is not where scanLocation would put that page. Throws ValidationError BAD_BASE when root
 * or path is not absolute.
 */
export function scanAt(root, path) {
  requireAbsolute(root);
  requireAbsolute(path);
  const match = PAGE_FILE.exec(posix.basename(path, '.tif'));
  if (match === null) return null;
  const page = Number(match[2]);
  if (page < 1 || posix.relative(scanLocation(root, match[1], page), path) !== '') return null;
  return { reference: match[1], page };
}

/**
 * The path under which an older revision of a file is kept next to it.
 *
 *   revisionPath('/archive/2024/000/HL-2024-000123-p007.tif', 2)  -> '/archive/2024/000/HL-2024-000123-p007.r2.tif'
 *
 * Throws ValidationError BAD_REVISION for anything but a whole number from 1.
 */
export function revisionPath(path, revision) {
  if (!isCount(revision)) throw new ValidationError('BAD_REVISION', `Not a revision: ${String(revision)}`);
  const { root, dir, name, ext } = posix.parse(path);
  return posix.format({ root, dir, name: `${name}.r${revision}`, ext });
}

/**
 * Where a file from an intake tree goes in the archive: the same place relative to the archive
 * root as it has relative to the intake root.
 *
 *   mirrorPath('/intake/station-4', '/intake/station-4/2024/a.tif', '/archive')  -> '/archive/2024/a.tif'
 *
 * Throws ValidationError: BAD_BASE (a path is not absolute), OUTSIDE_ROOT (the file is not inside
 * the intake root).
 */
export function mirrorPath(sourceRoot, source, targetRoot) {
  requireAbsolute(sourceRoot);
  requireAbsolute(source);
  requireAbsolute(targetRoot);
  const way = posix.relative(sourceRoot, source);
  if (way === '' || way === '..' || way.startsWith('../')) throw new ValidationError('OUTSIDE_ROOT', `Not inside ${sourceRoot}: ${source}`);
  return posix.resolve(targetRoot, way);
}
