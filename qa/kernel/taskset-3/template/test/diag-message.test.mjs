import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditLine, auditTrail, catalogueCodes, logLine, message, messageWith, notice, plainLines, plainText } from '../src/diag/index.mjs';

const code = (fn) => {
  try { fn(); } catch (error) { return `${error.name} ${error.code}`; }
  return 'no error';
};

test('message fills placeholders', () => {
  assert.equal(message('dock %s holds %d pallets', 'D7', 12), 'dock D7 holds 12 pallets');
  assert.equal(message('weights', [120, 80]), 'weights [ 120, 80 ]');
  assert.equal(message('%i of %i', '3 pallets', 10.9), '3 of 10');
  assert.equal(message('sent %j', { ref: 'A/B' }), 'sent {"ref":"A/B"}');
  assert.equal(message('%s'), '%s');
  assert.equal(message(), '');
  assert.equal(messageWith({ numericSeparator: true }, '%d parcels', 1250000), '1_250_000 parcels');
  assert.equal(code(() => messageWith({ width: 3 }, 'x')), 'ValidationError BAD_OPTION');
});

test('logLine and notice', () => {
  assert.equal(logLine('warn', 'dock %s is over capacity by %d%%', 'D7', 12), 'WARN  dock D7 is over capacity by 12%');
  assert.equal(logLine('error', 'failed'), 'ERROR failed');
  assert.equal(code(() => logLine('fatal', 'x')), 'ValidationError BAD_LEVEL');
  assert.equal(notice('DOCK_BUSY', 'D7', '14:30', 3), 'dock D7 is busy until 14:30 (3 pallets waiting)');
  assert.equal(notice('SHIFT_DONE', 'early'), 'shift complete: 100% of pallets placed early');
  assert.equal(catalogueCodes().includes('TRANSFER'), true);
  assert.equal(code(() => notice('NO_SUCH')), 'NotFoundError UNKNOWN_NOTICE');
  assert.equal(code(() => notice(7)), 'ValidationError BAD_CODE');
});

test('audit lines', () => {
  const entry = { seq: 41, actor: 'mkim', action: 'move', subject: { pallet: 'P-9', to: 'D7' } };
  assert.equal(auditLine(entry), "#41 mkim move { pallet: 'P-9', to: 'D7' }");
  assert.equal(auditLine({ ...entry, details: ['manual'] }), "#41 mkim move { pallet: 'P-9', to: 'D7' } -- [ 'manual' ]");
  assert.equal(auditTrail([entry, { ...entry, seq: 42, subject: 'P-10' }]), "#41 mkim move { pallet: 'P-9', to: 'D7' }\n#42 mkim move 'P-10'\n");
  assert.equal(code(() => auditLine({ seq: 'x', actor: 'a', action: 'b' })), 'ValidationError BAD_ENTRY');
  assert.equal(code(() => auditTrail(entry)), 'ValidationError BAD_ENTRY_LIST');
});

test('terminal output becomes plain text', () => {
  assert.equal(plainText('\u001b[31mFAILED\u001b[0m dock D7'), 'FAILED dock D7');
  assert.equal(plainText('no sequences'), 'no sequences');
  assert.deepEqual(plainLines('\u001b[1mok\u001b[22m   \nnext'), ['ok', 'next']);
  assert.equal(code(() => plainText(7)), 'ValidationError BAD_TEXT');
});
