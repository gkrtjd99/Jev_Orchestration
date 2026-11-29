// The shares of the Windows workstations.
//
// The packing stations and the front office see the depot's folders as shares of the file server
// (\\nas01\scans) or as drive letters mapped to them (S:). Paths arrive here in every spelling
// people type and tools write: forward slashes, doubled separators, device prefixes.
import win32 from 'node:path/win32';
import { ValidationError } from '../util/errors.mjs';
import { requireList, requireQualified } from './style.mjs';

/**
 * What a Windows path starts from:
 *
 *   { kind: 'share', root, server, share }   \\nas01\scans\2024
 *   { kind: 'device', root, device }         \\.\pipe\labels, \\?\C:\deep\tree
 *   { kind: 'drive', root, drive }           S:\scans          (drive letter in upper case)
 *   { kind: 'drive-relative', root, drive }  S:scans
 *   { kind: 'rooted', root }                 \scans
 *   { kind: 'relative', root: '' }           scans\2024
 *
 * `root` is the root as the path spells it.
 */
export function startOf(path) {
  const { root } = win32.parse(path);
  if (root === '') return { kind: 'relative', root };
  if (root.length === 1) return { kind: 'rooted', root };
  if (root[1] === ':') return { kind: root.length === 2 ? 'drive-relative' : 'drive', root, drive: root[0].toUpperCase() };
  const [server, share] = win32.normalize(root).split(win32.sep).filter((segment) => segment !== '');
  if (server === '.' || server === '?') return { kind: 'device', root, device: share };
  return { kind: 'share', root, server, share };
}

const isName = (text) => typeof text === 'string' && text !== '' && !/[\\/]/.test(text);

/**
 * A path on a share.
 *
 *   sharePath('nas01', 'scans', ['2024', '..', '2025/in'])  -> '\\\\nas01\\scans\\2025\\in'
 *
 * Throws ValidationError BAD_SHARE when server or share is not a name, BAD_PARTS when parts is
 * not a list.
 */
export function sharePath(server, share, parts) {
  if (!isName(server) || !isName(share)) throw new ValidationError('BAD_SHARE', 'Server and share are names');
  return win32.join(`\\\\${server}\\${share}`, ...requireList(parts, 'BAD_PARTS'));
}

/**
 * Whether two fully qualified Windows paths name the same place (letter case and the spelling of
 * separators do not matter). Throws ValidationError BAD_BASE when one is not fully qualified.
 */
export function samePlace(first, second) {
  requireQualified(first, 'windows');
  requireQualified(second, 'windows');
  return win32.relative(first, second) === '';
}

function readMappings(mappings) {
  requireList(mappings, 'BAD_MAPPING');
  return mappings.map((mapping) => {
    const drive = mapping?.drive;
    if (typeof drive !== 'string' || !/^[A-Za-z]$/.test(drive)) throw new ValidationError('BAD_MAPPING', 'A mapping needs a drive letter');
    requireQualified(mapping.share, 'windows', 'BAD_MAPPING');
    return { drive: drive.toUpperCase(), share: mapping.share };
  });
}

const leaves = (way) => way === '..' || way.startsWith('..\\') || win32.isAbsolute(way);

/**
 * The path a workstation uses for a file on a share, given its drive mappings
 * ([{ drive: 'S', share: '\\\\nas01\\scans' }, ...]): the first mapping whose share the path is
 * in decides. Null when no mapping covers the path.
 *
 *   toMappedDrive('\\\\NAS01\\scans\\2024\\a.tif', [{ drive: 'S', share: '\\\\nas01\\scans' }])  -> 'S:\\2024\\a.tif'
 *
 * Throws ValidationError BAD_BASE (path not fully qualified), BAD_MAPPING.
 */
export function toMappedDrive(path, mappings) {
  requireQualified(path, 'windows');
  for (const { drive, share } of readMappings(mappings)) {
    const way = win32.relative(share, path);
    if (!leaves(way)) return win32.join(`${drive}:\\`, way);
  }
  return null;
}

/**
 * The reverse: the share path behind a path on a mapped drive, or null when the path is not on a
 * mapped drive. Throws as toMappedDrive does.
 */
export function fromMappedDrive(path, mappings) {
  requireQualified(path, 'windows');
  for (const { drive, share } of readMappings(mappings)) {
    const way = win32.relative(`${drive}:\\`, path);
    if (!leaves(way)) return win32.join(share, way);
  }
  return null;
}
