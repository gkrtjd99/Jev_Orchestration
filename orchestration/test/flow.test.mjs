// The 2026-11-27 flow: the shallowest structure that fits, the hooks choose the tier of each step, a failed step moves one model tier up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../src/config.mjs';
import { taskFeatures, targetPolicy } from '../src/optimizer.mjs';
import { handleHook } from '../src/hooks.mjs';
import { fixture, event, mockClient } from './helpers.mjs';

const config = defaults('/tmp/jev-flow-tests');
const sure = config.minimumConfidence + 0.2, unsure = config.minimumConfidence - 0.2;
const response = (overrides = {}) => ({ answers: {
  role: { choice: 'implement', confidence: sure }, complexity: { choice: 'small', confidence: sure }, risk: { choice: 'normal', confidence: sure },
  reasoning: { choice: 'routine', confidence: sure }, information: { choice: 'sufficient', confidence: sure }, reading: { choice: 'targeted', confidence: sure },
  ...overrides } });
const general = { kind: 'general-purpose' };

test('an unsure information answer is recorded apart and does not raise the tier', () => {
  for (const choice of ['sufficient', 'missing']) {
    const f = taskFeatures(response({ information: { choice, confidence: unsure } }), general, config);
    assert.deepEqual([f.information, f.uncertain, f.informationUnclear], [choice, false, true]);
    assert.equal(targetPolicy(f).slot, 'light');
  }
  const clear = taskFeatures(response(), general, config);
  assert.deepEqual([clear.uncertain, clear.informationUnclear], [false, false]);
});

test('an unsure answer that a tier is derived from still raises the tier', () => {
  for (const key of ['complexity', 'risk', 'reasoning', 'role']) {
    const f = taskFeatures(response({ [key]: { ...response().answers[key], confidence: unsure } }), general, config);
    assert.equal(f.uncertain, true, key);
    assert.equal(targetPolicy(f).slot, 'standard', key);
  }
});

test('an unsure role answer is ignored when the delegation kind fixes the role', () => {
  const kinds = ['Explore', 'Plan', 'explorer', 'general-purpose'].map(kind => [kind, taskFeatures(response({ role: { choice: 'implement', confidence: unsure } }), { kind }, config)]);
  const fixedKinds = kinds.filter(([, f]) => f.role !== 'implement');
  assert.ok(fixedKinds.length > 0, 'at least one delegation kind must fix the role');
  for (const [kind, f] of fixedKinds) assert.equal(f.uncertain, false, kind);
  assert.equal(kinds.find(([kind]) => kind === 'general-purpose')[1].uncertain, true);
});

test('the first-prompt notice tells Main to use the shallowest structure that fits: one worker, a plan, or a plan with sub-steps', async t => {
  const f = await fixture(t);
  const out = await handleHook({ ...event(f.project), hook_event_name: 'UserPromptSubmit', prompt: 'fixture goal' }, 'claude', { config: f.config, client: mockClient() });
  const text = out.hookSpecificOutput.additionalContext;
  assert.match(text, /^Match the structure to the size of the job; use the shallowest that fits\./);
  assert.match(text, /A job one worker can finish: delegate it to one native Agent\/Task call and take its report; no plan is needed\./);
  assert.match(text, /planning agent/);
  assert.match(text, /completion goal that can be checked/);
  assert.match(text, /do not set a model or effort/);
  assert.match(text, /delegate it again/);
  assert.match(text, /sub-steps, once; never deeper/);
  assert.match(text, /one model tier up/);
});
