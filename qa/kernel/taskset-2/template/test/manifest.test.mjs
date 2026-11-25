import test from 'node:test';
import assert from 'node:assert/strict';
import { importManifest } from '../src/manifest/importer.mjs';
import { formatReport } from '../src/manifest/report.mjs';

const HEADER = 'shipment_id,consignee,weight,pieces,declared_value,ready_date,notes';
const manifest = (...lines) => [HEADER, ...lines].join('\n');
const codeOf = (fn) => {
  try { fn(); } catch (error) { return error.code; }
  return null;
};

test('a plain manifest is imported row by row', () => {
  const result = importManifest(manifest(
    'HB-1001,Acme Trading,12.5 kg,3,1250.50,2026-03-05,fragile',
    'HB-1002,Borealis Paper,800,,,,',
  ));
  assert.deepEqual(result.shipments, [
    { line: 2, id: 'HB-1001', consignee: 'Acme Trading', weightGrams: 12500, pieces: 3, valueCents: 125050, readyDate: '2026-03-05', notes: 'fragile' },
    { line: 3, id: 'HB-1002', consignee: 'Borealis Paper', weightGrams: 800000, pieces: 1, valueCents: null, readyDate: null, notes: '' },
  ]);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.summary, { records: 2, imported: 2, rejected: 0, totalWeightGrams: 812500, totalPieces: 4, totalValueCents: 125050 });
});

test('header names: other names, case, separators, unknown columns, any order', () => {
  const result = importManifest('Gross-Weight;Colour;Receiver;Shipment ID\n40;blue;Cho Logistics;hb-2001\n', { delimiter: ';' });
  assert.deepEqual(result.shipments.map((s) => [s.id, s.consignee, s.weightGrams]), [['HB-2001', 'Cho Logistics', 40000]]);
});

test('quoted fields hold delimiters, quotes and line breaks', () => {
  const result = importManifest(manifest(
    'HB-1001,"Kim, Lee & Co",5,,,,"says ""this side up"""',
    'HB-1002, "Dock 4" ,6,,,,"gate code 4411\nring twice"',
  ));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.shipments.map((s) => [s.consignee, s.notes]), [
    ['Kim, Lee & Co', 'says "this side up"'],
    ['Dock 4', 'gate code 4411\nring twice'],
  ]);
});

test('unquoted fields lose the spaces around them, quoted notes keep theirs', () => {
  const result = importManifest(manifest('  HB-1001 ,  Acme Trading  , 7 ,,,,  call first  ', 'HB-1002,Acme Trading,7,,,,"  call first  "'));
  assert.deepEqual(result.shipments.map((s) => [s.id, s.consignee, s.notes]), [['HB-1001', 'Acme Trading', 'call first'], ['HB-1002', 'Acme Trading', '  call first  ']]);
});

test('blank lines are skipped and still counted', () => {
  const result = importManifest(manifest('HB-1001,Acme Trading,5', '', '   ', 'HB-1002,Acme Trading,heavy', 'HB-1003,Acme Trading,6') + '\n\n');
  assert.deepEqual(result.shipments.map((s) => s.line), [2, 6]);
  assert.deepEqual(result.errors, [{ line: 5, field: 'weight', code: 'INVALID_WEIGHT' }]);
  assert.equal(result.summary.records, 3);
});

test('CRLF line ends', () => {
  const result = importManifest(`${HEADER}\r\nHB-1001,Acme Trading,5\r\nHB-1002,Acme Trading,nothing\r\n`);
  assert.deepEqual(result.shipments.map((s) => [s.line, s.id, s.weightGrams]), [[2, 'HB-1001', 5000]]);
  assert.deepEqual(result.errors, [{ line: 3, field: 'weight', code: 'INVALID_WEIGHT' }]);
});

test('weights in kg, g, t and lb', () => {
  const weights = ['12.5 kg', '500g', '2 T', '1 lb', '0.5 LB', '0.25'];
  const result = importManifest(manifest(...weights.map((weight, i) => `HB-300${i},Acme Trading,${weight}`)));
  assert.deepEqual(result.shipments.map((s) => s.weightGrams), [12500, 500, 2000000, 454, 227, 250]);
  const bad = ['12 stone', '-5 kg', '1e3', '.5', '5.', '0', '41 t', '1,5'];
  const rejected = importManifest(manifest(...bad.map((weight, i) => `HB-400${i},Acme Trading,"${weight}"`)));
  assert.deepEqual(rejected.errors.map((e) => e.code), bad.map(() => 'INVALID_WEIGHT'));
});

test('every problem of a row is reported, in column order', () => {
  const result = importManifest(manifest('HB-1001,,heavy,0,12.345,2026-02-30,', 'NO,Acme Trading,5,2.5,abc,05/03/2026,', ',Acme Trading,,,,,'));
  assert.deepEqual(result.errors, [
    { line: 2, field: 'consignee', code: 'MISSING_VALUE' },
    { line: 2, field: 'weight', code: 'INVALID_WEIGHT' },
    { line: 2, field: 'pieces', code: 'INVALID_PIECES' },
    { line: 2, field: 'declared_value', code: 'INVALID_VALUE' },
    { line: 2, field: 'ready_date', code: 'INVALID_DATE' },
    { line: 3, field: 'shipment_id', code: 'INVALID_ID' },
    { line: 3, field: 'pieces', code: 'INVALID_PIECES' },
    { line: 3, field: 'declared_value', code: 'INVALID_VALUE' },
    { line: 3, field: 'ready_date', code: 'INVALID_DATE' },
    { line: 4, field: 'shipment_id', code: 'MISSING_VALUE' },
    { line: 4, field: 'weight', code: 'MISSING_VALUE' },
  ]);
  assert.deepEqual(result.summary, { records: 3, imported: 0, rejected: 3, totalWeightGrams: 0, totalPieces: 0, totalValueCents: 0 });
});

test('an id is accepted once, and not at all when the system has it', () => {
  const result = importManifest(manifest('HB-1001,Acme Trading,5', 'hb-1001,Acme Trading,6', 'HB-1002,Acme Trading,7', 'HB-1003,Acme Trading,8'), { knownIds: ['HB-1002'] });
  assert.deepEqual(result.shipments.map((s) => s.id), ['HB-1001', 'HB-1003']);
  assert.deepEqual(result.errors, [
    { line: 3, field: 'shipment_id', code: 'DUPLICATE_ID' },
    { line: 4, field: 'shipment_id', code: 'ALREADY_IMPORTED' },
  ]);
});

test('short rows, trailing empty fields and rows that are too long', () => {
  const result = importManifest(manifest('HB-1001,Acme Trading,5', 'HB-1002,Acme Trading,6,2,,,,,,', 'HB-1003,Acme Trading,7,2,,,,surplus', 'HB-1004,Acme Trading'));
  assert.deepEqual(result.shipments.map((s) => [s.id, s.pieces]), [['HB-1001', 1], ['HB-1002', 2]]);
  assert.deepEqual(result.errors, [
    { line: 4, field: null, code: 'TOO_MANY_FIELDS' },
    { line: 5, field: 'weight', code: 'MISSING_VALUE' },
  ]);
});

test('names are stored in normalisation form C with single spaces', () => {
  const result = importManifest(manifest('HB-1001,Café   Noir\tSARL,5', 'HB-1002,한진 해운,5'));
  assert.deepEqual(result.shipments.map((s) => s.consignee), ['Café Noir SARL', '한진 해운']);
});

test('full-width digits and units in weights and piece counts', () => {
  const result = importManifest(manifest('HB-1001,부산 물류,１２．５ｋｇ,３', 'HB-1002,부산 물류,５００　ｇ,'));
  assert.deepEqual(result.shipments.map((s) => [s.weightGrams, s.pieces]), [[12500, 3], [500, 1]]);
});

test('bytes: UTF-8 with or without byte order mark, nothing else', () => {
  const text = manifest('HB-1001,Müller & Söhne,5');
  const plain = new TextEncoder().encode(text);
  const marked = new Uint8Array([0xef, 0xbb, 0xbf, ...plain]);
  assert.deepEqual(importManifest(plain).shipments.map((s) => s.consignee), ['Müller & Söhne']);
  assert.deepEqual(importManifest(marked), importManifest(plain));
  const latin1 = Uint8Array.from(text, (ch) => ch.charCodeAt(0));
  assert.equal(codeOf(() => importManifest(latin1)), 'INVALID_ENCODING');
});

test('files that cannot be read at all', () => {
  assert.equal(codeOf(() => importManifest('')), 'EMPTY_MANIFEST');
  assert.equal(codeOf(() => importManifest('\n  \n')), 'EMPTY_MANIFEST');
  assert.equal(codeOf(() => importManifest('shipment_id,weight\n')), 'MISSING_COLUMN');
  assert.equal(codeOf(() => importManifest('id,shipment,consignee,weight\n')), 'DUPLICATE_COLUMN');
  assert.equal(codeOf(() => importManifest(manifest(), { delimiter: '|' })), 'INVALID_DELIMITER');
  assert.throws(() => importManifest(manifest('HB-1001,Acme Trading,5', 'HB-1002,"Acme" Trading,5')), { name: 'ValidationError', code: 'BAD_QUOTING', line: 3 });
  assert.throws(() => importManifest(manifest('HB-1001,Acme Trading,5', '', 'HB-1002,"Acme Trading,5')), { name: 'ValidationError', code: 'UNTERMINATED_QUOTE', line: 4 });
});

test('the report for the partner', () => {
  const result = importManifest(manifest('HB-1001,Acme Trading,1234.567,2,1250.50', 'HB-1002,Acme Trading,heavy', 'HB-1003,Acme Trading,5,,,,,x'));
  assert.equal(formatReport(result, { name: 'acme-0305.csv' }), [
    'acme-0305.csv: 3 records, 1 imported, 2 rejected',
    'total 1,234.567 kg in 2 pieces, declared 1,250.50',
    'line 3: weight INVALID_WEIGHT',
    'line 4: TOO_MANY_FIELDS',
  ].join('\n'));
});
