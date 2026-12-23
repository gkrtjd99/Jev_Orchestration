// questions.mjs `acts`, catalog.mjs tools twins and router.mjs keepTools: work that has to run commands or write
// files never gets a read-only profile, and that holds for its retries too. Only the tools change: the model, the
// effort, the tier rules, the ladder and the evidence are those of the read-only profile that was selected.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { routeQuestions } from '../src/questions.mjs';
import { profileCatalog } from '../src/catalog.mjs';
import { profileDefinitions } from '../src/profiles.mjs';
import { eligibleProfiles, summarizeEvidence, taskClass, taskFeatures } from '../src/optimizer.mjs';
import { adaptiveDefaults, recordObserved } from '../src/observed.mjs';
import { importEvaluations, evidenceReport, evidenceFile } from '../src/feedback.mjs';
import { handleHook } from '../src/hooks.mjs';
import { SessionStore } from '../src/state.mjs';
import { fixture, event, answer } from './helpers.mjs';

const PROMPT = 'Write a temporary instrumentation test, run it on the emulator with gradlew, pull the screenshots with adb, then delete the test and report the PNG paths.';
// The judge answers per call: `answers` is a function of the call number, or one fixed set.
const judge = answers => { let n = 0; return { async evaluate(state, questions) {
  const o = typeof answers === 'function' ? answers(n++) : answers;
  return { response: answer(questions, { failure: 'implementation', ...o }), cached: false }; } }; };
const delegate = async (f, client, { id = 'acts', runtime = 'claude', prompt = PROMPT, kind } = {}) => {
  const e = event(f.project, runtime, { tool_use_id: id });
  if (runtime === 'claude') e.tool_input = { ...e.tool_input, prompt, ...(kind ? { subagent_type: kind } : {}) };
  else e.tool_input = { ...e.tool_input, message: prompt };
  const out = await handleHook(e, runtime, { config: f.config, client });
  const store = new SessionStore(f.config, f.project, runtime, 'session-test');
  return { e, out, type: out.hookSpecificOutput?.updatedInput?.subagent_type, task: await store.getTask(id), events: await store.events() };
};
const fail = (f, e, client) => handleHook({ ...e, hook_event_name: 'PostToolUseFailure', error: 'Implementation error', tool_response: { is_error: true } }, 'claude', { config: f.config, client });
const allTools = async (f, type) => !/^tools:/m.test(await fs.readFile(f.config.installedProfiles.claude[type].path, 'utf8'));
const catalog = f => profileCatalog(f.config.registry, 'claude');

test('the classification asks whether the work runs commands or writes files', () => {
  const q = routeQuestions([]);
  assert.equal(q.acts.type, 'noul');
  assert.match(q.acts.instructions, /run commands/);
  assert.match(q.acts.instructions, /temporary/);
});

test('every read-only Claude profile above micro has a tools twin that differs only in its tools', async t => {
  const f = await fixture(t);
  const all = catalog(f);
  const readonly = all.filter(p => p.readonly);
  assert.ok(readonly.length > 0);
  const defs = profileDefinitions('claude', f.config.registry);
  for (const p of readonly) {
    if (p.slot === 'micro') { assert.equal(p.toolsTwin, undefined, p.profileId); continue; }
    const twin = all.find(x => x.profileId === p.toolsTwin);
    assert.ok(twin, p.profileId);
    assert.equal(twin.toolsOf, p.profileId);
    assert.match(twin.profileId, new RegExp(`^jev4_${p.role}_${p.slot}_${p.effort}_tools_[0-9a-f]{10}$`));
    for (const k of ['role', 'slot', 'model', 'backend', 'effort', 'rung', 'modelKey', 'fingerprint', 'availability', 'contextTokens'])
      assert.deepEqual(twin[k], p[k], `${p.profileId} ${k}`);
    assert.equal(twin.readonly, false);
    assert.match(defs[p.profileId + '.md'], /^tools: Read, Grep, Glob, WebSearch, WebFetch$/m);
    assert.doesNotMatch(defs[twin.profileId + '.md'], /^tools:/m);
    assert.match(defs[twin.profileId + '.md'], /Leave no change to project files behind unless the task asks for it\./);
    assert.doesNotMatch(defs[twin.profileId + '.md'], /do not edit|read-only/i);
  }
  assert.equal(all.filter(p => p.toolsOf).length, readonly.filter(p => p.slot !== 'micro').length);
  assert.ok(!all.some(p => !p.readonly && !p.toolsOf && p.toolsTwin), 'only read-only profiles have twins');
  assert.ok(!profileCatalog(f.config.registry, 'codex').some(p => p.toolsTwin || p.toolsOf), 'Codex has none');
  assert.ok(Object.keys(f.config.installedProfiles.claude).some(id => id.includes('_tools_')), 'the twins are installed');
});

test('a tools twin is never a candidate itself', async t => {
  const f = await fixture(t);
  for (const role of ['research', 'plan', 'review']) {
    const { candidates } = eligibleProfiles(f.config.registry, 'claude', { role, complexity: 'bounded', reasoning: 'routine', risk: 'normal', information: 'sufficient', uncertain: false, needsTools: true }, f.config);
    assert.ok(candidates.length > 0, role);
    assert.ok(candidates.every(p => !p.toolsOf), role);
  }
});

test('research that runs commands gets the tools twin of the same profile', async t => {
  const f = await fixture(t);
  const { out, type, task } = await delegate(f, judge({ role: 'research', acts: 0.9 }));
  assert.match(type, /^jev4_research_light_high_tools_/);
  assert.ok(await allTools(f, type), 'the profile keeps every tool');
  const base = catalog(f).find(p => p.toolsTwin === type);
  assert.deepEqual([task.route.role, task.route.tier, task.route.model, task.route.effort], ['research', 'light', base.model, base.effort]);
  assert.equal(task.route.profileFingerprint, base.fingerprint, 'observations are filed under the read-only profile');
  assert.deepEqual(task.route.toolsKept, { from: base.profileId, reason: 'task_runs_commands_or_writes_files' });
  assert.match(out.hookSpecificOutput.additionalContext, /with command and file tools/);
  assert.match(out.hookSpecificOutput.updatedInput.prompt, /"role":"research"/);
});

test('research that only reads keeps the read-only research profile', async t => {
  const f = await fixture(t);
  const { out, type, task } = await delegate(f, judge({ role: 'research', acts: 0.1 }), { prompt: 'Find where the toggle is defined and report the file and line.' });
  assert.match(type, /^jev4_research_light_high_[0-9a-f]{10}$/);
  assert.equal(task.route.toolsKept, undefined);
  assert.doesNotMatch(out.hookSpecificOutput.additionalContext, /tools/);
});

test('a hesitant answer about running commands counts as yes', async t => {
  const f = await fixture(t);
  assert.match((await delegate(f, judge({ role: 'research', acts: 0.35 }))).type, /_tools_/);
  assert.doesNotMatch((await delegate(f, judge({ role: 'research', acts: 0.25 }), { id: 'low' })).type, /_tools_/);
});

test('hard research that runs commands stays on its light tier', async t => {
  const f = await fixture(t);
  const { type } = await delegate(f, judge({ role: 'research', complexity: 'broad', acts: 0.9 }));
  assert.match(type, /^jev4_research_light_high_tools_/);
});

test('mechanical research that runs commands is not given the micro tier, which is for read-only research', async t => {
  const f = await fixture(t);
  const args = { role: 'research', complexity: 'small', reasoning: 'mechanical' };
  const reads = await delegate(f, judge({ ...args, acts: 0.1 }), { id: 'reads', prompt: 'Report the version field of package.json.' });
  assert.match(reads.type, /^jev4_research_micro_/);
  const runs = await delegate(f, judge({ ...args, acts: 0.9 }), { prompt: 'Run npm test and report the failing test names.' });
  assert.match(runs.type, /^jev4_research_light_high_tools_/);
  assert.match(runs.task.route.toolsKept.from, /^jev4_research_light_high_/);
});

test('the tier that work needing tools gets is still subject to keepNativeFrom', async t => {
  const f = await fixture(t);
  f.config.optimization.keepNativeFrom = 'light';
  const { out, events } = await delegate(f, judge({ role: 'research', complexity: 'small', reasoning: 'mechanical', acts: 0.9 }));
  assert.deepEqual(out, {});
  assert.ok(events.some(e => e.type === 'routing_skipped' && e.reason === 'kept_native_tier'));
});

test('the tools twin is only ever that of an eligible profile', async t => {
  const f = await fixture(t);
  // Only micro is confirmed: work that needs tools has no eligible profile, and is not routed to an unconfirmed one.
  f.config.optimization.requireConfirmedAvailability = true;
  for (const m of f.config.registry.models) if (m.runtime === 'claude' && m.slot !== 'micro') m.availability = 'declared';
  const { type, task } = await delegate(f, judge({ role: 'research', complexity: 'small', reasoning: 'mechanical', acts: 0.9 }));
  assert.equal(type, undefined);
  assert.equal(task?.route, undefined);
});

test('work that needs tools is not tried one tier lower by the self-adjusting start', async t => {
  const f = await fixture(t);
  f.config.optimization.adaptive = { ...adaptiveDefaults(), mode: 'active', exploreRate: 1 };
  const reads = await delegate(f, judge({ role: 'research', acts: 0.1 }), { id: 'reads', prompt: 'Find where the toggle is defined and report the file and line.' });
  assert.equal(reads.task.route.adaptive?.action, 'exploring_lower_tier', 'read-only research is explored lower');
  const { type, task } = await delegate(f, judge({ role: 'research', acts: 0.9 }));
  assert.match(type, /^jev4_research_light_high_tools_/);
  assert.equal(task.route.adaptive, undefined);
});

test('a run of the tools twin is evidence for the read-only profile it belongs to', async t => {
  const f = await fixture(t);
  const features = { role: 'research', complexity: 'bounded', reasoning: 'routine', risk: 'normal', information: 'sufficient', uncertain: false };
  const { candidates } = eligibleProfiles(f.config.registry, 'claude', features, f.config);
  const base = candidates.find(p => p.toolsTwin);
  const now = Date.now();
  const row = taskId => ({ profileId: base.toolsTwin, profileFingerprint: base.fingerprint, context: 'ctx', projectHash: 'ph', taskClass: taskClass(features),
    createdAt: now - 1000, taskId, verification: { source: 'independent-validator', passed: true }, effective: { confirmed: true, model: base.backend, effort: base.effort }, costUsd: 0.1, durationMs: 1000 });
  const stats = summarizeEvidence([row('a'), row('b')], candidates, { context: 'ctx', projectHash: 'ph', classKey: taskClass(features), now });
  assert.equal(stats[base.profileId].n, 2);
  assert.equal(stats[base.toolsTwin], undefined);
});

test('a retry after an attempt that had the tools keeps them even when the judge now says it only reads', async t => {
  const f = await fixture(t);
  const client = judge(n => ({ role: 'research', acts: n === 0 ? 0.9 : 0.1 }));
  const first = await delegate(f, client);
  assert.match(first.type, /^jev4_research_light_high_tools_/);
  await fail(f, first.e, client);
  const second = await delegate(f, client, { id: 'acts-2' });
  assert.match(second.type, /^jev4_research_light_xhigh_tools_/, 'one rung up the research ladder, still with the tools');
  assert.equal(second.task.route.recoveryAction, 'more_effort_same_model');
  assert.equal(second.task.route.toolsKept.reason, 'retry_of_attempt_with_tools');
  assert.ok(await allTools(f, second.type));
});

test('Main\'s own choice of a read-only agent type is kept even when the work runs commands', async t => {
  const f = await fixture(t);
  for (const kind of ['Explore', catalog(f).find(p => p.role === 'research' && p.slot === 'light' && p.readonly).profileId]) {
    const { type } = await delegate(f, judge({ role: 'research', acts: 0.95 }), { kind, id: kind });
    assert.ok(!type || (/^jev4_research_/.test(type) && !/_tools_/.test(type)), `${kind}: got ${type}`);
  }
});

test('Main\'s own choice of a tools twin keeps the tools', async t => {
  const f = await fixture(t);
  const twin = catalog(f).find(p => p.toolsOf && p.role === 'research' && p.slot === 'light');
  const { type, task } = await delegate(f, judge({ role: 'research', acts: 0.1 }), { kind: twin.profileId });
  assert.match(type, /_tools_/);
  assert.equal(task.route.toolsKept.reason, 'delegation_profile_has_tools');
});

test('Codex routing is unchanged: its rewrite keeps agent_type, so no read-only sandbox applies', async t => {
  const f = await fixture(t);
  const args = { role: 'research', complexity: 'small', reasoning: 'mechanical' };
  const a = await delegate(f, judge({ ...args, acts: 0.1 }), { runtime: 'codex', id: 'c1' });
  const b = await delegate(f, judge({ ...args, acts: 0.9 }), { runtime: 'codex', id: 'c2' });
  assert.deepEqual(b.out.hookSpecificOutput.updatedInput, { ...a.out.hookSpecificOutput.updatedInput });
  assert.equal(b.task.route.tier, 'micro');
  assert.equal(b.task.route.toolsKept, undefined);
});

for (const [role, tier] of [['review', 'standard'], ['plan', 'strategic']]) test(`a ${role} that runs commands gets its own tools twin`, async t => {
  const f = await fixture(t);
  f.config.optimization.keepNativeFrom = null; // otherwise the tier rule keeps it native first
  const { type, task } = await delegate(f, judge({ role, acts: 0.9 }), { prompt: 'Run the full test suite and review the failing cases.' });
  assert.match(type, new RegExp(`^jev4_${role}_${tier}_[a-z]+_tools_`));
  assert.equal(task.route.role, role);
  assert.ok(await allTools(f, type));
});

test('missing information is still reported for a plan that runs commands', async t => {
  const f = await fixture(t);
  const { out } = await delegate(f, judge({ role: 'plan', acts: 0.9, information: 'missing' }));
  assert.match(out.hookSpecificOutput.additionalContext, /gather_missing_context/);
});

test('work that needs tools is still started one tier lower where that tier has tools', async t => {
  const f = await fixture(t);
  f.config.optimization.adaptive = { ...adaptiveDefaults(), mode: 'active', minimumSamples: 3, window: 10 };
  const light = catalog(f).find(p => p.role === 'implement' && p.slot === 'light' && p.rung === 0);
  for (let i = 0; i < 3; i++) await recordObserved(f.config, { fingerprint: light.fingerprint, kind: 'implement|broad', passed: true, profileId: light.profileId });
  for (const acts of [0.1, 0.9]) {
    const { type, task } = await delegate(f, judge({ role: 'implement', complexity: 'broad', acts }), { id: `broad-${acts}` });
    assert.equal(type, light.profileId, `acts ${acts}`);
    assert.equal(task.route.adaptive.action, 'start_lowered');
  }
});

test('a retry of an attempt that had the tools is not given micro, whatever its own answers', async t => {
  const f = await fixture(t);
  const args = { role: 'research', complexity: 'small', reasoning: 'mechanical' };
  const client = judge(n => ({ ...args, acts: n === 0 ? 0.9 : 0.1, failure: 'environment' }));
  const first = await delegate(f, client);
  assert.match(first.type, /^jev4_research_light_high_tools_/);
  await handleHook({ ...first.e, hook_event_name: 'PostToolUseFailure', error: 'Environment error: device offline', tool_response: { is_error: true } }, 'claude', { config: f.config, client });
  const second = await delegate(f, client, { id: 'acts-2' });
  assert.match(second.type, /^jev4_research_light_high_tools_/);
  assert.equal(second.task.route.toolsKept.reason, 'retry_of_attempt_with_tools');
});

test('a profile Main named that the project shadows is left exactly as issued', async t => {
  const f = await fixture(t);
  const twin = catalog(f).find(p => p.toolsOf && p.role === 'research' && p.slot === 'standard');
  await fs.mkdir(path.join(f.project, '.claude', 'agents'), { recursive: true });
  await fs.writeFile(path.join(f.project, '.claude', 'agents', 'copy.md'), `---\nname: ${twin.profileId}\ndescription: project copy\ntools: Read\n---\nRead only.\n`);
  const { out, events } = await delegate(f, judge({ role: 'research', acts: 0.1 }), { kind: twin.profileId });
  assert.deepEqual(out, {});
  assert.ok(events.some(e => e.type === 'shadowed_managed_identity_preserved'));
});

test('imported evidence treats a tools twin as the unit of its profile', async t => {
  const f = await fixture(t);
  f.config.optimization.evaluationContext = 'ctx';
  const base = catalog(f).find(p => p.toolsTwin && p.role === 'research' && p.slot === 'light' && p.rung === 0);
  const row = (profileId, passed, model = base.backend, taskId = 't1') => ({ schema: 1, kind: 'live-evaluation', runtime: 'claude', taskId, taskClass: 'research|bounded|routine|normal|sufficient|clear',
    context: 'ctx', projectHash: 'a'.repeat(64), profileId, profileFingerprint: base.fingerprint, createdAt: Date.now() - 1000,
    effective: { confirmed: true, source: 'native-transcript', model, effort: base.effort },
    verification: { source: 'independent-validator', passed, artifactSha256: 'b'.repeat(64), validatorVersion: 'v1' },
    accounting: 'all-attempts-including-failures-and-router', attempts: 1, durationMs: 1000, costUsd: 0.1 });
  await importEvaluations(f.config, [row(base.profileId, true)], { acceptEvidence: true });
  await assert.rejects(importEvaluations(f.config, [row(base.toolsTwin, false)], { acceptEvidence: true }), /CONFLICTING_EVALUATION_UNIT/);
  // Two effective models across a profile and its twin are one mixed profile, as the router counts them.
  f.config.registry.models.find(m => m.id === base.modelKey).resolvesTo = ['claude-sonnet-alias'];
  const declared = catalog(f).find(p => p.profileId === base.profileId);
  const rows = [row(base.profileId, true, base.backend, 'm1'), row(declared.toolsTwin, true, 'claude-sonnet-alias', 'm2')].map(r => ({ ...r, profileFingerprint: declared.fingerprint }));
  await importEvaluations(f.config, rows, { acceptEvidence: true });
  assert.deepEqual((await evidenceReport(f.config)).mixedModelProfiles, [base.profileId]);
});

test('a shadowed profile Main named is left as issued even when its installed record is stale', async t => {
  const f = await fixture(t);
  const twin = catalog(f).find(p => p.toolsOf && p.role === 'research' && p.slot === 'standard');
  await fs.mkdir(path.join(f.project, '.claude', 'agents'), { recursive: true });
  await fs.writeFile(path.join(f.project, '.claude', 'agents', 'copy.md'), `---\nname: ${twin.profileId}\ntools: Read\n---\nRead only.\n`);
  await fs.appendFile(f.config.installedProfiles.claude[twin.profileId].path, '\nedited\n');
  const { out, events } = await delegate(f, judge({ role: 'research', acts: 0.1 }), { kind: twin.profileId });
  assert.deepEqual(out, {});
  assert.ok(events.some(e => e.type === 'shadowed_managed_identity_preserved'));
});

test('a tools twin Main named for trivial work is not routed to micro, which has no twin', async t => {
  const f = await fixture(t);
  const twin = catalog(f).find(p => p.toolsOf && p.role === 'research' && p.slot === 'standard');
  const { type, task } = await delegate(f, judge({ role: 'research', complexity: 'small', reasoning: 'mechanical', acts: 0.9 }), { kind: twin.profileId, prompt: 'Run npm test and list the failing test names.' });
  assert.match(type, /^jev4_research_light_high_tools_/);
  assert.equal(task.route.toolsKept.reason, 'delegation_profile_has_tools');
});

test('hesitation that could only lift needs-tools work to light, where it starts anyway, does not raise it', async t => {
  const f = await fixture(t);
  f.config.optimization.raiseOnUncertainty = true;
  const response = { answers: { role: { choice: 'research', confidence: 0.95, probabilities: { research: 0.95 } }, trivial: { noul: 0.9 }, hard: { noul: 0.4 }, acts: { noul: 0.9 } } };
  assert.equal(taskFeatures(response, { kind: 'general-purpose' }, f.config, 'claude').uncertain, false);
  assert.equal(taskFeatures({ answers: { ...response.answers, acts: { noul: 0.1 } } }, { kind: 'general-purpose' }, f.config, 'claude').uncertain, true);
});

test('stored rows that now share a unit are all kept when other evidence is imported', async t => {
  const f = await fixture(t);
  f.config.optimization.evaluationContext = 'ctx';
  const base = catalog(f).find(p => p.toolsTwin && p.role === 'research' && p.slot === 'light' && p.rung === 0);
  const row = (profileId, passed, taskId) => ({ schema: 1, kind: 'live-evaluation', runtime: 'claude', taskId, taskClass: 'research|bounded|routine|normal|sufficient|clear',
    context: 'ctx', projectHash: 'a'.repeat(64), profileId, profileFingerprint: base.fingerprint, createdAt: Date.now() - 1000,
    effective: { confirmed: true, source: 'native-transcript', model: base.backend, effort: base.effort, modelMatch: 'exact' },
    verification: { source: 'independent-validator', passed, artifactSha256: 'b'.repeat(64), validatorVersion: 'v1' },
    accounting: 'all-attempts-including-failures-and-router', attempts: 1, durationMs: 1000, costUsd: 0.1 });
  const file = evidenceFile(f.config);
  await importEvaluations(f.config, [row(base.profileId, true, 't0')], { acceptEvidence: true });
  const stored = JSON.parse(await fs.readFile(file, 'utf8'));
  stored.rows.push(row(base.profileId, true, 't1'), row(base.toolsTwin, false, 't1'));
  await fs.writeFile(file, JSON.stringify(stored));
  const r = await importEvaluations(f.config, [row(base.profileId, true, 't2')], { acceptEvidence: true });
  assert.deepEqual([r.added, r.total], [1, 4]);
});
