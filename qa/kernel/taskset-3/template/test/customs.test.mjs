import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocatePayment, apportion, assessDeclaration, checkRestrictions, computeDuty, computeExcise, computeVat, convert,
  createQuotaLedger, currentHolidays, currentRates, currentSchedule, evaluatePreference, filingPenalty, findTariff,
  formatAmount, lateInterest, membersOf, mostSpecific, normalizeHs, paymentDueDate, processingFee,
  qualifiesForDeMinimis, quotaDuty, refundForClaim, renderAssessment, rollForward, storageCharge, toBase,
  toKilograms, valueDeclaration, vatRateFor,
} from '../src/customs/index.mjs';

const schedule = currentSchedule();
const rates = currentRates();
const holidays = currentHolidays();
const code = (fn) => { try { fn(); } catch (error) { return error.code; } return undefined; };

const kg = (value) => ({ value, unit: 'KG' });
const pieces = (value) => ({ value, unit: 'EA' });
const computers = (extra = {}) => ({
  lineNo: 1, hsCode: '8471.30.0000', description: 'Notebook computers', origin: 'CN',
  quantity: pieces('50'), netWeight: kg('100'), grossWeight: kg('110'), invoiceValue: '30000.00', ...extra,
});
const shirts = (extra = {}) => ({
  lineNo: 2, hsCode: '6109.10.0000', description: 'Cotton T-shirts', origin: 'VN',
  quantity: pieces('1200'), netWeight: kg('200'), grossWeight: kg('220'), invoiceValue: '9200.00',
  preference: { agreement: 'RCEP', certificate: { number: 'VN-2026-000381', issuedOn: '2026-02-20' } }, ...extra,
});
const declaration = (extra = {}) => ({
  importerId: 'KR-204-81-12345', acceptedAt: '2026-03-10T10:30:00+09:00', arrivalDate: '2026-03-05',
  incoterm: 'FOB', currency: 'USD',
  freight: { amount: '600.00', currency: 'USD' }, insurance: { amount: '90.00', currency: 'USD' },
  lines: [computers(), shirts()], ...extra,
});

test('amounts are converted at the rate in force on the date', () => {
  assert.equal(convert('100.00', 'USD', '2026-03-10', rates, 'KRW'), '143540');
  assert.equal(convert('100.00', 'USD', '2026-03-08', rates, 'KRW'), '143890');
  assert.equal(convert('2500.5', 'EUR', '2026-01-05', rates, 'KRW'), '3771754');
  assert.equal(convert('10000', 'JPY', '2026-01-06', rates, 'KRW'), '91877');
  assert.equal(convert('125000', 'KRW', '2026-01-06', rates, 'KRW'), '125000');
  assert.equal(code(() => convert('100.00', 'USD', '2025-12-01', rates, 'KRW')), 'NO_EXCHANGE_RATE');
  assert.equal(code(() => convert('1e3', 'USD', '2026-03-10', rates, 'KRW')), 'INVALID_DECIMAL');
});

test('weights and quantities are brought to their base units', () => {
  assert.equal(toKilograms({ value: '2.5', unit: 'T' }), '2500');
  assert.equal(toKilograms({ value: '750', unit: 'G' }), '0.75');
  assert.deepEqual(toBase({ value: '30', unit: 'DZ' }), { value: '360', unit: 'EA' });
  assert.deepEqual(toBase({ value: '2.5', unit: 'HL' }), { value: '250', unit: 'L' });
  assert.equal(code(() => toKilograms(pieces('3'))), 'UNIT_MISMATCH');
  assert.equal(code(() => toBase({ value: '3', unit: 'BOX' })), 'UNKNOWN_UNIT');
});

test('commodity codes are digits of 6, 8 or 10', () => {
  assert.equal(normalizeHs('8471.30.0000'), '8471300000');
  assert.equal(normalizeHs('8471 30'), '847130');
  assert.equal(normalizeHs('01012100'), '01012100');
  for (const bad of ['8471', '8471.3', '84713000001', '8471.3A', '9801.00', '0001.10', '', 847130]) {
    assert.equal(code(() => normalizeHs(bad)), 'INVALID_HS_CODE', String(bad));
  }
  const table = [{ prefix: '09', n: 1 }, { prefix: '0901', n: 2 }, { prefix: '090121', n: 3 }, { prefix: '10', n: 4 }];
  assert.equal(mostSpecific(table, '0901.21.0000').n, 3);
  assert.equal(mostSpecific(table, '0901.11.0000').n, 2);
  assert.equal(mostSpecific(table, '0902.10').n, 1);
  assert.equal(mostSpecific(table, '8471.30'), null);
});

test('the tariff entry is the one in force on the date', () => {
  assert.equal(findTariff(schedule, '2710.12.0000', '2026-06-15').measure.amount, '16');
  assert.equal(findTariff(schedule, '2710.12.0000', '2026-07-01').measure.amount, '18');
  assert.equal(findTariff(schedule, '0901.21.0000', '2026-03-10').measure.ratePercent, '8');
  assert.equal(findTariff(schedule, '0901.11.0000', '2026-03-10').measure.ratePercent, '2');
  assert.equal(code(() => findTariff(schedule, '2710.12.0000', '2025-12-31')), 'NO_TARIFF');
  assert.equal(code(() => findTariff(schedule, '4407.11', '2026-03-10')), 'NO_TARIFF');
});

test('duty by kind of measure', () => {
  const basis = { customsValue: '2000000', quantity: pieces('50000'), netWeight: kg('2500') };
  assert.equal(computeDuty({ type: 'free' }, basis, 'KRW'), '0');
  assert.equal(computeDuty({ type: 'advalorem', ratePercent: '8' }, basis, 'KRW'), '160000');
  assert.equal(computeDuty({ type: 'specific', amount: '15300', per: '100', unit: 'KG' }, basis, 'KRW'), '382500');
  assert.equal(computeDuty({ type: 'specific', amount: '15300', per: '100', unit: 'KG' }, { ...basis, netWeight: { value: '2.5', unit: 'T' } }, 'KRW'), '382500');
  assert.equal(computeDuty({ type: 'compound', ratePercent: '40', amount: '1200', unit: 'TH' }, basis, 'KRW'), '860000');
  const either = { type: 'alternative', ratePercent: '13', amount: '850', unit: 'EA' };
  const few = { customsValue: '1000000', quantity: pieces('200'), netWeight: kg('40') };
  assert.equal(computeDuty(either, few, 'KRW'), '170000');
  assert.equal(computeDuty({ ...either, choose: 'lower' }, few, 'KRW'), '130000');
  assert.equal(computeDuty({ type: 'advalorem', ratePercent: '6.5' }, { ...basis, customsValue: '1250.00' }, 'USD'), '81.25');
  assert.equal(code(() => computeDuty({ type: 'percent', ratePercent: '8' }, basis, 'KRW')), 'INVALID_MEASURE');
  assert.equal(code(() => computeDuty({ type: 'specific', amount: '10', unit: 'CRATE' }, basis, 'KRW')), 'INVALID_MEASURE');
});

test('preference claims', () => {
  const claim = { agreement: 'RCEP', certificate: { number: 'VN-1', issuedOn: '2026-02-20' } };
  const shipment = { origin: 'VN', date: '2026-03-10', transhipment: [] };
  assert.deepEqual(evaluatePreference(claim, shipment, schedule), { status: 'granted' });
  assert.deepEqual(evaluatePreference(claim, { ...shipment, transhipment: ['SG'] }, schedule), { status: 'granted' });
  assert.deepEqual(evaluatePreference(claim, { ...shipment, origin: 'US' }, schedule), { status: 'denied', reason: 'NOT_A_MEMBER' });
  assert.deepEqual(evaluatePreference({ agreement: 'RCEP' }, shipment, schedule), { status: 'denied', reason: 'NO_CERTIFICATE' });
  assert.deepEqual(evaluatePreference({ agreement: 'NAFTA', certificate: claim.certificate }, shipment, schedule), { status: 'denied', reason: 'UNKNOWN_AGREEMENT' });
  assert.deepEqual(evaluatePreference(claim, { ...shipment, date: '2026-02-01' }, schedule), { status: 'denied', reason: 'CERTIFICATE_NOT_YET_VALID' });
  assert.deepEqual(evaluatePreference(claim, { ...shipment, date: '2027-06-01' }, schedule), { status: 'denied', reason: 'CERTIFICATE_EXPIRED' });
  assert.deepEqual(evaluatePreference(claim, { ...shipment, transhipment: ['HK'] }, schedule), { status: 'denied', reason: 'NOT_DIRECT' });
  assert.deepEqual(membersOf(schedule, 'KREU'), ['AT', 'BE', 'DE', 'DK', 'ES', 'FI', 'FR', 'IE', 'IT', 'NL', 'PL', 'PT', 'SE']);
  assert.equal(code(() => membersOf(schedule, 'NAFTA')), 'UNKNOWN_AGREEMENT');
});

test('an amount is split so that the parts add up', () => {
  assert.deepEqual(apportion('900', ['1', '2'], 'KRW'), ['300', '600']);
  assert.deepEqual(apportion('1000', ['1', '1', '1'], 'KRW'), ['334', '333', '333']);
  assert.deepEqual(apportion('10.00', ['2.5', '7.5'], 'USD'), ['2.50', '7.50']);
  assert.deepEqual(apportion('0', ['0', '0'], 'KRW'), ['0', '0']);
  assert.equal(code(() => apportion('10', ['0', '0'], 'KRW')), 'NOTHING_TO_APPORTION');
});

test('customs value under FOB: freight and insurance are added', () => {
  const valued = valueDeclaration(declaration(), { schedule, rates });
  assert.deepEqual(valued, {
    currency: 'KRW',
    date: '2026-03-10',
    lines: [
      { lineNo: 1, invoiceValue: '43062000', freight: '287080', insurance: '98867', customsValue: '43447947' },
      { lineNo: 2, invoiceValue: '13205680', freight: '574160', insurance: '30319', customsValue: '13810159' },
    ],
    totals: { invoiceValue: '56267680', freight: '861240', insurance: '129186', customsValue: '57258106' },
  });
});

test('customs value under other delivery terms', () => {
  const cif = valueDeclaration(declaration({ incoterm: 'CIF' }), { schedule, rates });
  assert.equal(cif.totals.customsValue, cif.totals.invoiceValue);
  assert.equal(cif.totals.freight, '0');
  const cfr = valueDeclaration(declaration({ incoterm: 'CFR', insurance: undefined }), { schedule, rates });
  assert.equal(cfr.totals.freight, '0');
  assert.equal(cfr.totals.insurance, '168803');
  assert.equal(code(() => valueDeclaration(declaration({ freight: undefined }), { schedule, rates })), 'MISSING_FREIGHT');
  assert.equal(code(() => valueDeclaration(declaration({ incoterm: 'XYZ' }), { schedule, rates })), 'UNKNOWN_INCOTERM');
});

test('excise and VAT', () => {
  assert.equal(computeExcise({ hsCode: '2204.21.0000', customsValue: '1000000', duty: '150000' }, schedule), '345000');
  assert.equal(computeExcise({ hsCode: '9102.11.0000', customsValue: '1400000', duty: '112000' }, schedule), '0');
  assert.equal(computeExcise({ hsCode: '8471.30.0000', customsValue: '1000000', duty: '0' }, schedule), '0');
  assert.equal(computeVat({ hsCode: '8471.30.0000', customsValue: '43447947', duty: '0', excise: '0' }, schedule), '4344794');
  assert.equal(computeVat({ hsCode: '4901.99.0000', customsValue: '500000', duty: '0', excise: '0' }, schedule), '0');
  assert.equal(vatRateFor('4901.99.0000', schedule), null);
  assert.equal(vatRateFor('6109.10.0000', schedule), '10');
});

test('low-value relief and the processing fee', () => {
  assert.equal(qualifiesForDeMinimis('90000', ['6109.10.0000'], schedule), true);
  assert.equal(qualifiesForDeMinimis('200000', ['6109.10.0000'], schedule), false);
  assert.equal(qualifiesForDeMinimis('90000', ['6109.10.0000', '2204.21.0000'], schedule), false);
  assert.equal(qualifiesForDeMinimis('90000', ['6109.10.0000'], { ...schedule, deMinimis: undefined }), false);
  assert.equal(processingFee('1200000', 3, schedule), '5000');
  assert.equal(processingFee('30000000', 6, schedule), '60700');
  assert.equal(processingFee('76520385', 5, schedule), '120000');
});

test('a declaration is assessed line by line', () => {
  const assessment = assessDeclaration(declaration(), { schedule, rates, holidays });
  assert.deepEqual(assessment, {
    currency: 'KRW',
    date: '2026-03-10',
    dueDate: '2026-03-25',
    deMinimis: false,
    lines: [
      { lineNo: 1, hsCode: '8471300000', customsValue: '43447947', preference: { status: 'none' }, basis: 'mfn', duty: '0', excise: '0', vat: '4344794', total: '4344794' },
      { lineNo: 2, hsCode: '6109100000', customsValue: '13810159', preference: { status: 'granted' }, basis: 'preferential', duty: '552406', excise: '0', vat: '1436256', total: '1988662' },
    ],
    totals: { customsValue: '57258106', duty: '552406', excise: '0', vat: '5781050', fee: '114516', total: '6447972' },
    findings: [],
  });
  const refused = assessDeclaration(declaration({ lines: [computers(), shirts({ origin: 'BD' })] }), { schedule, rates, holidays });
  assert.deepEqual(refused.lines[1].preference, { status: 'denied', reason: 'NOT_A_MEMBER' });
  assert.equal(refused.lines[1].basis, 'mfn');
  assert.equal(refused.totals.duty, refused.lines[1].duty);
  assert.equal(code(() => assessDeclaration(declaration({ lines: [] }), { schedule, rates, holidays })), 'INVALID_DECLARATION');
  assert.equal(code(() => assessDeclaration(declaration({ lines: [computers({ hsCode: '4407.11.0000' })] }), { schedule, rates, holidays })), 'NO_TARIFF');
});

test('a small parcel gets the low-value relief', () => {
  const parcel = declaration({
    incoterm: 'CIF', freight: undefined, insurance: undefined,
    lines: [shirts({ lineNo: 1, quantity: pieces('6'), netWeight: kg('1'), grossWeight: kg('1.2'), invoiceValue: '84.00', preference: undefined })],
  });
  const assessment = assessDeclaration(parcel, { schedule, rates, holidays });
  assert.equal(assessment.deMinimis, true);
  assert.deepEqual(assessment.totals, { customsValue: '120574', duty: '0', excise: '0', vat: '0', fee: '0', total: '0' });
  assert.equal(assessment.lines[0].basis, 'deminimis');
});

test('a tariff quota takes the quantity it still has room for', () => {
  const definition = { id: 'RICE-TEST-A', prefix: '1006', year: 2026, amount: '30', unit: 'T', inQuotaPercent: '5', outOfQuotaPercent: '513' };
  const ledger = createQuotaLedger([definition]);
  assert.equal(ledger.remaining('RICE-TEST-A'), '30000');
  assert.deepEqual(ledger.find('1006.30.0000', '2026-03-10'), definition);
  assert.equal(ledger.find('1006.30.0000', '2027-01-02'), null);
  assert.deepEqual(ledger.draw('RICE-TEST-A', { value: '12.5', unit: 'T' }), { drawn: '12500', excess: '0' });
  assert.deepEqual(ledger.draw('RICE-TEST-A', kg('20000')), { drawn: '17500', excess: '2500' });
  assert.equal(ledger.remaining('RICE-TEST-A'), '0');
  assert.equal(ledger.release('RICE-TEST-A', { value: '5', unit: 'T' }), '5000');
  assert.equal(code(() => ledger.release('RICE-TEST-A', { value: '50', unit: 'T' })), 'QUOTA_RELEASE_EXCEEDS_USE');
  assert.equal(code(() => ledger.remaining('WHEAT')), 'UNKNOWN_QUOTA');
  assert.equal(code(() => ledger.draw('RICE-TEST-A', pieces('5'))), 'UNIT_MISMATCH');
  assert.equal(quotaDuty('17597654', '20000', '5000', definition, 'KRW'), '67926941');
  assert.equal(quotaDuty('17597654', '20000', '20000', definition, 'KRW'), '879882');
});

test('a line under a quota is assessed at the quota rates', () => {
  const quotas = createQuotaLedger([{ id: 'RICE-TEST-B', prefix: '1006', year: 2026, amount: '400', unit: 'T', inQuotaPercent: '5', outOfQuotaPercent: '513' }]);
  const rice = {
    lineNo: 1, hsCode: '1006.30.0000', description: 'Milled rice', origin: 'TH',
    quantity: { value: '20', unit: 'T' }, netWeight: { value: '20', unit: 'T' }, grossWeight: { value: '20.4', unit: 'T' }, invoiceValue: '12000.00',
  };
  const assessment = assessDeclaration(declaration({ incoterm: 'CIF', freight: undefined, insurance: undefined, lines: [rice] }), { schedule, rates, holidays, quotas });
  assert.deepEqual(assessment.lines[0], {
    lineNo: 1, hsCode: '1006300000', customsValue: '17224800', preference: { status: 'none' }, basis: 'quota',
    duty: '861240', quota: { id: 'RICE-TEST-B', quantity: '20000', unit: 'KG' }, excise: '0', vat: '0', total: '861240',
  });
});

test('prohibitions and licences', () => {
  const medicine = { lineNo: 4, hsCode: '3004.20.0000', origin: 'DE' };
  assert.deepEqual(checkRestrictions(medicine, schedule, '2026-03-10'), [{ lineNo: 4, code: 'LICENCE_REQUIRED', prefix: '3004' }]);
  const licensed = { ...medicine, licences: [{ type: 'PHARMA', number: 'P-88', validUntil: '2026-12-31' }] };
  assert.deepEqual(checkRestrictions(licensed, schedule, '2026-03-10'), []);
  assert.deepEqual(checkRestrictions(licensed, schedule, '2027-02-01'), [{ lineNo: 4, code: 'LICENCE_EXPIRED', prefix: '3004' }]);
  assert.deepEqual(checkRestrictions({ lineNo: 1, hsCode: '2402.20.0000', origin: 'KP' }, schedule, '2026-03-10'), [{ lineNo: 1, code: 'PROHIBITED', prefix: '2402' }]);
  assert.deepEqual(checkRestrictions({ lineNo: 1, hsCode: '2402.20.0000', origin: 'ID' }, schedule, '2026-03-10'), []);
});

test('payment falls due fifteen days after acceptance, on a business day', () => {
  assert.equal(paymentDueDate('2026-03-10T10:30:00+09:00', schedule, holidays), '2026-03-25');
  assert.equal(paymentDueDate('2026-04-17T09:00:00+09:00', schedule, holidays), '2026-05-04');
  assert.equal(paymentDueDate('2026-04-20T09:00:00+09:00', schedule, holidays), '2026-05-06');
  assert.equal(rollForward('2026-03-28', holidays), '2026-03-30');
  assert.equal(rollForward('2026-03-27', holidays), '2026-03-27');
  assert.equal(lateInterest('6447972', '2026-03-25', '2026-03-25', schedule), '0');
  assert.equal(lateInterest('6447972', '2026-03-25', '2026-03-20', schedule), '0');
});

test('late filing is charged by tier', () => {
  assert.equal(filingPenalty('2026-01-10', '2026-02-09T17:00:00+09:00', '40000000', schedule), '0');
  assert.equal(filingPenalty('2026-01-10', '2026-02-19T10:00:00+09:00', '40000000', schedule), '200000');
  assert.equal(filingPenalty('2026-01-10', '2026-03-11T10:00:00+09:00', '40000000', schedule), '400000');
  assert.equal(filingPenalty('2026-01-10', '2026-06-30T10:00:00+09:00', '40000000', schedule), '800000');
  assert.equal(filingPenalty('2026-01-10', '2026-03-11T10:00:00+09:00', '900000000', schedule), '5000000');
});

test('storage, refunds and payments on account', () => {
  assert.equal(storageCharge(kg('1240'), '2026-03-01', '2026-03-07T10:00:00+09:00', schedule), '0');
  assert.equal(storageCharge(kg('1240'), '2026-03-01', '2026-03-10T10:00:00+09:00', schedule), '15600');
  assert.equal(storageCharge(kg('1240'), '2026-03-01', '2026-03-18T10:00:00+09:00', schedule), '31200');
  assert.equal(refundForClaim({ duty: '552406', imported: '1200', earlier: [], claimed: '300' }, schedule), '138101');
  assert.equal(refundForClaim({ duty: '552406', imported: '1200', earlier: [], claimed: '1200' }, schedule), '552406');
  assert.equal(code(() => refundForClaim({ duty: '552406', imported: '1200', earlier: ['900'], claimed: '400' }, schedule)), 'REFUND_EXCEEDS_IMPORT');
  const items = [
    { number: '040260000022', dueDate: '2026-03-25', outstanding: '500000' },
    { number: '040260000014', dueDate: '2026-03-18', outstanding: '700000' },
  ];
  assert.deepEqual(allocatePayment(items, '900000', 'KRW'), {
    allocations: [{ number: '040260000014', amount: '700000' }, { number: '040260000022', amount: '200000' }],
    unallocated: '0',
  });
  assert.deepEqual(allocatePayment(items, '1500000', 'KRW').unallocated, '300000');
});

test('output for the counter', () => {
  assert.equal(formatAmount('1234567', 'KRW'), 'KRW 1,234,567');
  assert.equal(formatAmount('1250.5', 'USD'), 'USD 1,250.50');
  assert.equal(formatAmount('999', 'KRW'), 'KRW 999');
  const rows = renderAssessment(assessDeclaration(declaration(), { schedule, rates, holidays }), { number: '040260000014' });
  assert.equal(rows[0], 'Notice of assessment 040260000014');
  assert.equal(rows[1], 'Accepted 2026-03-10, payable by 2026-03-25');
  assert.equal(rows.at(-1), 'Total KRW 6,447,972');
});
