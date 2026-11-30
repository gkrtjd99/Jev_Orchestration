import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createNumbering, createQuotaLedger, createRegistry, currentHolidays, currentRates, currentSchedule, isValidNumber,
  mergeStatistics, parseEntryLine, parseEntrySheet, statisticalRecords, summarize, validateDeclaration,
} from '../src/customs/index.mjs';

const schedule = currentSchedule();
const rates = currentRates();
const holidays = currentHolidays();
const code = (fn) => { try { fn(); } catch (error) { return error.code; } return undefined; };

const sheet = `
# consignment HLCU-4471, broker Daehan Customs Service
1 | 8471.30.0000 | CN | 50 EA | 100 KG | 110 KG | 30,000.00 | Notebook computers
2 | 6109.10.0000 | VN | 1,200 EA | 200 KG | 220 KG | 9,200.00 | Cotton T-shirts

`;
const sheetLines = () => {
  const lines = parseEntrySheet(sheet);
  lines[1].preference = { agreement: 'RCEP', certificate: { number: 'VN-2026-000381', issuedOn: '2026-02-20' } };
  return lines;
};
const declaration = (extra = {}) => ({
  importerId: 'KR-204-81-12345', acceptedAt: '2026-03-10T10:30:00+09:00', arrivalDate: '2026-03-05',
  incoterm: 'FOB', currency: 'USD',
  freight: { amount: '600.00', currency: 'USD' }, insurance: { amount: '90.00', currency: 'USD' },
  lines: sheetLines(), ...extra,
});
const at = (day, time = '11:00:00') => `2026-03-${day}T${time}+09:00`;

test('an entry sheet becomes the lines of a declaration', () => {
  const lines = parseEntrySheet(sheet);
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[1], {
    lineNo: 2, hsCode: '6109.10.0000', origin: 'VN',
    quantity: { value: '1200', unit: 'EA' }, netWeight: { value: '200', unit: 'KG' }, grossWeight: { value: '220', unit: 'KG' },
    invoiceValue: '9200.00', description: 'Cotton T-shirts',
  });
  assert.equal(parseEntryLine('7|0901.21|BR|500 KG|500 KG|512.5 KG|4100|Roasted coffee').lineNo, 7);
  assert.equal(code(() => parseEntryLine('7|0901.21|BR|500 KG|500 KG|512.5 KG|4100')), 'MALFORMED_ENTRY_LINE');
  assert.equal(code(() => parseEntryLine('x|0901.21|BR|500 KG|500 KG|512.5 KG|4100|Roasted coffee')), 'MALFORMED_ENTRY_LINE');
  assert.equal(code(() => parseEntryLine('7|0901.21|BR|500|500 KG|512.5 KG|4100|Roasted coffee')), 'MALFORMED_ENTRY_LINE');
  assert.deepEqual(validateDeclaration(declaration()), []);
});

test('everything that is wrong with a declaration is reported', () => {
  const lines = parseEntrySheet(sheet);
  const bad = declaration({
    importerId: ' ', acceptedAt: '2026-03-10 10:30', incoterm: 'FAS', freight: { amount: '600.005', currency: 'USD' },
    lines: [
      { ...lines[0], hsCode: '8471.3', origin: 'China' },
      { ...lines[1], lineNo: 1, netWeight: { value: '0', unit: 'KG' }, invoiceValue: '9200.123' },
      { ...lines[1], lineNo: 3, grossWeight: { value: '180', unit: 'KG' }, quantity: { value: '12', unit: 'BOX' } },
    ],
  });
  assert.deepEqual(validateDeclaration(bad), [
    { path: 'importerId', code: 'MISSING_IMPORTER' },
    { path: 'acceptedAt', code: 'INVALID_INSTANT' },
    { path: 'incoterm', code: 'UNKNOWN_INCOTERM' },
    { path: 'freight.amount', code: 'INVALID_AMOUNT' },
    { path: 'lines[0].hsCode', code: 'INVALID_HS_CODE' },
    { path: 'lines[0].origin', code: 'INVALID_COUNTRY' },
    { path: 'lines[1].lineNo', code: 'DUPLICATE_LINE_NO' },
    { path: 'lines[1].netWeight', code: 'INVALID_WEIGHT' },
    { path: 'lines[1].invoiceValue', code: 'INVALID_AMOUNT' },
    { path: 'lines[2].quantity', code: 'INVALID_QUANTITY' },
    { path: 'lines[2].grossWeight', code: 'GROSS_BELOW_NET' },
  ]);
  assert.deepEqual(validateDeclaration({ ...declaration(), lines: [] }), [{ path: 'lines', code: 'NO_LINES' }]);
});

test('declaration numbers carry office, year, sequence and a check digit', () => {
  const numbering = createNumbering('040');
  const first = numbering.next('2026-03-10');
  const second = numbering.next('2026-03-11');
  assert.match(first, /^04026000001\d$/);
  assert.match(second, /^04026000002\d$/);
  assert.equal(isValidNumber(first), true);
  assert.equal(isValidNumber(second), true);
  assert.equal(isValidNumber(`${first.slice(0, 11)}${(Number(first[11]) + 1) % 10}`), false);
  assert.equal(isValidNumber('04026000001'), false);
  assert.match(createNumbering('112').next('2026-03-10'), /^11226000001\d$/);
  assert.equal(code(() => createNumbering('40')), 'INVALID_OFFICE');
});

test('a declaration is lodged, assessed, paid and released', () => {
  const registry = createRegistry({ officeCode: '040', schedule });
  const id = registry.register(declaration());
  assert.deepEqual(registry.get(id).status, 'draft');
  assert.equal(registry.get(id).number, null);
  const number = registry.lodge(id, at('10'));
  assert.equal(isValidNumber(number), true);
  const assessment = registry.assess(id, { rates, holidays }, at('10', '14:00:00'));
  assert.equal(assessment.totals.total, '6447972');
  assert.deepEqual(registry.pay(id, '2000000', at('12')), { paid: '2000000', outstanding: '4447972', status: 'assessed' });
  assert.equal(code(() => registry.pay(id, '4447973', at('13'))), 'OVERPAYMENT');
  assert.equal(code(() => registry.pay(id, '0', at('13'))), 'INVALID_AMOUNT');
  assert.equal(code(() => registry.release(id, at('13'))), 'INVALID_TRANSITION');
  assert.deepEqual(registry.pay(id, '4447972', at('20')), { paid: '6447972', outstanding: '0', status: 'paid' });
  registry.release(id, at('21'));
  const snapshot = registry.get(id);
  assert.equal(snapshot.status, 'released');
  assert.equal(snapshot.number, number);
  assert.equal(snapshot.paid, '6447972');
  assert.deepEqual(snapshot.history.map((step) => `${step.from}>${step.to}`), ['draft>lodged', 'lodged>assessed', 'assessed>paid', 'paid>released']);
  assert.equal(snapshot.history[0].at, at('10'));
});

test('operations out of turn are refused', () => {
  const registry = createRegistry({ officeCode: '040', schedule });
  const id = registry.register(declaration());
  assert.equal(code(() => registry.assess(id, { rates, holidays }, at('10'))), 'INVALID_TRANSITION');
  assert.equal(code(() => registry.pay(id, '1000', at('10'))), 'INVALID_TRANSITION');
  assert.equal(code(() => registry.amend(id, { incoterm: 'CIF' }, at('10'))), 'INVALID_TRANSITION');
  assert.equal(code(() => registry.lodge('D99', at('10'))), 'UNKNOWN_DECLARATION');
  assert.equal(code(() => registry.lodge(id, 'yesterday')), 'INVALID_INSTANT');
  assert.equal(code(() => registry.register(declaration({ lines: [] }))), 'INVALID_DECLARATION');
  registry.lodge(id, at('10'));
  assert.equal(code(() => registry.lodge(id, at('10'))), 'INVALID_TRANSITION');
  registry.cancel(id, at('11'));
  assert.equal(registry.get(id).status, 'cancelled');
  assert.equal(code(() => registry.assess(id, { rates, holidays }, at('11'))), 'INVALID_TRANSITION');
  const draft = registry.register(declaration());
  registry.cancel(draft, at('11'));
  assert.equal(code(() => registry.lodge(draft, at('12'))), 'INVALID_TRANSITION');
});

test('a lodged declaration can be amended', () => {
  const registry = createRegistry({ officeCode: '040', schedule });
  const id = registry.register(declaration());
  const number = registry.lodge(id, at('10'));
  assert.equal(registry.amend(id, { incoterm: 'CIF', freight: undefined }, at('11')), 2);
  const snapshot = registry.get(id);
  assert.equal(snapshot.version, 2);
  assert.equal(snapshot.number, number);
  assert.equal(snapshot.status, 'lodged');
  assert.equal(snapshot.declaration.incoterm, 'CIF');
  assert.equal(code(() => registry.amend(id, { currency: 'XXX' }, at('11'))), 'INVALID_DECLARATION');
  assert.equal(registry.get(id).version, 2);
  const assessment = registry.assess(id, { rates, holidays }, at('12'));
  assert.equal(assessment.totals.customsValue, '56267680');
  registry.pay(id, '1000', at('12'));
  assert.equal(code(() => registry.amend(id, { incoterm: 'FOB' }, at('13'))), 'PAYMENT_STARTED');
});

test('goods with findings are not released, and the register draws on the quota', () => {
  const quotas = createQuotaLedger([{ id: 'RICE-TEST-C', prefix: '1006', year: 2026, amount: '400', unit: 'T', inQuotaPercent: '5', outOfQuotaPercent: '513' }]);
  const registry = createRegistry({ officeCode: '040', schedule });
  const lines = [
    { lineNo: 1, hsCode: '1006.30.0000', origin: 'TH', quantity: { value: '20', unit: 'T' }, netWeight: { value: '20', unit: 'T' }, grossWeight: { value: '20.4', unit: 'T' }, invoiceValue: '12000.00' },
    { lineNo: 2, hsCode: '3004.20.0000', origin: 'DE', quantity: { value: '400', unit: 'EA' }, netWeight: { value: '60', unit: 'KG' }, grossWeight: { value: '61.2', unit: 'KG' }, invoiceValue: '18000.00' },
  ];
  const id = registry.register(declaration({ incoterm: 'CIF', freight: undefined, insurance: undefined, lines }));
  registry.lodge(id, at('10'));
  const assessment = registry.assess(id, { rates, holidays, quotas }, at('10'));
  assert.equal(quotas.remaining('RICE-TEST-C'), '380000');
  assert.deepEqual(assessment.findings, [{ lineNo: 2, code: 'LICENCE_REQUIRED', prefix: '3004' }]);
  registry.pay(id, assessment.totals.total, at('11'));
  assert.equal(code(() => registry.release(id, at('12'))), 'RELEASE_BLOCKED');
  assert.equal(registry.get(id).status, 'paid');
});

test('the monthly statement and the trade statistics', () => {
  const registry = createRegistry({ officeCode: '040', schedule });
  const first = registry.register(declaration());
  const second = registry.register(declaration({ importerId: 'KR-110-86-00717', acceptedAt: '2026-03-24T09:15:00+09:00' }));
  const later = registry.register(declaration({ acceptedAt: '2026-04-06T09:15:00+09:00' }));
  const draft = registry.register(declaration());
  for (const id of [first, second, later]) {
    registry.lodge(id, at('25'));
    registry.assess(id, { rates, holidays }, at('25'));
  }
  assert.equal(registry.list().length, 4);
  assert.deepEqual(registry.list({ status: 'draft' }).map((snapshot) => snapshot.id), [draft]);
  assert.deepEqual(registry.list({ importerId: 'KR-110-86-00717' }).map((snapshot) => snapshot.id), [second]);
  const statement = summarize(registry.list(), '2026-03', schedule);
  assert.equal(statement.count, 2);
  assert.deepEqual(statement.totals, { customsValue: '114450394', duty: '1104177', excise: '0', vat: '11555455', fee: '228901', total: '12888533' });
  assert.deepEqual(statement.byChapter, [
    { chapter: '61', customsValue: '27604443', duty: '1104177' },
    { chapter: '84', customsValue: '86845951', duty: '0' },
  ]);
  assert.deepEqual(statement.byOrigin.map((row) => row.origin), ['VN', 'CN']);
  assert.deepEqual(summarize(registry.list(), '2026-05', schedule), {
    month: '2026-05', count: 0,
    totals: { customsValue: '0', duty: '0', excise: '0', vat: '0', fee: '0', total: '0' },
    byChapter: [], byOrigin: [],
  });
  const records = registry.list({ status: 'assessed' }).flatMap((snapshot) => statisticalRecords(snapshot, schedule));
  assert.equal(records.length, 6);
  assert.deepEqual(records[1], { month: '2026-03', hsCode: '6109100000', origin: 'VN', netMassKg: '200', value: '13810159' });
  assert.deepEqual(mergeStatistics(records, 'KRW').map((record) => `${record.month} ${record.hsCode} ${record.origin} ${record.netMassKg}`), [
    '2026-03 6109100000 VN 400', '2026-03 8471300000 CN 200', '2026-04 6109100000 VN 200', '2026-04 8471300000 CN 100',
  ]);
});
