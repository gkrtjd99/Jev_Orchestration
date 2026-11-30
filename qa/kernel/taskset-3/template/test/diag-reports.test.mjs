import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  failureChain, failureHeadline, fieldRows, payloadDump, payloadPreview, payloadWire, recordTable, renderChange, renderFailure,
  sameText, screenValue, snapshot, snapshotAll, ticketBody, ticketSubject,
} from '../src/diag/index.mjs';

const code = (fn) => {
  try { fn(); } catch (error) { return `${error.name} ${error.code}`; }
  return 'no error';
};
const failure = (message, extra = {}) => {
  const error = new Error(message);
  error.stack = `Error: ${message}\n    at place (depot/place.mjs:10:5)`;
  return Object.assign(error, extra);
};

test('failures', () => {
  const error = failure('dock D7 is closed', { code: 'DOCK_CLOSED' });
  assert.equal(renderFailure(error), "Error: dock D7 is closed\n    at place (depot/place.mjs:10:5) {\n  code: 'DOCK_CLOSED'\n}");
  assert.equal(failureHeadline(error), 'Error: dock D7 is closed');
  assert.equal(failureHeadline(error, 12), 'Error: do...');
  assert.equal(failureHeadline('plain text'), 'plain text');
  assert.deepEqual(failureChain(failure('outer', { cause: failure('inner') })), ['Error: outer', 'Error: inner']);
  assert.equal(code(() => failureHeadline(error, 3)), 'ValidationError BAD_WIDTH');
});

test('tickets', () => {
  const body = ticketBody(failure('scan failed'), { dock: 7, pallet: { id: 'P-9' } });
  assert.equal(body, "Summary: Error: scan failed\n\nFailure:\n  Error: scan failed\n      at place (depot/place.mjs:10:5)\n\nContext:\n  dock: 7\n  pallet: { id: 'P-9' }\n");
  assert.equal(ticketBody('timeout'), "Summary: timeout\n\nFailure:\n  'timeout'\n");
  assert.equal(ticketSubject('docks', 'dock %s rejected %d pallets', 'D7', 3), '[docks] dock D7 rejected 3 pallets');
  assert.equal(code(() => ticketBody('x', [])), 'ValidationError BAD_CONTEXT');
  assert.equal(code(() => ticketSubject('', 'x')), 'ValidationError BAD_AREA');
});

test('screens and tables', () => {
  assert.equal(screenValue({ parcels: 1250000 }), '{ parcels: 1_250_000 }');
  assert.deepEqual(fieldRows({ id: 'P-9', weight: 412.5, tags: ['cold', 'fragile'] }), ["id     : 'P-9'", 'weight : 412.5', "tags   : [ 'cold', 'fragile' ]"]);
  assert.equal(recordTable([{ id: 'P-9', kg: 412.5 }, { id: 'P-10', kg: 80 }], ['id', 'kg']), "id      kg\n------  -----\n'P-9'   412.5\n'P-10'     80");
  assert.equal(code(() => screenValue(1, 5)), 'ValidationError BAD_WIDTH');
  assert.equal(code(() => fieldRows([])), 'ValidationError BAD_RECORD');
  assert.equal(code(() => recordTable([{}], [])), 'ValidationError BAD_COLUMNS');
  assert.equal(code(() => recordTable([1], ['a'])), 'ValidationError BAD_RECORD_LIST');
});

test('payloads', () => {
  assert.equal(payloadPreview({ scans: [1, 2, 3, 4] }, { items: 2 }), '{ scans: [ 1, 2, ... 2 more items ] }');
  assert.equal(payloadPreview({ note: 'left at the gate' }, { chars: 4 }), "{ note: 'left'... 12 more characters }");
  assert.equal(payloadDump({ ids: [1] }), '{\n  ids: [\n    1,\n    [length]: 1\n  ]\n}');
  assert.equal(payloadWire({ ids: [1] }), '{ ids: [ 1 ] }');
  assert.equal(code(() => payloadPreview({}, { items: -1 })), 'ValidationError BAD_LIMIT');
  assert.equal(code(() => payloadPreview({}, { lines: 3 })), 'ValidationError BAD_LIMIT');
});

test('changes and snapshots', () => {
  assert.equal(renderChange({ dock: 7, state: 'open' }, { dock: 7, state: 'closed' }), "  {\n    dock: 7,\n-   state: 'open'\n+   state: 'closed'\n  }");
  assert.equal(renderChange(1, 1), '  1');
  assert.equal(sameText({ a: 1 }, { a: 1 }), true);
  assert.equal(sameText({ a: 1 }, { a: 2 }), false);
  assert.equal(snapshot('empty-dock', { dock: 7, pallets: [] }), '// empty-dock\n{\n  dock: 7,\n  pallets: []\n}\n');
  assert.equal(snapshotAll({ b: 1, a: 'x' }), "// a\n'x'\n\n// b\n1\n");
  assert.equal(code(() => snapshot('Empty Dock', 1)), 'ValidationError BAD_NAME');
  assert.equal(code(() => snapshotAll(null)), 'ValidationError BAD_SNAPSHOTS');
});
