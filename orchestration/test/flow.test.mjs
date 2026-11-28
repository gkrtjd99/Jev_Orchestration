// The 2026-11-27 flow: the shallowest structure that fits, the hooks choose the tier of each step, a failed step moves one model tier up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../src/config.mjs';
import { taskFeatures, targetPolicy } from '../src/optimizer.mjs';
import { handleHook } from '../src/hooks.mjs';
import { fixture, event, mockClient } from './helpers.mjs';

const config = defaults('/tmp/jev-flow-tests');
config.optimization.raiseOnUncertainty = true; // these tests are about the raise, which is off by default
const sure = config.minimumConfidence + 0.2, unsure = config.minimumConfidence - 0.2;
const no = { type: 'noul', noul: 0.03 }, yes = { type: 'noul', noul: 0.95 }, hesitant = { type: 'noul', noul: 0.4 };
const response = (overrides = {}) => ({ answers: {
  role: { choice: 'implement', confidence: sure }, hard: no, sensitive: no, trivial: no, missing: no, reading: { choice: 'targeted', confidence: sure },
  ...overrides } });
const general = { kind: 'general-purpose' };

test('the yes/no answers become the features the router works with', () => {
  const of = overrides => { const f = taskFeatures(response(overrides), general, config); return [f.complexity, f.reasoning, f.risk, f.information, targetPolicy(f).slot]; };
  assert.deepEqual(of(), ['bounded', 'routine', 'normal', 'sufficient', 'light']);
  assert.deepEqual(of({ hard: yes }), ['broad', 'deep', 'normal', 'sufficient', 'standard']);
  assert.deepEqual(of({ sensitive: yes }), ['bounded', 'routine', 'sensitive', 'sufficient', 'standard']);
  assert.deepEqual(of({ trivial: yes }), ['small', 'mechanical', 'normal', 'sufficient', 'light']);
  assert.deepEqual(of({ trivial: yes, hard: yes }), ['broad', 'deep', 'normal', 'sufficient', 'standard']);
  assert.deepEqual(of({ missing: yes }), ['bounded', 'routine', 'normal', 'missing', 'light']);
  // A read-only mechanical lookup is the only thing the cheapest tier takes.
  assert.deepEqual(of({ role: { choice: 'research', confidence: sure }, trivial: yes }), ['small', 'mechanical', 'normal', 'sufficient', 'micro']);
});

test('an unsure missing-information answer is recorded apart and does not raise the tier', () => {
  for (const [noul, information] of [[0.35, 'sufficient'], [0.6, 'missing']]) {
    const f = taskFeatures(response({ missing: { type: 'noul', noul } }), general, config);
    assert.deepEqual([f.information, f.uncertain, f.informationUnclear], [information, false, true]);
    assert.equal(targetPolicy(f).slot, 'light');
  }
  const clear = taskFeatures(response(), general, config);
  assert.deepEqual([clear.uncertain, clear.informationUnclear], [false, false]);
  const settled = taskFeatures(response({ missing: yes }), general, config);
  assert.deepEqual([settled.information, settled.informationUnclear], ['missing', false]);
});

test('an unsure answer that a tier is derived from still raises the tier', () => {
  for (const overrides of [{ hard: hesitant }, { sensitive: hesitant }, { role: { choice: 'implement', confidence: unsure } }]) {
    const f = taskFeatures(response(overrides), general, config);
    assert.equal(f.uncertain, true, Object.keys(overrides)[0]);
    assert.equal(targetPolicy(f).slot, 'standard', Object.keys(overrides)[0]);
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

test('hesitating over something that leaves the tier where it is does not raise it', () => {
  // The easiest task of the real sessions: is it mechanical or an ordinary small change? Both are the light tier.
  const easy = taskFeatures(response({ trivial: { type: 'noul', noul: 0.55 } }), general, config);
  assert.deepEqual([easy.complexity, easy.uncertain, targetPolicy(easy).slot], ['bounded', false, 'light']);
  // A read-only job is the light tier whether it is hard or not.
  const reading = taskFeatures(response({ role: { choice: 'research', confidence: sure }, hard: hesitant }), general, config);
  assert.deepEqual([reading.uncertain, targetPolicy(reading).slot], [false, 'light']);
  // A 'no' the judge is sure of raises nothing.
  const plain = taskFeatures(response({ hard: { type: 'noul', noul: 0.2 }, sensitive: { type: 'noul', noul: 0.25 } }), general, config);
  assert.deepEqual([plain.uncertain, targetPolicy(plain).slot], [false, 'light']);
});

test('hesitating towards something of a higher tier raises it', () => {
  const cases = [
    ['hard', { hard: { type: 'noul', noul: 0.35 } }],            // may be cross-module work
    ['sensitive', { sensitive: { type: 'noul', noul: 0.3 } }],   // may be sensitive
    ['role', { role: spread('implement', 0.4, { plan: 0.02, research: 0.02, implement: 0.6, documentation: 0.01, review: 0.35 }) }],
  ];
  for (const [key, overrides] of cases) {
    const f = taskFeatures(response(overrides), general, config);
    assert.deepEqual([f.uncertain, targetPolicy(f).slot], [true, 'standard'], key);
  }
  // A read-only lookup that may not be mechanical after all leaves the micro tier, for the next one up.
  const lookup = taskFeatures(response({ role: { choice: 'research', confidence: sure }, trivial: { type: 'noul', noul: 0.6 } }), general, config);
  assert.deepEqual([lookup.uncertain, targetPolicy(lookup).slot], [false, 'light']);
});

test('an unsure role answer with no named alternative is read as before: any other role may be the right one', () => {
  // The rest is spread thin (nothing reaches the threshold), or the judge gave no distribution at all.
  const thin = taskFeatures(response({ role: spread('implement', 0.2, { plan: 0.1, research: 0.1, implement: 0.6, documentation: 0.1, review: 0.1 }) }), general, config);
  assert.equal(thin.uncertain, true);
  const none = taskFeatures(response({ role: { choice: 'implement', confidence: unsure } }), general, config);
  assert.equal(none.uncertain, true);
  // Hesitating between roles of the same tier raises nothing; a confident answer is never read for alternatives.
  const same = taskFeatures(response({ role: spread('implement', 0.3, { plan: 0.01, research: 0.02, implement: 0.55, documentation: 0.4, review: 0.02 }) }), general, config);
  assert.equal(same.uncertain, false);
  const confident = taskFeatures(response({ role: spread('implement', sure, { plan: 0.02, research: 0.02, implement: 0.6, documentation: 0.01, review: 0.35 }) }), general, config);
  assert.equal(confident.uncertain, false);
});
