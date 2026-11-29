// Between the two styles.
//
// The same file is `\\nas01\scans\2024\a.tif` for a workstation and `/mnt/scans/2024/a.tif` for the
// job host, where the share is mounted. The mount table says which share is mounted where:
// [{ share: '\\\\nas01\\scans', mount: '/mnt/scans' }, ...]; the first entry that covers a path
// decides.
import { posix, win32 } from 'node:path';
import { ValidationError } from '../util/errors.mjs';
import { requireList, requireQualified } from './style.mjs';

function readMounts(mounts) {
  requireList(mounts, 'BAD_MOUNT');
  return mounts.map((entry) => {
    if (entry === null || typeof entry !== 'object') throw new ValidationError('BAD_MOUNT', 'A mount is { share, mount }');
    requireQualified(entry.share, 'windows', 'BAD_MOUNT');
    requireQualified(entry.mount, 'posix', 'BAD_MOUNT');
    return entry;
  });
}

/**
 * A relative Windows path written the POSIX way.
 *
 *   toPosixStyle('2024\\03/..\\04\\a.tif')  -> '2024/04/a.tif'
 *
 * Throws ValidationError NOT_RELATIVE for a path with a root (a separator, a drive, a share).
 */
export function toPosixStyle(path) {
  if (win32.parse(path).root !== '') throw new ValidationError('NOT_RELATIVE', `Not a relative path: ${path}`);
  return win32.normalize(path).split(win32.sep).join(posix.sep);
}

/**
 * A relative POSIX path written the Windows way. A backslash is an ordinary character in a POSIX
 * name and cannot be carried over. Throws ValidationError NOT_RELATIVE for an absolute path,
 * NOT_PORTABLE for a path with a backslash in it.
 */
export function toWindowsStyle(path) {
  if (posix.isAbsolute(path)) throw new ValidationError('NOT_RELATIVE', `Not a relative path: ${path}`);
  if (path.includes(win32.sep)) throw new ValidationError('NOT_PORTABLE', `Cannot be written the Windows way: ${path}`);
  return posix.normalize(path).split(posix.sep).join(win32.sep);
}

/**
 * Where the job host finds a file that a workstation names by its share path; null when the path
 * is on no mounted share.
 *
 *   hostPath('\\\\NAS01\\Scans\\2024\\a.tif', [{ share: '\\\\nas01\\scans', mount: '/mnt/scans' }])  -> '/mnt/scans/2024/a.tif'
 *
 * Throws ValidationError BAD_BASE (path not fully qualified), BAD_MOUNT.
 */
export function hostPath(path, mounts) {
  requireQualified(path, 'windows');
  for (const { share, mount } of readMounts(mounts)) {
    const way = win32.relative(share, path);
    if (way === '..' || way.startsWith('..\\') || win32.isAbsolute(way)) continue;
    return posix.join(mount, ...way.split(win32.sep));
  }
  return null;
}

/**
 * The share path of a file on the job host; null when the path is under no mount point.
 * Throws ValidationError BAD_BASE (path not absolute), BAD_MOUNT.
 */
export function workstationPath(path, mounts) {
  requireQualified(path, 'posix');
  for (const { share, mount } of readMounts(mounts)) {
    const way = posix.relative(mount, path);
    if (way === '..' || way.startsWith('../')) continue;
    return win32.join(share, ...way.split(posix.sep));
  }
  return null;
}
