import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  countByExtension, fileLink, fromMappedDrive, groupByFolder, hostPath, isLinkInside, linkName, linkPath, matchesPattern,
  pathSegments, relink, routeFile, samePlace, selectPaths, sharePath, sortPaths, startOf, toMappedDrive, toPosixStyle,
  toWindowsStyle, uniquePaths, workstationPath,
} from '../src/depotfs/index.mjs';

const code = (fn) => {
  try { fn(); } catch (error) { return `${error.name} ${error.code}`; }
  return 'no error';
};
const MAPPINGS = [{ drive: 'S', share: '\\\\nas01\\scans' }, { drive: 'x', share: '\\\\nas01\\exports' }];
const MOUNTS = [{ share: '\\\\nas01\\scans', mount: '/mnt/scans' }, { share: '\\\\nas01\\exports', mount: '/exports' }];

test('startOf says what a Windows path starts from', () => {
  assert.deepEqual(startOf('//nas01/scans/2024'), { kind: 'share', root: '//nas01/scans/', server: 'nas01', share: 'scans' });
  assert.deepEqual(startOf('s:\\scans'), { kind: 'drive', root: 's:\\', drive: 'S' });
  assert.deepEqual(startOf('S:scans'), { kind: 'drive-relative', root: 'S:', drive: 'S' });
  assert.deepEqual(startOf('\\scans'), { kind: 'rooted', root: '\\' });
  assert.deepEqual(startOf('scans\\2024'), { kind: 'relative', root: '' });
  assert.deepEqual(startOf('\\\\.\\pipe\\labels'), { kind: 'device', root: '\\\\.\\pipe\\', device: 'pipe' });
});

test('share paths and mapped drives', () => {
  assert.equal(sharePath('nas01', 'scans', ['2024', '..', '2025/in']), '\\\\nas01\\scans\\2025\\in');
  assert.equal(code(() => sharePath('nas01', 'sc/ans', [])), 'ValidationError BAD_SHARE');
  assert.equal(samePlace('S:\\Scans\\2024\\', 's:/scans/2024'), true);
  assert.equal(samePlace('S:\\scans', 'T:\\scans'), false);
  assert.equal(toMappedDrive('\\\\NAS01\\scans\\2024\\a.tif', MAPPINGS), 'S:\\2024\\a.tif');
  assert.equal(toMappedDrive('\\\\nas01\\exports', MAPPINGS), 'X:\\');
  assert.equal(toMappedDrive('\\\\nas02\\scans\\a.tif', MAPPINGS), null);
  assert.equal(fromMappedDrive('s:\\2024\\a.tif', MAPPINGS), '\\\\nas01\\scans\\2024\\a.tif');
  assert.equal(fromMappedDrive('C:\\2024\\a.tif', MAPPINGS), null);
  assert.equal(code(() => toMappedDrive('S:2024', MAPPINGS)), 'ValidationError BAD_BASE');
  assert.equal(code(() => toMappedDrive('S:\\2024', [{ drive: 'SS', share: '\\\\nas01\\scans' }])), 'ValidationError BAD_MAPPING');
});

test('share paths and the mount points of the job host', () => {
  assert.equal(hostPath('\\\\NAS01\\Scans\\2024\\a.tif', MOUNTS), '/mnt/scans/2024/a.tif');
  assert.equal(hostPath('\\\\nas01\\other\\a.tif', MOUNTS), null);
  assert.equal(workstationPath('/exports/dhl/2024/03/07/manifest.csv', MOUNTS), '\\\\nas01\\exports\\dhl\\2024\\03\\07\\manifest.csv');
  assert.equal(workstationPath('/var/tmp/a', MOUNTS), null);
  assert.equal(toPosixStyle('2024\\03/..\\04\\a.tif'), '2024/04/a.tif');
  assert.equal(toWindowsStyle('2024/03/../04/a.tif'), '2024\\04\\a.tif');
  assert.equal(code(() => toPosixStyle('S:2024')), 'ValidationError NOT_RELATIVE');
  assert.equal(code(() => toWindowsStyle('2024/a\\b')), 'ValidationError NOT_PORTABLE');
});

test('file links of paths and back', () => {
  assert.equal(fileLink('/archive/2024/way bill.tif', 'posix'), 'file:///archive/2024/way%20bill.tif');
  assert.equal(fileLink('\\\\nas01\\scans\\2024\\a.tif', 'windows'), 'file://nas01/scans/2024/a.tif');
  assert.equal(fileLink('S:\\scans\\a#1.tif', 'windows'), 'file:///S:/scans/a%231.tif');
  assert.equal(linkPath('file://nas01/scans/2024/a.tif', 'windows'), '\\\\nas01\\scans\\2024\\a.tif');
  assert.equal(linkPath('file:///archive/2024/way%20bill.tif', 'posix'), '/archive/2024/way bill.tif');
  assert.equal(code(() => linkPath('file://nas01/scans/a.tif', 'posix')), 'TypeError ERR_INVALID_FILE_URL_HOST');
  assert.equal(code(() => linkPath('https://depot.example/a.tif', 'posix')), 'TypeError ERR_INVALID_URL_SCHEME');
  assert.equal(linkName('file:///S:/scans/2024/a.tif', 'windows'), 'a.tif');
  assert.equal(isLinkInside('file:///archive/2024/a.tif', '/archive', 'posix'), true);
  assert.equal(isLinkInside('file:///exports/a.csv', '/archive', 'posix'), false);
  assert.equal(relink('FILE:///S:/scans/../a%20b.tif', 'windows'), 'file:///S:/a%20b.tif');
  assert.equal(code(() => relink('file:///archive/a.tif', 'windows')), 'ValidationError NOT_A_FILE_LINK');
});

test('patterns select and route files', () => {
  assert.equal(matchesPattern('/exports/dhl/2024/03/07/manifest.csv', '/exports/*/2024/**/*.csv', 'posix'), true);
  assert.equal(matchesPattern('/exports/dhl/2024/03/07/.partial.csv', '/exports/*/2024/**/*.csv', 'posix'), false);
  assert.equal(matchesPattern('s:\\scans\\2024\\a.tif', 's:/scans/*/*.tif', 'windows'), true);
  const files = ['/exports/dhl/a.csv', '/exports/dhl/a.tmp', '/exports/ups/b.csv', '/exports/ups/old/c.csv'];
  assert.deepEqual(selectPaths(files, ['/exports/**/*.csv'], ['**/old/**'], 'posix'), ['/exports/dhl/a.csv', '/exports/ups/b.csv']);
  const rules = [{ pattern: '**/*.{zpl,png}', queue: 'labels' }, { pattern: '/exports/**', queue: 'pickup' }];
  assert.equal(routeFile('/spool/zebra-1/00000001.zpl', rules, 'posix'), 'labels');
  assert.equal(routeFile('/exports/dhl/a.csv', rules, 'posix'), 'pickup');
  assert.equal(routeFile('/tmp/a.csv', rules, 'posix'), null);
});

test('lists of paths are grouped, counted, ordered and freed of repeats', () => {
  const files = ['/exports/dhl/b.csv', '/exports/dhl/a.CSV', '/exports/ups/c.xml', '/exports/dhl/readme'];
  assert.deepEqual(groupByFolder(files, 'posix'), [
    { folder: '/exports/dhl', names: ['b.csv', 'a.CSV', 'readme'] }, { folder: '/exports/ups', names: ['c.xml'] },
  ]);
  assert.deepEqual(countByExtension(files, 'posix'), [['', 1], ['.csv', 2], ['.xml', 1]]);
  assert.deepEqual(pathSegments('S:/scans//2024/', 'windows'), ['S:\\', 'scans', '2024']);
  assert.deepEqual(sortPaths(['/b', '/a/c', '/a', '/a/b/../a'], 'posix'), ['/a', '/a/b/../a', '/a/c', '/b']);
  assert.deepEqual(uniquePaths(['S:\\Scans\\a.tif', 's:/scans/./a.tif', 'S:\\scans\\b.tif'], 'windows'), ['S:\\Scans\\a.tif', 'S:\\scans\\b.tif']);
});
