import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LABEL_FORMATS, dropFile, dropFolder, mirrorPath, readDropPath, revisionPath, scanAt, scanLocation, searchCandidates,
  searchFolders, searchPath, spoolFile, spoolJob,
} from '../src/depotfs/index.mjs';

const code = (fn) => {
  try { fn(); } catch (error) { return `${error.name} ${error.code}`; }
  return 'no error';
};

test('export files go to the drop folder of their carrier and day', () => {
  assert.equal(dropFolder('/exports', 'dhl', '2024-03-07'), '/exports/dhl/2024/03/07');
  assert.equal(dropFile('/exports', 'DHL', '2024-03-07', 'out/manifest.csv'), '/exports/dhl/2024/03/07/manifest.csv');
  assert.equal(code(() => dropFolder('exports', 'dhl', '2024-03-07')), 'ValidationError BAD_BASE');
  assert.equal(code(() => dropFolder('/exports', '../dhl', '2024-03-07')), 'ValidationError BAD_CARRIER');
  assert.equal(code(() => dropFolder('/exports', 'dhl', '2024-13-07')), 'ValidationError BAD_DAY');
  assert.equal(code(() => dropFile('/exports', 'dhl', '2024-03-07', 'out/..')), 'ValidationError BAD_NAME');
});

test('a path under the export root is read back', () => {
  assert.deepEqual(readDropPath('/exports', '/exports/dhl/2024/03/07/manifest.CSV'), {
    carrier: 'dhl', day: '2024-03-07', file: 'manifest.CSV', extension: 'csv',
  });
  assert.equal(readDropPath('/exports', '/exports/dhl/2024/03/manifest.csv'), null);
  assert.equal(readDropPath('/exports', '/archive/dhl/2024/03/07/manifest.csv'), null);
});

test('scans have their place in the archive', () => {
  assert.equal(scanLocation('/archive', 'HL-2024-000123', 7), '/archive/2024/000/HL-2024-000123-p007.tif');
  assert.deepEqual(scanAt('/archive', '/archive/2024/000/HL-2024-000123-p007.tif'), { reference: 'HL-2024-000123', page: 7 });
  assert.equal(scanAt('/archive', '/archive/2023/000/HL-2024-000123-p007.tif'), null);
  assert.equal(code(() => scanLocation('/archive', 'HL-24-123', 1)), 'ValidationError BAD_REFERENCE');
  assert.equal(code(() => scanLocation('/archive', 'HL-2024-000123', 0)), 'ValidationError BAD_PAGE');
  assert.equal(revisionPath('/archive/2024/000/HL-2024-000123-p007.tif', 2), '/archive/2024/000/HL-2024-000123-p007.r2.tif');
  assert.equal(mirrorPath('/intake/station-4', '/intake/station-4/2024/a.tif', '/archive'), '/archive/2024/a.tif');
  assert.equal(code(() => mirrorPath('/intake/station-4', '/intake/station-5/a.tif', '/archive')), 'ValidationError OUTSIDE_ROOT');
});

test('label jobs have their file in the spool', () => {
  assert.deepEqual([...LABEL_FORMATS], ['zpl', 'pdf', 'png']);
  assert.equal(spoolFile('/var/spool/labels', 'zebra-1', 4711, 'zpl'), '/var/spool/labels/zebra-1/00004711.zpl');
  assert.deepEqual(spoolJob('/var/spool/labels/zebra-1/00004711.zpl'), { printer: 'zebra-1', job: 4711, format: 'zpl' });
  assert.equal(spoolJob('/var/spool/labels/zebra-1/4711.zpl'), null);
  assert.equal(code(() => spoolFile('/var/spool/labels', 'zebra/1', 1, 'zpl')), 'ValidationError BAD_PRINTER');
  assert.equal(code(() => spoolFile('/var/spool/labels', 'zebra-1', 1, 'gif')), 'ValidationError BAD_FORMAT');
});

test('search paths are lists of folders', () => {
  assert.deepEqual(searchFolders('/opt/labels/bin::/usr/bin/:/opt/labels/./bin', 'posix'), ['/opt/labels/bin', '/usr/bin/']);
  assert.deepEqual(searchFolders('C:\\Tools;C:/Tools/zpl', 'windows'), ['C:\\Tools', 'C:\\Tools\\zpl']);
  assert.equal(searchPath(['/opt/labels/bin', '/usr//bin'], 'posix'), '/opt/labels/bin:/usr/bin');
  assert.equal(code(() => searchPath(['/opt/a:b'], 'posix')), 'ValidationError BAD_SEARCH_PATH');
  assert.deepEqual(searchCandidates('C:\\Tools;D:\\Zebra\\', 'zpl.exe', 'windows'), ['C:\\Tools\\zpl.exe', 'D:\\Zebra\\zpl.exe']);
});
