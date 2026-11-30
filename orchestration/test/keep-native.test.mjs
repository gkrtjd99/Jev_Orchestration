// optimization.keepNativeFrom and optimization.raiseOnUncertainty: the reduced routing structure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, validateConfig } from '../src/config.mjs';
import { taskFeatures, targetPolicy } from '../src/optimizer.mjs';
import { handleHook } from '../src/hooks.mjs';
import { fixture, event, mockClient } from './helpers.mjs';

const hesitant = { type: 'noul', noul: 0.4 }, no = { type: 'noul', noul: 0.03 };
const answers = overrides => ({ answers: { role: { choice: 'implement', confidence: 1 }, reading: { choice: 'targeted', confidence: 1 },
  hard: no, sensitive: no, trivial: no, missing: no, ...overrides } });

test('the reduced structure is the default and a config written before the options existed stays valid', () => {
  const c = defaults('/tmp/jev-keep-native');
  assert.equal(c.optimization.keepNativeFrom, 'standard');
  assert.equal(c.optimization.raiseOnUncertainty, false);
  assert.equal(c.optimization.adaptive.mode, 'off');
  delete c.optimization.keepNativeFrom; delete c.optimization.raiseOnUncertainty;
  validateConfig(c);
  c.optimization.keepNativeFrom = 'large';
  assert.throws(() => validateConfig(c), /INVALID_OPTIMIZATION_keepNativeFrom/);
});

test('with raiseOnUncertainty off (the default) a hesitant answer leaves the task on the tier its answers name', () => {
  const c = defaults('/tmp/jev-keep-native');
  c.optimization.raiseOnUncertainty = true;
  assert.equal(targetPolicy(taskFeatures(answers({ hard: hesitant }), { kind: 'general-purpose' }, c)).slot, 'standard');
  c.optimization.raiseOnUncertainty = false;
  const f = taskFeatures(answers({ hard: hesitant }), { kind: 'general-purpose' }, c);
  assert.equal(f.uncertain, false);
  assert.equal(targetPolicy(f).slot, 'light');
});

test('a task that is not moved down is left alone: no rewrite, no message, no stored task', async t => {
  const f = await fixture(t);
  f.config.mode = 'active';
  const out = await handleHook(event(f.project), 'claude', { config: f.config, client: mockClient({ complexity: 'broad' }) });
  assert.deepEqual(out, {});
  // keepNativeFrom: null routes it as before.
  const g = await fixture(t);
  g.config.mode = 'active'; g.config.optimization.keepNativeFrom = null;
  const routed = await handleHook(event(g.project), 'claude', { config: g.config, client: mockClient({ complexity: 'broad' }) });
  assert.match(JSON.stringify(routed.hookSpecificOutput.updatedInput), /opus/);
});

test('an ordinary task is still moved down to the light tier when keepNativeFrom is set', async t => {
  const f = await fixture(t);
  f.config.mode = 'active';
  f.config.optimization.keepNativeFrom = 'standard';
  const out = await handleHook(event(f.project), 'claude', { config: f.config, client: mockClient() });
  assert.match(JSON.stringify(out.hookSpecificOutput.updatedInput), /sonnet/);
});
