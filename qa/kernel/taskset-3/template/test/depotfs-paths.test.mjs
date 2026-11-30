import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STYLES, ancestorsOf, buildPath, commonFolder, confine, depthBelow, extensionOf, fileNameOf, folderOf, isInside, isQualified,
  isRooted, joinPath, locate, longPath, relativePath, separatorsOf, siblingOf, splitPath, stemOf, tidyPath, withExtension,
  withNameSuffix,
} from '../src/depotfs/index.mjs';

const code = (fn) => {
  try { fn(); } catch (error) { return `${error.name} ${error.code}`; }
  return 'no error';
};

test('there are two styles, each with its separators', () => {
  assert.deepEqual([...STYLES], ['posix', 'windows']);
  assert.deepEqual(separatorsOf('posix'), { separator: '/', delimiter: ':' });
  assert.deepEqual(separatorsOf('windows'), { separator: '\\', delimiter: ';' });
  assert.equal(code(() => separatorsOf('dos')), 'ValidationError BAD_STYLE');
  assert.equal(code(() => tidyPath('/a')), 'ValidationError BAD_STYLE');
});

test('tidyPath gives the normal spelling of a path', () => {
  assert.equal(tidyPath('/exports//dhl/./2024/../2025/', 'posix'), '/exports/dhl/2025/');
  assert.equal(tidyPath('exports/../../x', 'posix'), '../x');
  assert.equal(tidyPath('', 'posix'), '.');
  assert.equal(tidyPath('S:/scans\\2024\\..\\2025', 'windows'), 'S:\\scans\\2025');
  assert.equal(tidyPath('//nas01/scans/2024/..', 'windows'), '\\\\nas01\\scans\\');
  assert.equal(code(() => tidyPath(7, 'posix')), 'TypeError ERR_INVALID_ARG_TYPE');
});

test('joinPath puts parts together', () => {
  assert.equal(joinPath(['/spool', 'zebra-1', '../zebra-2', 'job.zpl'], 'posix'), '/spool/zebra-2/job.zpl');
  assert.equal(joinPath(['S:scans', '', '2024'], 'windows'), 'S:scans\\2024');
  assert.equal(joinPath(['S:\\', 'scans/2024'], 'windows'), 'S:\\scans\\2024');
  assert.equal(joinPath([], 'windows'), '.');
  assert.equal(code(() => joinPath('/spool', 'posix')), 'ValidationError BAD_PARTS');
});

test('folder, file name and extension of a path', () => {
  assert.equal(folderOf('/archive/2024/HL-2024-000123-p001.tif', 'posix'), '/archive/2024');
  assert.equal(folderOf('S:\\scans', 'windows'), 'S:\\');
  assert.equal(fileNameOf('/archive/2024/HL-2024-000123-p001.tif', 'posix'), 'HL-2024-000123-p001.tif');
  assert.equal(fileNameOf('/archive/2024/HL-2024-000123-p001.tif', 'posix', '.tif'), 'HL-2024-000123-p001');
  assert.equal(fileNameOf('S:\\scans\\2024\\', 'windows'), '2024');
  assert.equal(extensionOf('/exports/dhl/manifest.csv.gz', 'posix'), '.gz');
  assert.equal(extensionOf('/exports/dhl/.hidden', 'posix'), '');
  assert.equal(stemOf('S:\\scans\\waybill.pdf', 'windows'), 'waybill');
  assert.deepEqual(ancestorsOf('/exports/dhl/2024', 'posix'), ['/exports/dhl', '/exports', '/']);
  assert.deepEqual(ancestorsOf('S:\\scans\\2024', 'windows'), ['S:\\scans', 'S:\\']);
});

test('a path is taken apart and put together again', () => {
  assert.deepEqual(splitPath('S:\\scans\\2024\\waybill.pdf', 'windows'), {
    root: 'S:\\', dir: 'S:\\scans\\2024', base: 'waybill.pdf', ext: '.pdf', name: 'waybill',
  });
  assert.deepEqual(splitPath('/exports/dhl/manifest.csv', 'posix'), {
    root: '/', dir: '/exports/dhl', base: 'manifest.csv', ext: '.csv', name: 'manifest',
  });
  assert.equal(buildPath({ dir: '/exports/dhl', name: 'manifest', ext: 'csv' }, 'posix'), '/exports/dhl/manifest.csv');
  assert.equal(withExtension('/archive/2024/HL-2024-000123-p001.tif', 'pdf', 'posix'), '/archive/2024/HL-2024-000123-p001.pdf');
  assert.equal(withNameSuffix('/exports/dhl/manifest.csv', '-signed', 'posix'), '/exports/dhl/manifest-signed.csv');
  assert.equal(siblingOf('S:\\scans\\2024\\a.tif', 'b.tif', 'windows'), 'S:\\scans\\2024\\b.tif');
});

test('rooted and fully qualified paths', () => {
  assert.equal(isRooted('/exports', 'posix'), true);
  assert.equal(isRooted('exports', 'posix'), false);
  assert.equal(isRooted('\\scans', 'windows'), true);
  assert.equal(isQualified('\\scans', 'windows'), false);
  assert.equal(isQualified('S:scans', 'windows'), false);
  assert.equal(isQualified('S:\\scans', 'windows'), true);
  assert.equal(isQualified('\\\\nas01\\scans', 'windows'), true);
  assert.equal(longPath('S:\\scans\\2024', 'windows'), '\\\\?\\S:\\scans\\2024');
  assert.equal(longPath('\\\\nas01\\scans\\2024', 'windows'), '\\\\?\\UNC\\nas01\\scans\\2024');
  assert.equal(longPath('/archive/2024', 'posix'), '/archive/2024');
  assert.equal(code(() => longPath('scans', 'windows')), 'ValidationError BAD_BASE');
});

test('locate follows parts from a base', () => {
  assert.equal(locate('/exports/dhl', ['../ups', 'manifest.csv'], 'posix'), '/exports/ups/manifest.csv');
  assert.equal(locate('/exports/dhl', ['/archive', '2024'], 'posix'), '/archive/2024');
  assert.equal(locate('S:\\scans', ['2024', '\\inbox'], 'windows'), 'S:\\inbox');
  assert.equal(locate('S:\\scans', ['s:2024'], 'windows'), 's:\\scans\\2024');
  assert.equal(code(() => locate('exports', ['a'], 'posix')), 'ValidationError BAD_BASE');
  assert.equal(code(() => locate('S:\\scans', ['T:2024'], 'windows')), 'ValidationError FOREIGN_DRIVE');
  assert.equal(code(() => locate('/exports', 'a', 'posix')), 'ValidationError BAD_PARTS');
});

test('relative paths and containment', () => {
  assert.equal(relativePath('/exports/dhl/2024', '/exports/ups/in.csv', 'posix'), '../../ups/in.csv');
  assert.equal(relativePath('S:\\Scans\\2024', 's:\\scans\\2025\\a.tif', 'windows'), '..\\2025\\a.tif');
  assert.equal(relativePath('S:\\scans', 'T:\\scans', 'windows'), 'T:\\scans');
  assert.equal(isInside('/exports/dhl', '/exports/dhl/2024/a.csv', 'posix'), true);
  assert.equal(isInside('/exports/dhl', '/exports/dhl', 'posix'), false);
  assert.equal(isInside('/exports/dhl', '/exports/dhl-old/a.csv', 'posix'), false);
  assert.equal(depthBelow('/exports', '/exports/dhl/2024', 'posix'), 2);
  assert.equal(depthBelow('/exports', '/archive', 'posix'), -1);
  assert.equal(confine('/exports/dhl', 'in/../out/a.csv', 'posix'), '/exports/dhl/out/a.csv');
  assert.equal(code(() => confine('/exports/dhl', '../ups/a.csv', 'posix')), 'ValidationError OUTSIDE_ROOT');
  assert.equal(commonFolder(['/exports/dhl/2024/a.csv', '/exports/dhl/2025', '/exports/dhl/x/y/z'], 'posix'), '/exports/dhl');
  assert.equal(commonFolder(['S:\\scans\\a', 'T:\\scans\\a'], 'windows'), null);
});
