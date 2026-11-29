import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FINDING_FIELDS, RULE_NAMES, auditRecord, checkAbsent, checkAll, checkFailure, checkNoFailure, checkNoReference, checkPresent,
  checkRecords, checkReference, checkRejection, classifyFailure, flagFailure, matchesFailure,
} from '../src/reconcile/index.mjs';

class CarrierError extends Error {
  constructor(message, status) { super(message); this.name = 'CarrierError'; this.status = status; }
}

test('a check that holds gives { ok: true }', () => {
  assert.deepEqual(checkRecords({ units: 40 }, { units: 40 }), { ok: true });
  assert.deepEqual(checkRecords({ units: 40 }, { units: '40' }, { rule: 'loose' }), { ok: true });
  assert.deepEqual(checkRecords({ units: 40 }, { units: 41 }, { rule: 'different' }), { ok: true });
});

test('a check that fails gives a finding with the compared values themselves', () => {
  const ours = { units: 40 };
  const theirs = { units: 41 };
  const verdict = checkRecords(ours, theirs);
  assert.equal(verdict.ok, false);
  assert.deepEqual(Object.keys(verdict.finding), [...FINDING_FIELDS]);
  assert.equal(verdict.finding.name, 'AssertionError');
  assert.equal(verdict.finding.code, 'ERR_ASSERTION');
  assert.equal(verdict.finding.operator, 'deepStrictEqual');
  assert.equal(verdict.finding.generatedMessage, true);
  assert.equal(verdict.finding.actual, ours);
  assert.equal(verdict.finding.expected, theirs);
  assert.equal(checkRecords(ours, theirs, { note: 'bay 4 recount' }).finding.generatedMessage, false);
  assert.equal('message' in verdict.finding, false);
});

test('unknown rules and unusable options are refused', () => {
  assert.throws(() => checkRecords(1, 1, { rule: 'roughly' }), { name: 'ValidationError', code: 'UNKNOWN_RULE' });
  assert.throws(() => checkRecords(1, 1, null), { name: 'ValidationError', code: 'BAD_OPTIONS' });
  assert.throws(() => checkAll('strict', 'rows'), { name: 'ValidationError', code: 'BAD_ROWS' });
  assert.equal(RULE_NAMES.includes('contains'), true);
});

test('checkAll checks a table of rows', () => {
  const verdicts = checkAll('identical', [[1, 1], ['a', 'b'], [1, 2, 'recount']]);
  assert.deepEqual(verdicts.map((verdict) => verdict.ok), [true, false, false]);
  assert.equal(verdicts[1].finding.operator, 'strictEqual');
  assert.equal(verdicts[2].finding.generatedMessage, false);
});

test('auditRecord sorts expectations into passed and failed', () => {
  const report = auditRecord({ sku: 'A-1', units: 40, sealed: true }, [
    { label: 'sku', expected: { sku: 'A-1' } },
    { label: 'units', expected: { units: 41 } },
    { label: 'whole', expected: { sku: 'A-1', units: 40, sealed: true }, rule: 'strict' },
  ]);
  assert.equal(report.ok, false);
  assert.deepEqual(report.passed, ['sku', 'whole']);
  assert.equal(report.failed.length, 1);
  assert.equal(report.failed[0].label, 'units');
  assert.equal(report.failed[0].finding.operator, 'partialDeepStrictEqual');
});

test('failing steps are checked against a class, a pattern, fields or a function', async () => {
  const step = () => { throw new CarrierError('gateway closed', 503); };
  assert.deepEqual(checkFailure(step), { ok: true });
  assert.deepEqual(checkFailure(step, CarrierError), { ok: true });
  assert.deepEqual(checkFailure(step, /closed/), { ok: true });
  assert.deepEqual(checkFailure(step, { name: 'CarrierError', status: 503 }), { ok: true });
  assert.deepEqual(checkFailure(step, (error) => error.status === 503), { ok: true });
  assert.equal(checkFailure(step, RangeError).ok, false);
  assert.equal(checkFailure(step, { status: 504 }).finding.operator, 'throws');
  assert.equal(checkFailure(() => 1).finding.operator, 'throws');
  assert.deepEqual(checkNoFailure(() => 1), { ok: true });
  assert.equal(checkNoFailure(step).finding.operator, 'doesNotThrow');
  assert.deepEqual(await checkRejection(Promise.reject(new CarrierError('late', 504)), { status: 504 }), { ok: true });
  assert.equal((await checkRejection(() => Promise.resolve(1))).finding.operator, 'rejects');
});

test('caught errors are matched and classified', () => {
  const error = new CarrierError('gateway closed', 503);
  assert.equal(matchesFailure(error, CarrierError), true);
  assert.equal(matchesFailure(error, { status: 500 }), false);
  assert.equal(classifyFailure(error, [['range', RangeError], ['unavailable', { status: 503 }], ['any', Error]]), 'unavailable');
  assert.equal(classifyFailure('text', [['any', Error]]), null);
  assert.throws(() => classifyFailure(error, 'table'), { code: 'BAD_TABLE' });
});

test('references, presence and absence', () => {
  assert.deepEqual(checkReference('BK-2041', /^BK-\d{4}$/), { ok: true });
  assert.equal(checkReference('BK-20', /^BK-\d{4}$/).finding.operator, 'match');
  assert.equal(checkNoReference('TEST-1', /^TEST-/).finding.operator, 'doesNotMatch');
  assert.deepEqual(checkPresent('seal'), { ok: true });
  assert.equal(checkPresent('').finding.operator, '==');
  assert.deepEqual(checkAbsent(null), { ok: true });
  assert.equal(checkAbsent(new Error('left behind')).finding.operator, 'ifError');
  assert.equal(flagFailure('damaged pallet').finding.operator, 'fail');
});
