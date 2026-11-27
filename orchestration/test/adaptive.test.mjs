// The self-adjusting start (src/observed.mjs): outcomes the hooks see are kept per profile and kind of task,
// and the tier a first attempt starts at follows them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, validateConfig } from '../src/config.mjs';
import { profileCatalog } from '../src/catalog.mjs';
import { eligibleProfiles } from '../src/optimizer.mjs';
import { adaptiveDefaults, adaptiveSettings, adaptiveStart, observedKey, observedRate, recordObserved, readObserved, exploreDraw } from '../src/observed.mjs';
import { handleHook } from '../src/hooks.mjs';
import { SessionStore } from '../src/state.mjs';
import { fixture, event, answer } from './helpers.mjs';

const settings = adaptiveDefaults();
const broad = { role: 'implement', complexity: 'broad', reasoning: 'routine', risk: 'normal', information: 'sufficient', uncertain: false };
const record = (profile, kind, outcomes) => ({ [observedKey(profile.fingerprint, kind)]: { recent: outcomes } });
const passes = n => Array(n).fill(1), fails = n => Array(n).fill(0);
function shape(f, features = broad, runtime = 'claude') {
  const e = eligibleProfiles(f.config.registry, runtime, features, f.config);
  return { starts: e.candidates.filter(p => p.start).sort((a, b) => a.policyDistance - b.policyDistance), lower: e.lower };
}
const start = (f, observed, { features = broad, draw = 0.99, mode = 'active' } = {}) => {
  const r = adaptiveStart({ ...shape(f, features), features, observed, settings: { ...settings, mode }, draw });
  return [r.profile.slot, r.profile.effort, r.action];
};

test('the settings are on by default and a config written before them gets the defaults', () => {
  const c = defaults('/tmp/home-for-test');
  assert.deepEqual(c.optimization.adaptive, { mode: 'active', exploreRate: 0.1, minimumSamples: 10, passFloor: 0.8, failCeiling: 0.5, window: 40 });
  delete c.optimization.adaptive;
  assert.deepEqual(adaptiveSettings(c), adaptiveDefaults());
  for (const bad of [{ mode: 'on' }, { exploreRate: 0.9 }, { passFloor: 0.3, failCeiling: 0.5 }, { minimumSamples: 50, window: 40 }, { extra: 1 }]) {
    const x = defaults('/tmp/home-for-test'); x.optimization.adaptive = { ...adaptiveDefaults(), ...bad };
    assert.throws(() => validateConfig(x), /INVALID_ADAPTIVE/, JSON.stringify(bad));
  }
});

test('with no record the start is the policy start; a small share of ordinary tasks tries one tier lower', async t => {
  const f = await fixture(t);
  assert.deepEqual(start(f, {}), ['standard', 'high', 'none']);
  assert.deepEqual(start(f, {}, { draw: 0.05 }), ['light', 'xhigh', 'exploring_lower_tier']);
  // Never for a sensitive task or an unsure classification, and not when only recording.
  assert.deepEqual(start(f, {}, { draw: 0.05, features: { ...broad, risk: 'sensitive' } }), ['standard', 'high', 'none']);
  assert.deepEqual(start(f, {}, { draw: 0.05, features: { ...broad, uncertain: true } }), ['standard', 'high', 'none']);
  assert.deepEqual(start(f, {}, { draw: 0.05, mode: 'record' }), ['standard', 'high', 'none']);
  // A role with no lower tier (a plan) has nothing to try; the draw of a task is fixed.
  assert.equal(shape(f, { ...broad, role: 'plan' }).lower, null);
  assert.equal(exploreDraw('same task'), exploreDraw('same task'));
  assert.ok(exploreDraw('same task') >= 0 && exploreDraw('same task') < 1);
});

test('a lower tier that passed often enough becomes the start; one that did not is no longer tried', async t => {
  const f = await fixture(t), { lower } = shape(f);
  assert.deepEqual([lower.slot, lower.effort], ['light', 'xhigh']);
  assert.deepEqual(start(f, record(lower, 'implement|broad', passes(10))), ['light', 'xhigh', 'start_lowered']);
  assert.deepEqual(start(f, record(lower, 'implement|broad', [...passes(8), ...fails(2)])), ['light', 'xhigh', 'start_lowered']);
  assert.deepEqual(start(f, record(lower, 'implement|broad', [...passes(7), ...fails(3)]), { draw: 0.05 }), ['standard', 'high', 'none']);
  // Too few outcomes: still a trial, not a decision. Another kind of task does not count.
  assert.deepEqual(start(f, record(lower, 'implement|broad', passes(9))), ['standard', 'high', 'none']);
  assert.deepEqual(start(f, record(lower, 'implement|small', passes(10))), ['standard', 'high', 'none']);
});

test('a tier that keeps failing a kind of task is skipped, one tier at a time', async t => {
  const f = await fixture(t), bounded = { ...broad, complexity: 'bounded' };
  const { starts } = shape(f, bounded);
  assert.deepEqual(starts.map(p => [p.slot, p.effort]), [['light', 'xhigh'], ['standard', 'high'], ['strategic', 'medium']]);
  assert.deepEqual(start(f, record(starts[0], 'implement|bounded', [...fails(6), ...passes(4)]), { features: bounded }), ['standard', 'high', 'start_raised']);
  assert.deepEqual(start(f, record(starts[0], 'implement|bounded', [...fails(5), ...passes(5)]), { features: bounded }), ['light', 'xhigh', 'none']);
  const both = { ...record(starts[0], 'implement|bounded', fails(10)), ...record(starts[1], 'implement|bounded', fails(10)) };
  assert.deepEqual(start(f, both, { features: bounded }), ['strategic', 'medium', 'start_raised']);
  // Also for a sensitive task: moving up is always allowed.
  assert.deepEqual(start(f, record(shape(f, { ...bounded, risk: 'sensitive' }).starts[0], 'implement|bounded', fails(10)), { features: { ...bounded, risk: 'sensitive' } }), ['strategic', 'medium', 'start_raised']);
});

test('only the latest outcomes of a profile are kept; a changed registry entry starts with no record', async t => {
  const f = await fixture(t), p = profileCatalog(f.config.registry, 'claude').find(x => x.slot === 'light' && x.role === 'implement' && x.rung === 0);
  for (let i = 0; i < 45; i++) await recordObserved(f.config, { fingerprint: p.fingerprint, kind: 'implement|small', passed: i >= 5, profileId: p.profileId });
  const seen = await readObserved(f.config);
  assert.deepEqual(observedRate(seen, p, 'implement|small'), { n: 40, passed: 40, rate: 1 });
  f.config.registry.models.find(m => m.id === 'claude-light').model = 'claude-sonnet-next';
  f.config.registry.models.find(m => m.id === 'claude-light').backend = 'claude-sonnet-next';
  const replaced = profileCatalog(f.config.registry, 'claude').find(x => x.slot === 'light' && x.role === 'implement' && x.rung === 0);
  assert.deepEqual(observedRate(seen, replaced, 'implement|small'), { n: 0, passed: 0, rate: null });
});

// ---------------------------------------------------------------- through the hooks

function judge(overrides, report, confidence = 0.9, finished = report === 'complete' ? 0.9 : 0.1) {
  return { async evaluate(state, questions) {
    const response = answer(questions, overrides);
    if (response.answers.outcome) { response.answers.outcome = { type: 'choice', choice: report, confidence, probabilities: {} };
      response.answers.finished = { type: 'noul', noul: finished };
      response.answers.evidence = { type: 'score', score: 2, confidence: 1, probabilities: {} }; }
    return { response, cached: false, latencyMs: 0 };
  } };
}
async function run(f, id, prompt, classification, report, confidence, finished) {
  const pre = event(f.project, 'claude', { tool_use_id: id }); delete pre.tool_input.run_in_background; pre.tool_input.prompt = prompt;
  const deps = { config: f.config, client: judge(classification, report, confidence, finished) };
  await handleHook(pre, 'claude', deps);
  await handleHook({ ...pre, hook_event_name: 'PostToolUse', tool_response: { content: [{ type: 'text', text: 'Report text.' }] } }, 'claude', deps);
  return (await new SessionStore(f.config, f.project, 'claude', 'session-test').getTask(id)).route;
}

test('the hooks keep what each delegation showed, and the next delegation of that kind starts from it', async t => {
  const f = await fixture(t);
  f.config.kernel.points['supervisor.outcome'].mode = 'active';
  f.config.optimization.adaptive = { ...adaptiveDefaults(), minimumSamples: 3, window: 10 };
  await handleHook({ ...event(f.project), hook_event_name: 'UserPromptSubmit', prompt: 'Work through the list.' }, 'claude', { config: f.config });
  // Three bounded implementations fail at light xhigh (each a different task, so no retry ladder is involved).
  for (const i of [1, 2, 3]) {
    const route = await run(f, 'fail-' + i, `Implement part ${i} of the importer.`, { complexity: 'bounded' }, 'retry');
    assert.deepEqual([route.tier, route.effort, route.adaptive], ['light', 'xhigh', undefined]);
  }
  const light = profileCatalog(f.config.registry, 'claude').find(p => p.slot === 'light' && p.role === 'implement' && p.rung === 0);
  assert.deepEqual(observedRate(await readObserved(f.config), light, 'implement|bounded'), { n: 3, passed: 0, rate: 0 });
  // The fourth one of that kind starts one tier higher, and says why.
  const fourth = await run(f, 'next-1', 'Implement part 4 of the importer.', { complexity: 'bounded' }, 'complete');
  assert.deepEqual([fourth.tier, fourth.effort, fourth.decisionReason], ['standard', 'high', 'start_raised']);
  assert.deepEqual([fourth.adaptive.action, fourth.adaptive.kind, fourth.adaptive.n, fourth.adaptive.rate], ['start_raised', 'implement|bounded', 3, 0]);
  // Its complete report counts for the profile that ran it; another kind of task is untouched.
  const standard = profileCatalog(f.config.registry, 'claude').find(p => p.slot === 'standard' && p.role === 'implement' && p.rung === 0);
  assert.deepEqual(observedRate(await readObserved(f.config), standard, 'implement|bounded'), { n: 1, passed: 1, rate: 1 });
  const small = await run(f, 'small-1', 'Rename one helper.', { complexity: 'small' }, 'complete');
  assert.deepEqual([small.tier, small.effort], ['light', 'xhigh']);
  // An outcome is counted once per delegation, and reports that say nothing about the model are not counted.
  const store = new SessionStore(f.config, f.project, 'claude', 'session-test');
  assert.equal((await store.events()).filter(e => e.type === 'observation').length, 5);
  await run(f, 'blocked-1', 'Implement part 5 of the importer.', { complexity: 'bounded' }, 'escalate');
  assert.equal((await store.events()).filter(e => e.type === 'observation').length, 5);
});

test('mode off keeps nothing; mode record keeps outcomes and routes as without it', async t => {
  for (const mode of ['off', 'record']) {
    const f = await fixture(t);
    f.config.kernel.points['supervisor.outcome'].mode = 'active';
    f.config.optimization.adaptive = { ...adaptiveDefaults(), mode, minimumSamples: 3, window: 10 };
    await handleHook({ ...event(f.project), hook_event_name: 'UserPromptSubmit', prompt: 'Work through the list.' }, 'claude', { config: f.config });
    for (const i of [1, 2, 3, 4]) {
      const route = await run(f, 'fail-' + i, `Implement part ${i} of the importer.`, { complexity: 'bounded' }, 'retry');
      assert.deepEqual([route.tier, route.effort, route.adaptive], ['light', 'xhigh', undefined], mode);
    }
    assert.equal(Object.keys(await readObserved(f.config)).length, mode === 'off' ? 0 : 1, mode);
  }
});

test('whether the work is finished decides, whatever the doubtful outcome choice says', async t => {
  const f = await fixture(t);
  f.config.kernel.points['supervisor.outcome'].mode = 'active';
  f.config.optimization.adaptive = { ...adaptiveDefaults(), minimumSamples: 3, window: 10 };
  await handleHook({ ...event(f.project), hook_event_name: 'UserPromptSubmit', prompt: 'Work through the list.' }, 'claude', { config: f.config });
  const store = new SessionStore(f.config, f.project, 'claude', 'session-test');
  const count = async type => (await store.events()).filter(e => e.type === type).length;
  // Clearly unfinished reports whose outcome choice is unsure (retry, escalate, replan, even complete): each is a
  // failed attempt, filed so that the same task delegated again climbs.
  const doubtful = ['retry', 'escalate', 'replan'];
  for (const [i, outcome] of doubtful.entries()) await run(f, 'doubt-' + i, `Implement part ${i} of the exporter.`, { complexity: 'bounded' }, outcome, 0.3, 0.05);
  assert.equal(await count('failure'), 3);
  assert.notEqual(await store.openFailure(), null);
  const light = profileCatalog(f.config.registry, 'claude').find(p => p.slot === 'light' && p.role === 'implement' && p.rung === 0);
  assert.deepEqual(observedRate(await readObserved(f.config), light, 'implement|bounded'), { n: 3, passed: 0, rate: 0 });
  const fourth = await run(f, 'doubt-4', 'Implement part 4 of the exporter.', { complexity: 'bounded' }, 'retry', 0.3, 0.95);
  assert.deepEqual([fourth.tier, fourth.effort, fourth.adaptive.action], ['standard', 'high', 'start_raised']);
  // ...and that clearly finished report, read as a doubtful 'retry', counted as passed.
  const standard = profileCatalog(f.config.registry, 'claude').find(p => p.slot === 'standard' && p.role === 'implement' && p.rung === 0);
  assert.deepEqual(observedRate(await readObserved(f.config), standard, 'implement|bounded'), { n: 1, passed: 1, rate: 1 });
  // Nothing is counted when the answer is in between, when a confident choice contradicts it, or when a
  // confident replan or escalate says the model was not the problem.
  const [observed, failures] = [await count('observation'), await count('failure')];
  await run(f, 'none-1', 'Implement part 5 of the exporter.', { complexity: 'bounded' }, 'retry', 0.3, 0.5);
  await run(f, 'none-2', 'Implement part 6 of the exporter.', { complexity: 'bounded' }, 'complete', 0.9, 0.05);
  await run(f, 'none-3', 'Implement part 7 of the exporter.', { complexity: 'bounded' }, 'retry', 0.9, 0.95);
  await run(f, 'none-4', 'Implement part 8 of the exporter.', { complexity: 'bounded' }, 'escalate', 0.9, 0.05);
  await run(f, 'none-5', 'Implement part 9 of the exporter.', { complexity: 'bounded' }, 'replan', 0.9, 0.05);
  assert.deepEqual([await count('observation'), await count('failure')], [observed, failures]);
});
