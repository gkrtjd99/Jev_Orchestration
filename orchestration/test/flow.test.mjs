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
  assert.match(text, /one step up \(more effort on the same model, then the next model\)/);
});

// ---------------------------------------------------------------- hesitation that cannot change the tier

const spread = (choice, confidence, probabilities) => ({ choice, confidence, probabilities });

test('hesitating between two options of the same tier does not raise it', () => {
  // The easiest task of the real sessions: 'small' against 'bounded', nothing for 'broad'.
  const easy = taskFeatures(response({ complexity: spread('small', 0.35, { small: 0.55, bounded: 0.42, broad: 0.03 }) }), general, config);
  assert.deepEqual([easy.complexity, easy.uncertain, targetPolicy(easy).slot], ['small', false, 'light']);
  // 'routine' against 'deep' is a question of effort, not of tier, for an implementation.
  const depth = taskFeatures(response({ reasoning: spread('routine', 0.3, { mechanical: 0.02, routine: 0.5, deep: 0.45, novel: 0.03 }) }), general, config);
  assert.deepEqual([depth.uncertain, targetPolicy(depth).slot], [false, 'light']);
});

test('hesitating towards an option of a higher tier raises it', () => {
  const cases = [
    ['complexity', spread('bounded', 0.3, { small: 0.05, bounded: 0.6, broad: 0.35 })],   // may be cross-module work
    ['risk', spread('normal', 0.4, { normal: 0.7, sensitive: 0.28, destructive: 0.02 })], // may be sensitive
    ['role', spread('implement', 0.4, { plan: 0.02, research: 0.02, implement: 0.6, documentation: 0.01, review: 0.35 })],
  ];
  for (const [key, answer] of cases) {
    const f = taskFeatures(response({ [key]: answer }), general, config);
    assert.deepEqual([f.uncertain, targetPolicy(f).slot], [true, 'standard'], key);
  }
  // A read-only lookup that may not be mechanical after all leaves the micro tier.
  const lookup = taskFeatures(response({ role: { choice: 'research', confidence: sure }, complexity: { choice: 'small', confidence: sure },
    reasoning: spread('mechanical', 0.4, { mechanical: 0.6, routine: 0.38, deep: 0.01, novel: 0.01 }) }), general, config);
  assert.equal(lookup.uncertain, true);
  assert.notEqual(targetPolicy(lookup).slot, 'micro');
});

test('an unsure answer with no named alternative is read as before: any other option may be the right one', () => {
  // The rest is spread thin (nothing reaches the threshold), or the judge gave no distribution at all.
  const thin = taskFeatures(response({ complexity: spread('bounded', 0.2, { small: 0.15, bounded: 0.7, broad: 0.15 }) }), general, config);
  assert.equal(thin.uncertain, true);
  const none = taskFeatures(response({ complexity: { choice: 'small', confidence: unsure } }), general, config);
  assert.equal(none.uncertain, true);
  // A confident answer is never read for alternatives.
  const confident = taskFeatures(response({ complexity: spread('bounded', sure, { small: 0.1, bounded: 0.55, broad: 0.35 }) }), general, config);
  assert.equal(confident.uncertain, false);
});
