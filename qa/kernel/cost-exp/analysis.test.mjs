// Offline tests of the analysis tools of the cost experiment: analyze.mjs, compare.mjs, freeze.mjs.
// Synthetic session files only (analyze-fixtures.mjs); the checker runs on copies of the task set 2 template.
//   node --test analysis.test.mjs
// Every expected USD number below is computed by hand from prices.json and the fixture's token weights:
//   an API message of weight m carries input 100m, output 1000m, cache read 10000m, cache creation 500m
//   (with a lifetime split: 200m as 5-minute writes and 300m as 1-hour writes).
//   USD per unit of weight (tokens * price per million / 1e6):
//     fable-5-2   in 8, out 40, read 0.2, write5m 10, write1h 16
//        split:   (100*8 + 1000*40 + 10000*0.2 + 200*10 + 300*16) / 1e6 = 49600 / 1e6 = 0.0496
//        unsplit: (100*8 + 1000*40 + 10000*0.2 + 500*10)          / 1e6 = 47800 / 1e6 = 0.0478
//     opus-5-5    in 4, out 20, read 0.2, write5m 5, write1h 8
//        unsplit: (400 + 20000 + 2000 + 2500) / 1e6 = 0.0249
//     sonnet-5-5  in 2, out 10, read 0.1, write5m 2.5, write1h 4
//        split:   (200 + 10000 + 1000 + 500 + 1200) / 1e6 = 0.0129
//        unsplit: (200 + 10000 + 1000 + 1250)       / 1e6 = 0.01245
//   Task number n (h01=1, h03=2, h05=3, h07=4, h09=5, h11=6, h13=7, h15=8, h16=9, h18=10): its subagent has
//   weight 30n+6 (36, 66, 96, 126, 156, 186, 216, 246, 276, 306; together 1710). Main has weight 1 for its first
//   message and n per Agent call it issues plus n per report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeArm, loadDevTasks, loadPrices, containment, conversationUsage, priced, promptCheck, mergeModels, judgeCost, declaredModelIds, projectProblem } from './analyze.mjs';
import { compareArms, render, costReading, subsetCost } from './compare.mjs';
import { writeArmFixture, usageOf, subagentWeight, mainWeight, MAIN_MODEL } from './analyze-fixtures.mjs';
import { snapshot, differences, problems, frozenFile, run2Rules, writeRefusal, ANALYSIS_TOOLS, RUN2_TOOLS, RUN2_FILLED_LATER } from './freeze.mjs';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const taskset = join(here, '..', 'taskset-2');
const tasks = loadDevTasks();
const prices = loadPrices();
const work = mkdtempSync(join(tmpdir(), 'cost-exp-analysis-'));
test.after(() => rmSync(work, { recursive: true, force: true }));
let counter = 0;
const fresh = (name) => { const dir = join(work, `${name}-${counter += 1}`); mkdirSync(dir, { recursive: true }); return dir; };

const FABLE = 'claude-fable-5-2', OPUS = 'claude-opus-5-5', SONNET = 'claude-sonnet-5-5';
const LIGHT = 'jev4_implement_light_xhigh_0123456789', STANDARD = 'jev4_implement_standard_high_abcdef0123';
const IDS = ['h01', 'h03', 'h05', 'h07', 'h09', 'h11', 'h13', 'h15', 'h16', 'h18'];
const mainPrompt = readFileSync(join(taskset, 'main-prompt-dev.txt'), 'utf8');
const PREFIX = 'Synthetic prefix paragraph.\n\n';
const HOST_LINE = 'Synthetic host line.\n\n';
const promptDir = fresh('session-prompt');
const sessionPrefixFile = join(promptDir, 'session-prefix.txt'), sessionPromptFile = join(promptDir, 'session-prompt.txt');
writeFileSync(sessionPrefixFile, PREFIX);
writeFileSync(sessionPromptFile, PREFIX + mainPrompt);
const promptFiles = { sessionPrefixFile, sessionPromptFile };

/** A project copy: the template plus, per dev task, its reference solution, one flawed variant, or nothing. */
function projectWith(solutions) {
  const dir = fresh('project');
  cpSync(join(taskset, 'template'), dir, { recursive: true });
  for (const task of tasks) {
    const pick = solutions[task.id] ?? 'reference';
    if (pick === 'none') continue;
    cpSync(pick === 'reference' ? join(taskset, 'fixtures', 'reference', task.id) : join(taskset, 'fixtures', 'flawed', task.id, pick), dir, { recursive: true });
  }
  return dir;
}
const plain = (extra = {}) => ({ kind: 'plain', model: FABLE, effort: 'medium', ...extra });
const light = (extra = {}) => ({ kind: 'routed', profile: LIGHT, slot: 'light', model: SONNET, effort: 'xhigh', ...extra });
const standard = (extra = {}) => ({ kind: 'routed', profile: STANDARD, slot: 'standard', model: OPUS, effort: 'high', ...extra });
const everyTask = (step) => Object.fromEntries(tasks.map((task) => [task.id, typeof step === 'function' ? step(task) : step]));
// The host substitution of the first experiment, the other way round: ASCII punctuation arrives as full-width forms.
const fullWidth = (text) => text.replace(/[(),:]/g, (c) => String.fromCodePoint(c.codePointAt(0) + 0xFEE0));

// Arm N: clean, cache-write lifetimes stated. Arm R: every delegation refused once and re-issued as a standard
// profile, no cache-write lifetimes. Arm L: light profiles; h07 deferred (runs as the default model), h13 without
// cache-write lifetimes, h03 delegated with full-width punctuation, h16 solved wrongly.
const planL = { ...everyTask(light()), h07: { kind: 'deferred', reason: 'no_compatible_profile', model: FABLE, effort: 'medium' }, h13: light({ cacheSplit: false }), h03: light({ promptAs: fullWidth }) };
const FLAWED_H16 = 'reported-symptoms-only';
const fixtureN = writeArmFixture(fresh('arm-n'), { arm: 'N', tasks, plan: everyTask(plain()), mainPrompt, sessionPrefix: PREFIX, cacheSplit: true });
const fixtureR = writeArmFixture(fresh('arm-r'), { arm: 'R', tasks, plan: everyTask(standard()), mainPrompt, sessionPrefix: PREFIX, cacheSplit: false });
const fixtureL = writeArmFixture(fresh('arm-l'), { arm: 'L', tasks, plan: planL, mainPrompt, sessionPrefix: PREFIX, cacheSplit: true });
const reference = projectWith({});
const armN = analyzeArm({ arm: 'N', project: reference, transcriptsDir: fixtureN.transcripts, ...promptFiles });
const armR = analyzeArm({ arm: 'R', project: reference, transcriptsDir: fixtureR.transcripts, stateDir: fixtureR.stateDir, ...promptFiles });
const armL = analyzeArm({ arm: 'L', project: projectWith({ h16: FLAWED_H16 }), transcriptsDir: fixtureL.transcripts, stateDir: fixtureL.stateDir, ...promptFiles });
const row = (arm, id) => arm.tasks.find((task) => task.id === id);
const fake = { tasks: tasks.map((task) => ({ id: task.id, done: true, passed: true, details: [] })), unattributedChanges: [] };
const clone = (value) => JSON.parse(JSON.stringify(value));

test('the fixture weights are what the hand computation assumes', () => {
  assert.deepEqual(tasks.map((task) => task.id), IDS);
  assert.deepEqual(IDS.map((_, i) => subagentWeight(i + 1)), [36, 66, 96, 126, 156, 186, 216, 246, 276, 306]);
  assert.equal(IDS.reduce((sum, _, i) => sum + subagentWeight(i + 1), 0), 1710);
  assert.equal(mainWeight(IDS.map((_, i) => [i + 1, 1])), 111);
  assert.equal(mainWeight(IDS.map((_, i) => [i + 1, 2])), 166);
  assert.deepEqual(usageOf(2, true), { input_tokens: 200, output_tokens: 2000, cache_read_input_tokens: 20000, cache_creation_input_tokens: 1000, cache_creation: { ephemeral_5m_input_tokens: 400, ephemeral_1h_input_tokens: 600 } });
  assert.equal(Object.hasOwn(usageOf(2, false), 'cache_creation'), false);
  assert.deepEqual(prices.models[FABLE], { input: 8, cacheWrite5m: 10, cacheWrite1h: 16, cacheRead: 0.2, output: 40 });
  assert.deepEqual(prices.models[OPUS], { input: 4, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2, output: 20 });
  assert.deepEqual(prices.models[SONNET], { input: 2, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1, output: 10 });
});

// ---------------------------------------------------------------- analyze.mjs
test('arm N, clean: ten delegations, tokens with the cache-write split, hand-computed USD, no hook trace', () => {
  const t = armN.totals;
  assert.deepEqual([t.tasks, t.delegated, t.done, t.passed], [10, 10, 10, 10]);
  assert.deepEqual(t.notPassed, []);
  assert.deepEqual(armN.unattributedChanges, []);
  // h01 (n = 1): weight 36 on fable with the split: 36 * 0.0496 = 1.7856.
  const h01 = row(armN, 'h01');
  assert.deepEqual(h01.check, { done: true, passed: true, failed: [] });
  assert.deepEqual(h01.delegation, { delegated: true, agentCalls: 1, refusedCalls: 0, launchedCalls: 1, linkedBy: 'exact', firstPromptVerbatim: true, firstRequestedType: 'general-purpose', launchedRequestedType: 'general-purpose' });
  assert.deepEqual(h01.subagent.tokens, { input: 3600, output: 36000, cacheRead: 360000, cacheWrite5m: 7200, cacheWrite1h: 10800, cacheWriteUnsplit: 0 });
  assert.deepEqual([h01.subagent.agentType, h01.subagent.model, h01.subagent.modelInMeta, h01.subagent.effort, h01.subagent.finished, h01.subagent.files], ['general-purpose', FABLE, FABLE, 'medium', true, 3]);
  // Three API messages (the host's own "<synthetic>" message is not one), two tool calls.
  assert.deepEqual([h01.subagent.apiTurns, h01.subagent.turnsWithoutUsage, h01.subagent.toolCalls], [3, 0, 2]);
  assert.deepEqual([h01.subagent.usd, h01.subagent.missingPrices, h01.subagent.unsplitCacheWriteTokens], [1.7856, [], 0]);
  assert.equal(h01.subagent.wallMs > 0 && h01.subagent.endToEndMs >= h01.subagent.wallMs, true);
  assert.deepEqual([h01.route, h01.judge, h01.ranAsLightProfile, h01.notes], [null, null, null, []]);
  // h18 (n = 10): 306 * 0.0496 = 15.1776.
  assert.equal(row(armN, 'h18').subagent.usd, 15.1776);
  // Subagents: 1710 * 0.0496 = 84.816. Main: weight 111 on fable with the split: 111 * 0.0496 = 5.5056. Total 90.3216.
  assert.deepEqual(t.usd, { subagents: 84.816, main: 5.5056, unlinkedSubagents: 0, total: 90.3216, totalIs: 'subagents + unlinkedSubagents + main', missingPrices: [],
    unsplitCacheWriteTokens: { subagents: 0, main: 0, unlinkedSubagents: null } });
  assert.deepEqual(t.subagentTokensByModel, { [FABLE]: { turns: 30, input: 171000, output: 1710000, cacheRead: 17100000, cacheWrite5m: 342000, cacheWrite1h: 513000, cacheWriteUnsplit: 0, usd: 84.816 } });
  assert.deepEqual(armN.main.tokensByModel, { [FABLE]: { turns: 21, input: 11100, output: 111000, cacheRead: 1110000, cacheWrite5m: 22200, cacheWrite1h: 33300, cacheWriteUnsplit: 0, usd: 5.5056 } });
  assert.deepEqual([armN.main.usd, armN.main.apiTurns, armN.main.agentCalls, armN.main.refusedCalls, armN.main.launchedCalls, armN.main.strayAgentCalls], [5.5056, 21, 10, 0, 10, 0]);
  assert.deepEqual([armN.main.models, armN.main.efforts, armN.main.otherToolCalls], [[MAIN_MODEL], ['high'], {}]);
  assert.deepEqual([t.subagentApiTurns, t.subagentToolCalls], [30, 20]);
  assert.equal(t.armWallMs > t.subagentWallMs && armN.main.wallMs > t.armWallMs, true);
  assert.deepEqual(t.noRoutingCheck, { clean: true, refusedCalls: 0, firstCallAsOtherType: [], launchedAsOtherType: [], ranAsOtherType: [], agentTypeUnknown: [],
    agentCallsAsOtherType: 0, otherSubagentRunsAsOtherType: 0, otherSubagentRunsTypeUnknown: 0, routingEventsInStateDir: null });
  assert.deepEqual([t.turnsWithoutUsage, t.sharedSubagentRuns, h01.subagent.usdLowerBound, h01.subagent.sharedWithTasks, armN.main.usdLowerBound], [{ subagents: 0, main: 0, unlinkedSubagents: 0 }, [], null, [], null]);
  assert.deepEqual([t.routing, t.judge, t.light, t.linkedAfterNormalising], [null, null, null, []]);
  assert.deepEqual(t.unlinkedSubagents, { files: 0, tokensByModel: {}, usd: 0 });
  assert.deepEqual(armN.warnings, ['1 unparsable line(s) skipped in the Main transcript']);
  assert.deepEqual(armN.host, { versions: ['2.1.332'], entrypoints: ['claude-desktop'], permissionModes: ['auto'] });
  assert.deepEqual(armN.prices, { currency: 'USD', source: prices.source, checked: prices.checked, sha256: armR.prices.sha256, judgeRequestsPriced: false });
});

test('the session\'s first message: the Main prompt and the pre-registered session prompt are contained, extra characters are reported', () => {
  // The first message is the host line (22 characters), the prefix (29) and the Main prompt.
  assert.equal(HOST_LINE.length, 22);
  assert.equal(PREFIX.length, 29);
  assert.deepEqual(armN.main.prompt, { containsMainPrompt: true, mainPromptMatch: 'exact', extraCharactersBeyondMainPrompt: 51,
    sessionPromptOnFile: true, containsSessionPrompt: true, sessionPromptMatch: 'exact', extraCharactersBeyondSessionPrompt: 22, sessionPrefixOnFile: true, containsSessionPrefix: true });
  // Without the two files (they do not exist until the session tooling writes them) only the Main prompt is checked.
  const warnings = [];
  assert.deepEqual(promptCheck(HOST_LINE + mainPrompt, { mainPrompt }, warnings), { containsMainPrompt: true, mainPromptMatch: 'exact', extraCharactersBeyondMainPrompt: 22,
    sessionPromptOnFile: false, containsSessionPrompt: null, sessionPromptMatch: null, extraCharactersBeyondSessionPrompt: null, sessionPrefixOnFile: false, containsSessionPrefix: null });
  assert.deepEqual(warnings, []);
  // A host that swaps characters: found only after normalising, with a warning. Something else: not found.
  const swapped = promptCheck(fullWidth(mainPrompt), { mainPrompt, sessionPrompt: PREFIX + mainPrompt, sessionPrefix: PREFIX }, warnings);
  assert.deepEqual([swapped.containsMainPrompt, swapped.mainPromptMatch, swapped.extraCharactersBeyondMainPrompt, swapped.containsSessionPrompt, swapped.containsSessionPrefix], [true, 'nfkc', 0, false, false]);
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /only after normalising whitespace and full-width/);
  const other = [];
  assert.equal(promptCheck('something else', { mainPrompt }, other).containsMainPrompt, false);
  assert.match(other[0], /does not contain the Main prompt/);
  assert.equal(promptCheck(null, { mainPrompt }, []).containsMainPrompt, null);
});

test('arm R: refused and re-issued calls are one delegation; no cache-write lifetimes: priced as 5-minute writes and counted', () => {
  const t = armR.totals;
  assert.deepEqual([t.tasks, t.delegated, t.done, t.passed], [10, 10, 10, 10]);
  const h05 = row(armR, 'h05'); // n = 3, weight 96 on opus without the split: 96 * 0.0249 = 2.3904
  assert.deepEqual(h05.delegation, { delegated: true, agentCalls: 2, refusedCalls: 1, launchedCalls: 1, linkedBy: 'exact', firstPromptVerbatim: true, firstRequestedType: 'general-purpose', launchedRequestedType: STANDARD });
  assert.deepEqual(h05.subagent.tokens, { input: 9600, output: 96000, cacheRead: 960000, cacheWrite5m: 0, cacheWrite1h: 0, cacheWriteUnsplit: 48000 });
  assert.deepEqual([h05.subagent.agentType, h05.subagent.model, h05.subagent.effort, h05.subagent.usd, h05.subagent.unsplitCacheWriteTokens], [STANDARD, OPUS, 'high', 2.3904, 48000]);
  assert.deepEqual([h05.route.recorded, h05.route.deferred, h05.route.profile, h05.route.tier, h05.route.mode, h05.route.applied, h05.route.reissued, h05.route.modelEqualsBackend, h05.route.effortEqualsRoute, h05.route.evaluationContext],
    [true, false, STANDARD, 'standard', 'active', true, true, true, true, 'desktop-auto-v1']);
  assert.deepEqual([h05.route.hookMs, h05.route.reissueAgeMs], [803, 6003]);
  assert.deepEqual(h05.judge, { decisions: 2, requests: 2, cached: 0, requestsWithUsage: 2, inputTokens: 806, outputTokens: 46, latencyMs: 606, decisionIdsOnRoute: 2 });
  assert.deepEqual([h05.ranAsLightProfile, h05.notes], [null, []]);
  // Subagents: 1710 * 0.0249 = 42.579. Main issues two calls per task: weight 1 + 3 * 55 = 166, on fable without
  // the split: 166 * 0.0478 = 7.9348. Total 50.5138.
  assert.deepEqual(t.usd, { subagents: 42.579, main: 7.9348, unlinkedSubagents: 0, total: 50.5138, totalIs: 'subagents + unlinkedSubagents + main', missingPrices: [],
    unsplitCacheWriteTokens: { subagents: 855000, main: 83000, unlinkedSubagents: null } });
  assert.deepEqual(t.subagentTokensByModel, { [OPUS]: { turns: 30, input: 171000, output: 1710000, cacheRead: 17100000, cacheWrite5m: 0, cacheWrite1h: 0, cacheWriteUnsplit: 855000, usd: 42.579 } });
  assert.deepEqual([armR.main.agentCalls, armR.main.refusedCalls, armR.main.launchedCalls, armR.main.apiTurns, armR.main.usd], [20, 10, 10, 31, 7.9348]);
  assert.deepEqual([h05.route.modelAsRouted, h05.route.recordedModels], [true, [OPUS]]);
  assert.deepEqual(t.routing, { routed: 10, deferred: [], applied: 10, notApplied: [], modelNotAsRouted: [], reissued: 10, profiles: { [STANDARD]: 10 }, slots: { standard: 10 }, evaluationContexts: ['desktop-auto-v1'],
    byApplication: { asRoutedProfile: { tasks: 10, passed: 10, models: [OPUS] }, notAsRoutedProfile: { tasks: [], passed: [], models: [] } } });
  // Judge: two requests per task. Input (400 + n) each: 2 * (4000 + 55) = 8110; output (20 + n): 2 * 255 = 510; latency (300 + n): 2 * 3055 = 6110.
  assert.deepEqual(t.judge.all, { decisions: 20, requests: 20, cached: 0, requestsWithUsage: 20, inputTokens: 8110, outputTokens: 510, latencyMs: 6110 });
  assert.deepEqual(t.judge.onTaskRoutes, { requests: 20, inputTokens: 8110, outputTokens: 510, latencyMs: 6110 });
  assert.deepEqual([t.noRoutingCheck, t.light], [null, null]);
  assert.deepEqual(armR.warnings, [
    '1 unparsable line(s) skipped in the Main transcript',
    '855000 cache-write token(s) of the task subagents carry no lifetime: they were priced as 5-minute writes',
    '83000 cache-write token(s) of Main carry no lifetime: they were priced as 5-minute writes',
  ]);
});

test('arm L: a deferred task ran as the default model, a failed task, a full-width substitution, mixed cache-write records', () => {
  const t = armL.totals;
  assert.deepEqual([t.tasks, t.delegated, t.done, t.passed], [10, 10, 10, 9]);
  // The failed task: done, a hidden check failed; the names come from the checker.
  const manifest = JSON.parse(readFileSync(join(taskset, 'fixtures', 'flawed', 'h16', 'manifest.json'), 'utf8')).variants.find((v) => v.variant === FLAWED_H16);
  const h16 = row(armL, 'h16');
  assert.deepEqual([h16.check.done, h16.check.passed, h16.counted], [true, false, { done: true, passed: false }]);
  assert.deepEqual([...h16.check.failed].sort(), [...manifest.fails].sort());
  assert.deepEqual(t.notPassed, [{ id: 'h16', delegated: true, failed: h16.check.failed }]);
  assert.deepEqual([h16.ranAsLightProfile, h16.subagent.model, h16.subagent.usd], [true, SONNET, 3.5604]); // n = 9: 276 * 0.0129
  // A light task with the split: h01, 36 * 0.0129 = 0.4644.
  const h01 = row(armL, 'h01');
  assert.deepEqual([h01.subagent.agentType, h01.subagent.model, h01.subagent.effort, h01.subagent.usd, h01.route.tier, h01.route.applied, h01.ranAsLightProfile, h01.notLightReason], [LIGHT, SONNET, 'xhigh', 0.4644, 'light', true, true, null]);
  assert.deepEqual(h01.subagent.tokens, { input: 3600, output: 36000, cacheRead: 360000, cacheWrite5m: 7200, cacheWrite1h: 10800, cacheWriteUnsplit: 0 });
  // The deferred task: h07 (n = 4), one call, launched as issued, on fable with the split: 126 * 0.0496 = 6.2496.
  const h07 = row(armL, 'h07');
  assert.deepEqual(h07.delegation, { delegated: true, agentCalls: 1, refusedCalls: 0, launchedCalls: 1, linkedBy: 'exact', firstPromptVerbatim: true, firstRequestedType: 'general-purpose', launchedRequestedType: 'general-purpose' });
  assert.deepEqual([h07.route.recorded, h07.route.deferred, h07.route.deferReason, h07.route.profile, h07.route.applied], [false, true, 'no_compatible_profile', null, null]);
  assert.deepEqual([h07.subagent.agentType, h07.subagent.model, h07.subagent.effort, h07.subagent.usd], ['general-purpose', FABLE, 'medium', 6.2496]);
  assert.deepEqual([h07.ranAsLightProfile, h07.notLightReason, h07.counted.passed], [false, 'route deferred: no_compatible_profile', true]);
  assert.deepEqual(h07.judge, { decisions: 0, requests: 0, cached: 0, requestsWithUsage: 0, inputTokens: null, outputTokens: null, latencyMs: null, decisionIdsOnRoute: 0 });
  assert.deepEqual(h07.notes, ['a deferred route records no judge decision ids: its judge cost is in the arm total only']);
  // Cache-write lifetimes absent for one subagent: h13 (n = 7), 216 * 0.01245 = 2.6892, 500 * 216 tokens priced as 5-minute writes.
  const h13 = row(armL, 'h13');
  assert.deepEqual(h13.subagent.tokens, { input: 21600, output: 216000, cacheRead: 2160000, cacheWrite5m: 0, cacheWrite1h: 0, cacheWriteUnsplit: 108000 });
  assert.deepEqual([h13.subagent.usd, h13.subagent.unsplitCacheWriteTokens, h13.ranAsLightProfile], [2.6892, 108000, true]);
  // The full-width substitution: h03 is linked after NFKC only, and that is a warning. Its numbers are unaffected (66 * 0.0129 = 0.8514).
  const h03 = row(armL, 'h03');
  assert.equal(containment(fullWidth(tasks[1].text), tasks[1].text), 'nfkc');
  assert.deepEqual([h03.delegation.delegated, h03.delegation.agentCalls, h03.delegation.linkedBy, h03.delegation.firstPromptVerbatim, h03.subagent.usd, h03.counted.passed, h03.ranAsLightProfile], [true, 2, 'nfkc', false, 0.8514, true, true]);
  assert.deepEqual(h03.notes, ['the delegated text matched the task text only after normalising whitespace and full-width / ASCII variants (NFKC)']);
  assert.deepEqual(t.linkedAfterNormalising, ['h03']);
  // Subagents: sonnet with the split, weight 1710 - 126 - 216 = 1368: 1368 * 0.0129 = 17.6472; sonnet without: 2.6892;
  // fable (the deferred task): 6.2496. Together 26.586 (the sonnet bucket alone: 20.3364).
  // Main: 1 + 3 * (55 - 4) + 2 * 4 = 162 on fable with the split: 162 * 0.0496 = 8.0352. Total 34.6212.
  assert.deepEqual(t.usd, { subagents: 26.586, main: 8.0352, unlinkedSubagents: 0, total: 34.6212, totalIs: 'subagents + unlinkedSubagents + main', missingPrices: [],
    unsplitCacheWriteTokens: { subagents: 108000, main: 0, unlinkedSubagents: null } });
  assert.deepEqual(t.subagentTokensByModel, {
    [FABLE]: { turns: 3, input: 12600, output: 126000, cacheRead: 1260000, cacheWrite5m: 25200, cacheWrite1h: 37800, cacheWriteUnsplit: 0, usd: 6.2496 },
    [SONNET]: { turns: 27, input: 158400, output: 1584000, cacheRead: 15840000, cacheWrite5m: 273600, cacheWrite1h: 410400, cacheWriteUnsplit: 108000, usd: 20.3364 },
  });
  assert.deepEqual(Object.fromEntries(Object.entries(t.subagentsByEffectiveModel).map(([model, b]) => [model, [b.tasks, b.passed, b.toolCalls]])), { [FABLE]: [1, 1, 2], [SONNET]: [9, 8, 18] });
  assert.deepEqual([armL.main.agentCalls, armL.main.refusedCalls, armL.main.launchedCalls, armL.main.usd], [19, 9, 10, 8.0352]);
  assert.deepEqual(t.light, { ranAsLight: IDS.filter((id) => id !== 'h07'), notAsLight: [{ id: 'h07', reason: 'route deferred: no_compatible_profile' }], unknown: [] });
  assert.deepEqual([t.routing.routed, t.routing.deferred, t.routing.applied, t.routing.reissued, t.routing.profiles, t.routing.slots], [9, [{ id: 'h07', reason: 'no_compatible_profile' }], 9, 9, { [LIGHT]: 9 }, { light: 9 }]);
  assert.deepEqual(t.routing.byApplication, { asRoutedProfile: { tasks: 9, passed: 8, models: [SONNET] }, notAsRoutedProfile: { tasks: ['h07'], passed: ['h07'], models: [FABLE] } });
  // Judge: two requests per routed task and the one request of the deferral, which no route event points to.
  assert.deepEqual([t.judge.all.requests, t.judge.onTaskRoutes.requests], [19, 18]);
  assert.deepEqual(armL.warnings, [
    '1 unparsable line(s) skipped in the Main transcript',
    'h03: the delegated text matched the task text only after normalising whitespace and full-width / ASCII variants (NFKC)',
    'Main\'s first Agent call did not carry the task text character for character for h03',
    '108000 cache-write token(s) of the task subagents carry no lifetime: they were priced as 5-minute writes',
  ]);
});

test('an unknown model gets no price: USD is null for the task, its sum and the arm total, never guessed', () => {
  const plan = { h01: plain({ model: 'claude-mystery-1' }), h03: plain() };
  const fixture = writeArmFixture(fresh('arm-unknown'), { arm: 'N', tasks, plan, mainPrompt });
  const arm = analyzeArm({ arm: 'N', project: reference, transcriptsDir: fixture.transcripts, check: fake, ...promptFiles });
  const h01 = row(arm, 'h01');
  assert.deepEqual([h01.subagent.model, h01.subagent.usd, h01.subagent.missingPrices], ['claude-mystery-1', null, ['claude-mystery-1']]);
  assert.deepEqual(h01.subagent.tokens, { input: 3600, output: 36000, cacheRead: 360000, cacheWrite5m: 7200, cacheWrite1h: 10800, cacheWriteUnsplit: 0 });
  assert.deepEqual(h01.notes, ['no list price for claude-mystery-1: the cost of this task is null']);
  assert.equal(row(arm, 'h03').subagent.usd, 3.2736); // 66 * 0.0496
  // Main: weight 1 + 2 * 1 + 2 * 2 = 7: 7 * 0.0496 = 0.3472. It is known; the subagent sum and the total are not.
  assert.deepEqual([arm.totals.usd.subagents, arm.totals.usd.main, arm.totals.usd.total, arm.totals.usd.missingPrices], [null, 0.3472, null, ['claude-mystery-1']]);
  assert.deepEqual([arm.totals.subagentTokensByModel['claude-mystery-1'].usd, arm.totals.subagentTokensByModel[FABLE].usd], [null, 3.2736]);
  assert.equal(arm.warnings.includes('no list price for claude-mystery-1 (the task subagents): that cost and the arm total are null, not guessed'), true);
  // Eight tasks were never delegated: they are not passed although the project holds their solutions.
  assert.deepEqual([arm.totals.delegated, arm.totals.passed, row(arm, 'h18').counted, row(arm, 'h18').check.passed], [2, 2, { done: false, passed: false }, true]);
  assert.deepEqual(row(arm, 'h18').notes, ['Main did not delegate this task (counts as not passed)']);

  // Rows without a model id are "unknown": listed, not priced.
  const nameless = writeArmFixture(fresh('arm-nameless'), { arm: 'N', tasks, plan: { h01: plain({ model: null }) }, mainPrompt, mainModel: null });
  const bare = analyzeArm({ arm: 'N', project: reference, transcriptsDir: nameless.transcripts, check: fake, ...promptFiles });
  assert.deepEqual([row(bare, 'h01').subagent.model, row(bare, 'h01').subagent.usd, row(bare, 'h01').subagent.missingPrices, bare.main.usd, bare.main.models, bare.totals.usd.total], [null, null, ['unknown'], null, [], null]);
  assert.equal(bare.main.tokensByModel.unknown.usd, null);
  assert.equal(bare.warnings.some((w) => /carry no model id/.test(w)), true);
  // The pricing helper itself.
  assert.deepEqual(priced({}, prices), { usd: null, missingPrices: [], unsplitCacheWriteTokens: null });
  const bucket = { turns: 1, input: 1000000, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheWriteUnsplit: 1000000 };
  assert.deepEqual(priced({ [SONNET]: bucket }, prices), { usd: 4.5, missingPrices: [], unsplitCacheWriteTokens: 1000000 }); // 2 + 2.5
  assert.deepEqual(priced({ [SONNET]: bucket, 'claude-x': bucket }, prices), { usd: null, missingPrices: ['claude-x'], unsplitCacheWriteTokens: 2000000 });
});

test('damaged or unusual records become null plus a note; a second run of a task is listed apart and still costs', () => {
  const plan = {
    h01: plain({ noUsage: true }), h03: plain({ noTranscript: true }), h05: plain({ relaunch: true }), h07: plain({ twoModels: true }),
    h09: plain({ noMeta: true }), h11: plain({ notFinished: true }), h13: plain({ promptAs: (text) => text.replace(/ /g, '  ') }), h15: plain({ requestAs: 'Explore' }),
  };
  const fixture = writeArmFixture(fresh('arm-damaged'), { arm: 'N', tasks, plan, mainPrompt: 'something else' });
  const arm = analyzeArm({ arm: 'N', project: reference, transcriptsDir: fixture.transcripts, check: fake, ...promptFiles });
  // No usage on any API turn: tokens and cost unmeasured.
  const h01 = row(arm, 'h01');
  assert.deepEqual([h01.subagent.tokens.input, h01.subagent.tokensByModel, h01.subagent.apiTurns, h01.subagent.turnsWithoutUsage, h01.subagent.usd], [null, {}, 3, 3, null]);
  assert.equal(h01.notes.includes('no API turn of the subagent carries usage: its tokens and cost are unmeasured'), true);
  // No transcript file.
  assert.deepEqual([row(arm, 'h03').subagent, row(arm, 'h03').notes], [null, ['the launched subagent has no transcript file under subagents/']]);
  // Two launches: the first is the task's, the second is unlinked, with its own tokens and cost (n = 3: 96 * 0.0496 = 4.7616).
  const h05 = row(arm, 'h05');
  assert.deepEqual([h05.delegation.agentCalls, h05.delegation.launchedCalls, h05.subagent.usd], [2, 2, 4.7616]);
  assert.equal(h05.notes[0], '2 subagents were launched for this task (the first is analysed; the others are listed under unlinkedSubagents)');
  assert.deepEqual([arm.totals.unlinkedSubagents.files, arm.totals.unlinkedSubagents.usd, arm.totals.unlinkedSubagents.tokensByModel[FABLE].turns, arm.totals.usd.unlinkedSubagents], [1, 4.7616, 3, 4.7616]);
  // Two models in one subagent: no single model, tokens per model only, cost only if every model has a price.
  const h07 = row(arm, 'h07');
  assert.deepEqual([h07.subagent.model, h07.subagent.tokens.input, Object.keys(h07.subagent.tokensByModel), h07.subagent.usd, h07.subagent.missingPrices], [null, null, [FABLE, 'claude-other-9'], null, ['claude-other-9']]);
  assert.equal(h07.notes.includes('the subagent ran on several models: tokens are listed per model only'), true);
  // No meta file: the agent type is unknown, the cost is not (n = 5: 156 * 0.0496 = 7.7376).
  assert.deepEqual([row(arm, 'h09').subagent.agentType, row(arm, 'h09').subagent.files, row(arm, 'h09').subagent.usd], [null, 2, 7.7376]);
  assert.equal(row(arm, 'h11').notes.includes('the host recorded this subagent as not finished: its totals may be partial'), true);
  // Doubled spaces: linked after whitespace normalisation, with a warning.
  assert.deepEqual([row(arm, 'h13').delegation.linkedBy, row(arm, 'h13').delegation.firstPromptVerbatim], ['whitespace', false]);
  assert.equal(arm.warnings.includes('h13: the delegated text matched the task text only after normalising whitespace'), true);
  // Arm N with another agent type is not a clean no-routing arm. A launched subagent without a transcript (h03) or
  // without a meta file (h09) has no agent type on record.
  assert.deepEqual([arm.totals.noRoutingCheck.clean, arm.totals.noRoutingCheck.firstCallAsOtherType, arm.totals.noRoutingCheck.ranAsOtherType, arm.totals.noRoutingCheck.agentTypeUnknown, arm.totals.noRoutingCheck.agentCallsAsOtherType], [false, ['h15'], ['h15'], ['h03', 'h09'], 1]);
  // The arm total needs every part: here two launched subagents have no measured tokens.
  assert.deepEqual([arm.totals.usd.subagents, arm.totals.usd.total], [null, null]);
  assert.equal(arm.warnings.includes('2 launched task subagent(s) have no measured tokens: the subagent cost and the arm total are null'), true);
  assert.equal(arm.main.prompt.containsMainPrompt, false);
  assert.equal(arm.warnings.includes('1 subagent transcript(s) belong to no analysed task launch: their tokens and cost are listed under unlinkedSubagents and are part of the arm total'), true);

  // Hooked arms: a route that was not applied, a non-light route in L, an unknown agent type, no state dir.
  const planL = { h01: light({ ranAs: 'general-purpose' }), h03: standard(), h05: light({ noMeta: true }), h07: light({ mode: 'shadow' }), h09: light({ neverReissued: true }), h11: light() };
  const hooked = writeArmFixture(fresh('arm-l-odd'), { arm: 'L', tasks, plan: planL, mainPrompt, judgeUsage: false });
  const odd = analyzeArm({ arm: 'L', project: reference, transcriptsDir: hooked.transcripts, stateDir: hooked.stateDir, check: fake, ...promptFiles });
  assert.deepEqual(odd.tasks.map((task) => [task.id, task.ranAsLightProfile, task.notLightReason]), [
    ['h01', false, 'the subagent did not run as the routed profile'], ['h03', false, 'routed to the standard slot'], ['h05', null, 'the agent type the subagent ran as is unknown'],
    ['h07', false, 'route recorded in mode shadow'], ['h09', false, 'no subagent was launched'], ['h11', true, null],
    ['h13', false, 'not delegated'], ['h15', false, 'not delegated'], ['h16', false, 'not delegated'], ['h18', false, 'not delegated'],
  ]);
  assert.deepEqual([odd.totals.light.ranAsLight, odd.totals.light.unknown, odd.totals.routing.notApplied], [['h11'], ['h05'], ['h01']]);
  assert.deepEqual([odd.totals.judge.all.requests, odd.totals.judge.all.inputTokens], [12, null]);
  const stateless = analyzeArm({ arm: 'L', project: reference, transcriptsDir: hooked.transcripts, check: fake, ...promptFiles });
  assert.deepEqual([row(stateless, 'h11').route, row(stateless, 'h11').ranAsLightProfile, stateless.totals.judge], [null, null, null]);
  assert.equal(stateless.warnings.includes('no --state-dir for a hooked arm: routes and judge cost are unmeasured'), true);
  // Hook traces in what is called arm N.
  const contaminated = analyzeArm({ arm: 'N', project: reference, transcriptsDir: fixtureR.transcripts, check: fake, ...promptFiles });
  assert.deepEqual([contaminated.totals.noRoutingCheck.clean, contaminated.totals.noRoutingCheck.refusedCalls, contaminated.totals.noRoutingCheck.ranAsOtherType.length], [false, 10, 10]);
  const hookedN = analyzeArm({ arm: 'N', project: reference, transcriptsDir: fixtureR.transcripts, stateDir: fixtureR.stateDir, check: fake, ...promptFiles });
  assert.equal(hookedN.warnings.includes('arm N has routing events in its state dir: it did not run without hooks'), true);
  // Nothing to read at all.
  const empty = analyzeArm({ arm: 'N', project: reference, transcriptsDir: fresh('empty'), check: fake, ...promptFiles });
  assert.deepEqual([empty.main, empty.totals.delegated, empty.totals.passed, empty.totals.usd.total, empty.totals.noRoutingCheck.clean, empty.tasks[0].delegation.delegated], [null, 0, 10, null, null, null]);
  assert.throws(() => analyzeArm({ arm: 'X', project: reference, transcriptsDir: fixtureN.transcripts, check: fake }), /N, R or L/);
});

test('usage is counted once per message id, request-log rows and host-written messages are not counted', () => {
  const rows = [
    { type: 'assistant', message: { id: 'a', model: SONNET, content: [], usage: usageOf(1, true) } },
    { type: 'assistant', message: { id: 'a', model: SONNET, content: [], usage: usageOf(1, true) } },
    { type: 'api-request', message: { id: 'a', model: SONNET, role: 'assistant', usage: usageOf(1, true) } },
    { message: { id: 'b', role: 'assistant', model: SONNET, usage: usageOf(2, false) } },
    { type: 'assistant', message: { id: 'c', model: SONNET, content: [] } },
    { type: 'assistant', message: { id: 'd', model: '<synthetic>', usage: { input_tokens: 5 } } },
    { type: 'assistant', message: { id: 'e', model: OPUS, usage: { input_tokens: 'many', output_tokens: -1, cache_read_input_tokens: 7 } } },
  ];
  const usage = conversationUsage(rows);
  assert.deepEqual(usage, { models: {
    [OPUS]: { turns: 1, input: 0, output: 0, cacheRead: 7, cacheWrite5m: 0, cacheWrite1h: 0, cacheWriteUnsplit: 0 },
    [SONNET]: { turns: 2, input: 300, output: 3000, cacheRead: 30000, cacheWrite5m: 200, cacheWrite1h: 300, cacheWriteUnsplit: 1000 },
  }, apiTurns: 4, turnsWithoutUsage: 1, anonymous: 0 });
  assert.deepEqual(mergeModels({ [SONNET]: { ...usage.models[SONNET] } }, usage.models)[SONNET].input, 600);
  assert.deepEqual(judgeCost([{ cached: true }, { latencyMs: 10, usage: { input_tokens: 3, output_tokens: 1 } }, { latencyMs: 5 }]),
    { decisions: 3, requests: 2, cached: 1, requestsWithUsage: 1, inputTokens: 3, outputTokens: 1, latencyMs: 15 });
  for (const [whole, text, how] of [['a b', 'a b', 'exact'], ['x a\n b y', 'a b', 'whitespace'], ['ＨＢ－１０４２：ok', 'HB-1042:ok', 'nfkc'], ['HB-1042', 'ＨＢ－１０４２', 'nfkc'], ['a b', 'a c', null], [null, 'a', null]]) {
    assert.equal(containment(whole, text), how);
  }
});

test('an arm file names no path, no id and no task text', () => {
  for (const arm of [armN, armR, armL]) {
    const text = JSON.stringify(arm);
    for (const pattern of [/\/synthetic\//, /toolu_/, /msg_main/, /agent-/, /\/Users\/|\/home\/|\/tmp\/|\/var\//]) assert.doesNotMatch(text, pattern);
    assert.equal(text.includes(work), false);
    for (const task of tasks) assert.equal(text.includes(task.text.slice(0, 60)), false);
  }
});

// ---------------------------------------------------------------- what the reviewers found
const editJsonl = (file, change) => writeFileSync(file, readFileSync(file, 'utf8').trim().split('\n').map((line) => { let parsed; try { parsed = JSON.parse(line); } catch { return line; } return JSON.stringify(change(parsed) ?? parsed); }).join('\n') + '\n');
const subagentFile = (fixture, prefix, suffix) => { const dir = join(fixture.transcripts, 'subagents'); return join(dir, readdirSync(dir).find((name) => name.startsWith(`agent-${prefix}`) && name.endsWith(suffix))); };
const warningLines = (text) => text.split('\n').filter((line) => line.startsWith('WARNING'));

test('rule 13: a hook trace in arm N is found on any Agent call, any subagent run and in the state dir; an unreadable agent type is "not checked", not "clean"', () => {
  const others = { R: armR, L: armL };
  // (1) A refused Agent call that carries no task text.
  const stray = writeArmFixture(fresh('n-stray'), { arm: 'N', tasks, plan: everyTask(plain()), mainPrompt, sessionPrefix: PREFIX });
  appendFileSync(join(stray.transcripts, 'main.jsonl'), [
    { type: 'assistant', isSidechain: false, timestamp: '2026-11-20T03:00:00.000Z', message: { id: 'msg_main_extra', model: MAIN_MODEL, role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_extra', name: 'Agent', input: { description: 'x', subagent_type: 'jev4_x', prompt: 'something else' } }], usage: usageOf(1, true) } },
    { type: 'user', timestamp: '2026-11-20T03:00:01.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_extra', is_error: true, content: 'refused (synthetic)' }] }, permissionDecision: { decision: 'reject' } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  const one = analyzeArm({ arm: 'N', project: reference, transcriptsDir: stray.transcripts, check: fake, ...promptFiles });
  assert.deepEqual([one.totals.noRoutingCheck.clean, one.totals.noRoutingCheck.refusedCalls, one.totals.noRoutingCheck.agentCallsAsOtherType, one.main.refusedCalls, one.main.strayAgentCalls], [false, 1, 1, 1, 1]);
  assert.equal(one.tasks.every((task) => task.delegation.refusedCalls === 0), true, 'no task owns the refused call');
  assert.equal(one.warnings.some((w) => w.startsWith('arm N: 1 Agent call(s) were refused.')), true);
  assert.match(warningLines(render(compareArms({ N: one, ...others })))[0], /^WARNING: arm N did not run as a no-routing arm \(refused calls: 1;.*Agent calls of any kind asking for another agent type: 1;/);

  // (2) The second subagent run of a task ran as a jev4_* profile (the first one did not).
  const again = writeArmFixture(fresh('n-relaunch'), { arm: 'N', tasks, plan: { ...everyTask(plain()), h01: plain({ relaunch: true }) }, mainPrompt, sessionPrefix: PREFIX });
  const meta = subagentFile(again, 'b01', '.meta.json');
  writeFileSync(meta, JSON.stringify({ ...JSON.parse(readFileSync(meta, 'utf8')), agentType: LIGHT }));
  const two = analyzeArm({ arm: 'N', project: reference, transcriptsDir: again.transcripts, check: fake, ...promptFiles });
  assert.deepEqual([two.totals.noRoutingCheck.clean, two.totals.noRoutingCheck.ranAsOtherType, two.totals.noRoutingCheck.otherSubagentRunsAsOtherType, two.totals.unlinkedSubagents.files], [false, [], 1, 1]);
  assert.equal(two.warnings.some((w) => w.startsWith('arm N: 1 subagent run(s) that are not a task\'s analysed run ran as another agent type')), true);
  assert.match(warningLines(render(compareArms({ N: two, ...others })))[0], /other subagent runs as another agent type: 1;/);

  // (3) No meta file at all: nothing was found, but nothing could be looked at either. null, not true.
  const blind = writeArmFixture(fresh('n-no-meta'), { arm: 'N', tasks, plan: everyTask(plain({ noMeta: true })), mainPrompt, sessionPrefix: PREFIX });
  const three = analyzeArm({ arm: 'N', project: reference, transcriptsDir: blind.transcripts, check: fake, ...promptFiles });
  assert.deepEqual([three.totals.noRoutingCheck.clean, three.totals.noRoutingCheck.agentTypeUnknown, three.totals.noRoutingCheck.refusedCalls], [null, IDS, 0]);
  assert.equal(three.warnings.includes('arm N: the agent type of 10 launched subagent run(s) is not on record (no meta file or no transcript): whether they ran without a hook cannot be checked'), true);
  assert.deepEqual(warningLines(render(compareArms({ N: three, ...others }))), ['WARNING: whether arm N ran without hooks could not be checked (the agent type of 10 launched subagent run(s) is not on record). Its numbers are not established as a no-routing baseline.']);
  // One missing meta file is enough for "not checked"; a missing transcript counts the same; a found trace wins.
  const partly = writeArmFixture(fresh('n-one-meta'), { arm: 'N', tasks, plan: { ...everyTask(plain()), h09: plain({ noMeta: true }), h11: plain({ noTranscript: true }) }, mainPrompt, sessionPrefix: PREFIX });
  const partlyArm = analyzeArm({ arm: 'N', project: reference, transcriptsDir: partly.transcripts, check: fake, ...promptFiles });
  assert.deepEqual([partlyArm.totals.noRoutingCheck.clean, partlyArm.totals.noRoutingCheck.agentTypeUnknown], [null, ['h09', 'h11']]);

  // (4) Route events in the state dir given for arm N, with transcripts that show nothing.
  const four = analyzeArm({ arm: 'N', project: reference, transcriptsDir: fixtureN.transcripts, stateDir: fixtureR.stateDir, check: fake, ...promptFiles });
  assert.deepEqual([four.totals.noRoutingCheck.clean, four.totals.noRoutingCheck.refusedCalls, four.totals.noRoutingCheck.routingEventsInStateDir], [false, 0, 20]);
  assert.equal(four.warnings.includes('arm N has routing events in its state dir: it did not run without hooks'), true);
  assert.match(warningLines(render(compareArms({ N: four, ...others })))[0], /^WARNING: arm N did not run as a no-routing arm \(refused calls: 0;.*routing events in its state dir: 20\)/);
  // The clean arm N prints no warning.
  assert.deepEqual(warningLines(render(compareArms({ N: armN, ...others }))), []);
});

test('rule 15: a light run needs the light backend\'s model in the subagent rows, not only the profile\'s agent type', () => {
  // h01: the light profile's agent type, but the rows record the default model. h03: the route names the alias
  // "sonnet" (as the product does) and the rows record the id declared for it. h05: no model id in the rows.
  // h07: an id that is declared for no backend of the route.
  const plan = { h01: light({ model: FABLE, routeModel: SONNET }), h03: light({ routeModel: 'sonnet' }), h05: light({ model: null, routeModel: 'sonnet' }), h07: light({ model: OPUS, routeModel: 'sonnet' }), h09: light() };
  const fixture = writeArmFixture(fresh('l-model'), { arm: 'L', tasks, plan, mainPrompt, sessionPrefix: PREFIX });
  const arm = analyzeArm({ arm: 'L', project: reference, transcriptsDir: fixture.transcripts, stateDir: fixture.stateDir, check: fake, ...promptFiles });
  const of = (id) => { const task = row(arm, id); return [task.route.applied, task.route.modelAsRouted, task.route.modelEqualsBackend, task.ranAsLightProfile, task.notLightReason]; };
  assert.deepEqual(of('h01'), [true, false, false, false, `the subagent's rows record ${FABLE}, not the model of the light backend (${SONNET})`]);
  assert.deepEqual(of('h03'), [true, true, false, true, null]);
  assert.deepEqual(of('h05'), [true, null, null, null, 'the model the subagent ran on is not on record']);
  assert.deepEqual(of('h07'), [true, false, false, false, `the subagent's rows record ${OPUS}, not the model of the light backend (sonnet)`]);
  assert.deepEqual(of('h09'), [true, true, true, true, null]);
  assert.deepEqual([row(arm, 'h01').subagent.model, row(arm, 'h01').subagent.agentType, row(arm, 'h01').subagent.usd], [FABLE, LIGHT, 1.7856]); // the default model's price: 36 * 0.0496
  assert.equal(row(arm, 'h01').notes.includes(`the subagent ran under the routed profile's agent type, but its rows record ${FABLE}, which is not the model of the route's backend (${SONNET})`), true);
  assert.deepEqual([arm.totals.light.ranAsLight, arm.totals.light.notAsLight.map((entry) => entry.id).slice(0, 2), arm.totals.light.unknown, arm.totals.routing.modelNotAsRouted, arm.totals.routing.applied], [['h03', 'h09'], ['h01', 'h07'], ['h05'], ['h01', 'h07'], 5]);
  assert.equal(arm.warnings.includes('the subagent of h01, h07 ran under the routed profile\'s agent type but its rows record another model than the route\'s backend: it is not counted as a light run (rule 15)'), true);
  // compare: the default-model cost of h01 is not in the light-only comparison, and the reader is told.
  const compared = compareArms({ N: armN, R: armR, L: arm });
  assert.deepEqual([compared.light.tasks, compared.light.enough, compared.light.arms.L.usd], [['h03', 'h09'], false, 2.8638]); // (66 + 156) * 0.0129
  assert.equal(warningLines(render(compared)).includes('WARNING: arm L: the subagent of h01, h07 ran under the routed profile\'s agent type but on another model than the route\'s backend (not counted as a light run).'), true);
  // The ids a backend stands for: the pre-registered declarations, or the arm's registry file.
  assert.deepEqual(arm.routeModelIds, declaredModelIds());
  assert.deepEqual(declaredModelIds().byBackend, { opus: [OPUS], sonnet: [SONNET] });
  const registry = { models: [{ runtime: 'claude', backend: 'sonnet', resolvesTo: ['claude-other-9'] }, { runtime: 'claude', backend: 'opus' }, { runtime: 'codex', backend: 'x', resolvesTo: ['y'] }] };
  assert.deepEqual(declaredModelIds(registry).byBackend, { opus: [], sonnet: ['claude-other-9'] });
  const other = analyzeArm({ arm: 'L', project: reference, transcriptsDir: fixture.transcripts, stateDir: fixture.stateDir, check: fake, declared: declaredModelIds(registry), ...promptFiles });
  assert.deepEqual([row(other, 'h03').ranAsLightProfile, row(other, 'h09').ranAsLightProfile], [false, true], 'h09\'s route names the recorded id itself');
  assert.throws(() => declaredModelIds({}), /not a registry file/);
  // The clean arm L of the other tests is unchanged by the check.
  assert.deepEqual([armL.totals.routing.modelNotAsRouted, row(armL, 'h01').route.modelAsRouted, row(armL, 'h07').route.modelAsRouted], [[], true, null]);
});

test('one Agent call with two task texts: its subagent is counted once and its cost is attributed to no single task', () => {
  // h01's call carries the text of h03 as well; h03 is not delegated separately: nine subagent transcripts.
  const plan = { ...everyTask(plain()), h01: plain({ promptAs: (text) => `${text}\n\n${tasks[1].text}` }), h03: { kind: 'skipped' } };
  const fixture = writeArmFixture(fresh('n-two-texts'), { arm: 'N', tasks, plan, mainPrompt, sessionPrefix: PREFIX });
  assert.equal(readdirSync(join(fixture.transcripts, 'subagents')).filter((name) => name.endsWith('.jsonl')).length, 9);
  const arm = analyzeArm({ arm: 'N', project: reference, transcriptsDir: fixture.transcripts, check: fake, ...promptFiles });
  const [h01, h03] = [row(arm, 'h01'), row(arm, 'h03')];
  assert.deepEqual([h01.delegation.delegated, h03.delegation.delegated, h01.subagent.sharedWithTasks, h03.subagent.sharedWithTasks], [true, true, ['h03'], ['h01']]);
  assert.deepEqual([h01.subagent.usd, h03.subagent.usd, h01.subagent.tokens.input, h03.subagent.tokens.input], [null, null, 3600, 3600]);
  assert.match(h03.notes.at(-1), /^the Agent call of this task also carried the text of h01: one subagent did them together/);
  // Subagents: nine transcripts, weight 1710 - 66 = 1644 on fable with the split: 1644 * 0.0496 = 81.5424 (27 API turns).
  // Main: 1 + 2 * (55 - 2) = 107: 107 * 0.0496 = 5.3072. Total 86.8496.
  assert.deepEqual([arm.totals.usd.subagents, arm.totals.usd.main, arm.totals.usd.total, arm.totals.usd.unlinkedSubagents], [81.5424, 5.3072, 86.8496, 0]);
  assert.deepEqual([arm.totals.subagentTokensByModel[FABLE].turns, arm.totals.subagentTokensByModel[FABLE].input, arm.totals.subagentApiTurns, arm.totals.subagentToolCalls], [27, 164400, 27, 18]);
  assert.deepEqual([arm.totals.subagentsByEffectiveModel[FABLE].tasks, arm.totals.subagentsByEffectiveModel[FABLE].toolCalls, arm.totals.sharedSubagentRuns, arm.totals.unlinkedSubagents.files], [10, 18, [['h01', 'h03']], 0]);
  assert.equal(arm.warnings.includes('one Agent call carried the text of 2 tasks (h01, h03): Main was told to delegate one task per call. Their subagent is counted once in the arm total and its cost is attributed to no single task'), true);
  // compare: the total is the real one; a subset that contains the shared tasks has no cost.
  const compared = compareArms({ N: arm, R: armR, L: armL });
  assert.deepEqual([compared.pairs[0].total.a, compared.pairs[0].bothPassed.a, compared.pairs[0].bothPassed.unknown.N, compared.pairs[0].bothPassed.verdict], [86.8496, null, ['h01', 'h03'], 'not computable']);
  assert.equal(warningLines(render(compared)).some((line) => line.startsWith('WARNING: arm N: one Agent call carried the tasks h01, h03 together.')), true);
});

test('API turns without usage: the cost is null with a warning, in the task, the arm total and the comparison; the measured part is kept as a lower bound', () => {
  // The third API message of h18's subagent (weight 103) loses its usage.
  const fixture = writeArmFixture(fresh('r-partial'), { arm: 'R', tasks, plan: everyTask(standard()), mainPrompt, sessionPrefix: PREFIX, cacheSplit: false });
  editJsonl(subagentFile(fixture, 'a10', '.jsonl'), (entry) => { if (entry.message?.id?.endsWith('_3')) delete entry.message.usage; });
  const arm = analyzeArm({ arm: 'R', project: reference, transcriptsDir: fixture.transcripts, stateDir: fixture.stateDir, check: fake, ...promptFiles });
  const h18 = row(arm, 'h18');
  // What was measured: weight 306 - 103 = 203 on opus without the split: 203 * 0.0249 = 5.0547.
  assert.deepEqual([h18.subagent.usd, h18.subagent.usdLowerBound, h18.subagent.turnsWithoutUsage, h18.subagent.apiTurns, h18.subagent.tokens.input], [null, 5.0547, 1, 3, 20300]);
  assert.equal(h18.notes.includes('1 API turn(s) of the subagent carry no usage: its tokens are a lower bound and its cost is null (usdLowerBound is the cost of the measured turns)'), true);
  assert.deepEqual([arm.totals.usd.subagents, arm.totals.usd.main, arm.totals.usd.total, arm.totals.turnsWithoutUsage], [null, 7.9348, null, { subagents: 1, main: 0, unlinkedSubagents: 0 }]);
  assert.equal(arm.warnings.includes('1 API turn(s) of the subagent(s) of h18 carry no usage: the measured tokens are a lower bound, so the subagent cost and the arm total are null, not a number'), true);
  assert.equal(row(arm, 'h01').subagent.usd, 0.8964); // an intact task keeps its cost: 36 * 0.0249
  const compared = compareArms({ N: armN, R: arm, L: armL });
  assert.deepEqual([compared.pairs[0].total.ratio, compared.pairs[0].total.verdict, compared.pairs[0].subagents.verdict, compared.pairs[0].main.verdict], [null, 'not computable', 'not computable', 'difference']);
  const text = render(compared);
  assert.equal(text.includes('  N vs R: $90.3216 vs -, ratio not computable -> not computable'), true);
  assert.equal(text.includes('  R: the total is unknown (API turns without usage: the measured part is a lower bound, not the cost; see the arm file). Nothing is guessed.'), true);
  assert.deepEqual(warningLines(text), ['WARNING: arm R has API turns without usage (task subagents 1, Main 0, other subagent runs 0). What was measured is a lower bound: that cost and the arm total are unknown, and no ratio or verdict is given for them.']);

  // The same for Main (its first API message, weight 1) and for a subagent run that belongs to no task.
  const mainOnly = writeArmFixture(fresh('n-partial-main'), { arm: 'N', tasks, plan: { ...everyTask(plain()), h05: plain({ relaunch: true }) }, mainPrompt, sessionPrefix: PREFIX });
  editJsonl(join(mainOnly.transcripts, 'main.jsonl'), (entry) => { if (entry.message?.id === 'msg_main_1') delete entry.message.usage; });
  const lessMain = analyzeArm({ arm: 'N', project: reference, transcriptsDir: mainOnly.transcripts, check: fake, ...promptFiles });
  // Main: 111 + 2 * 3 for the second launch of h05 = 117, minus the unmeasured first message: 116 * 0.0496 = 5.7536.
  assert.deepEqual([lessMain.main.usd, lessMain.main.usdLowerBound, lessMain.main.turnsWithoutUsage, lessMain.totals.usd.main, lessMain.totals.usd.subagents, lessMain.totals.usd.unlinkedSubagents, lessMain.totals.usd.total], [null, 5.7536, 1, null, 84.816, 4.7616, null]);
  assert.equal(lessMain.warnings.includes('1 Main API turn(s) carry no usage: the Main tokens are a lower bound, so the Main cost and the arm total are null, not a number'), true);
  editJsonl(subagentFile(mainOnly, 'b03', '.jsonl'), (entry) => { if (entry.message?.id?.endsWith('_1')) delete entry.message.usage; });
  const lessOther = analyzeArm({ arm: 'N', project: reference, transcriptsDir: mainOnly.transcripts, check: fake, ...promptFiles });
  assert.deepEqual([lessOther.totals.usd.unlinkedSubagents, lessOther.totals.unlinkedSubagents.usd, lessOther.totals.turnsWithoutUsage, lessOther.totals.usd.total], [null, null, { subagents: 0, main: 1, unlinkedSubagents: 1 }, null]);
  assert.equal(lessOther.warnings.some((w) => w.startsWith('1 API turn(s) of the unlinked subagents carry no usage')), true);
});

test('a project folder that is missing, empty or not a copy of the template is refused instead of read as "passed 0/10"', () => {
  const missing = join(work, 'no-such-project');
  const emptyDir = fresh('empty-project');
  const file = join(fresh('file-project'), 'file.txt');
  writeFileSync(file, 'x');
  assert.equal(projectProblem(reference), null);
  assert.equal(projectProblem(missing), 'the project folder does not exist');
  assert.equal(projectProblem(file), 'the project path is not a folder');
  assert.match(projectProblem(emptyDir), /^the project folder holds none of the \d+ files of \.\.\/taskset-2\/template/);
  for (const project of [missing, emptyDir, file]) {
    assert.throws(() => analyzeArm({ arm: 'N', project, transcriptsDir: fixtureN.transcripts, ...promptFiles }), /the project (folder|path)/);
    assert.throws(() => analyzeArm({ arm: 'N', project, transcriptsDir: fixtureN.transcripts, check: fake, ...promptFiles }), /the project (folder|path)/);
  }
  // The command line: exit 1, the reason on stderr, no arm file.
  const out = join(fresh('cli-project'), 'n.json');
  for (const [project, reason] of [[missing, /--project .*: the project folder does not exist\. No arm file was written\./], [emptyDir, /holds none of the \d+ files/]]) {
    const run = spawnSync(process.execPath, [join(here, 'analyze.mjs'), '--arm', 'N', '--project', project, '--transcripts', fixtureN.transcripts, '--out', out], { encoding: 'utf8' });
    assert.deepEqual([run.status, run.stdout, existsSync(out)], [1, '', false]);
    assert.match(run.stderr, reason);
  }
  // A copy with some template files gone is analysed, with a warning that names how many.
  const thinned = projectWith({});
  rmSync(join(thinned, 'package.json'));
  const arm = analyzeArm({ arm: 'N', project: thinned, transcriptsDir: fixtureN.transcripts, ...promptFiles });
  assert.equal(arm.warnings.some((w) => /^1 file\(s\) of the template are missing from the project folder/.test(w)), true);
  assert.equal(armN.warnings.some((w) => /missing from the project folder/.test(w)), false);
  // --registry that is not a registry: refused as well.
  const bad = join(fresh('cli-registry'), 'registry.json');
  writeFileSync(bad, '{}');
  const run = spawnSync(process.execPath, [join(here, 'analyze.mjs'), '--arm', 'N', '--project', reference, '--transcripts', fixtureN.transcripts, '--registry', bad, '--out', out], { encoding: 'utf8' });
  assert.deepEqual([run.status, /not a registry file/.test(run.stderr), existsSync(out)], [1, true, false]);
});

// ---------------------------------------------------------------- compare.mjs
test('rule 12: a total cost ratio below 1.2 is not distinguishable, 1.2 or more is a difference; unknown costs give no verdict', () => {
  assert.deepEqual(costReading(10, 11.9999), { a: 10, b: 11.9999, ratio: 1.19999, higher: 'b', verdict: 'not distinguishable' });
  assert.deepEqual(costReading(12, 10), { a: 12, b: 10, ratio: 1.2, higher: 'a', verdict: 'difference' });
  // The boundary is decided in whole units of 0.0001 USD, not in floating point.
  for (const [a, b] of [[0.1, 0.12], [0.3, 0.36], [0.7, 0.84], [1.1, 1.32], [8.4, 7]]) assert.equal(costReading(a, b).verdict, 'difference');
  for (const [a, b] of [[0.1, 0.1199], [0.3, 0.3599], [8.3999, 7], [5, 5]]) assert.equal(costReading(a, b).verdict, 'not distinguishable');
  assert.deepEqual(costReading(5, 5), { a: 5, b: 5, ratio: 1, higher: 'equal', verdict: 'not distinguishable' });
  for (const [a, b] of [[null, 5], [5, null], [0, 5], [5, undefined], [Number.NaN, 5]]) assert.deepEqual([costReading(a, b).ratio, costReading(a, b).verdict], [null, 'not computable']);
  assert.deepEqual(subsetCost(armN, ['h01', 'h18']), { tasks: 2, usd: 16.9632, unknown: [] }); // 1.7856 + 15.1776
  assert.deepEqual(subsetCost(armN, ['h01', 'nope']), { tasks: 2, usd: null, unknown: ['nope'] });
});

test('compare gives the pre-registered reading: pass counts, costs, rules 12, 14 and 15, with hand-computed numbers', () => {
  const result = compareArms({ N: armN, R: armR, L: armL });
  assert.deepEqual([result.sameCheckerAndTasks, result.samePrices, result.ceiling], [true, true, false]);
  assert.deepEqual(['N', 'R', 'L'].map((key) => [result.summaries[key].passed, result.summaries[key].usd.total, result.summaries[key].usd.subagents, result.summaries[key].usd.main]),
    [[10, 90.3216, 84.816, 5.5056], [10, 50.5138, 42.579, 7.9348], [9, 34.6212, 26.586, 8.0352]]);
  const pair = (a, b) => result.pairs.find((p) => p.arms[0] === a && p.arms[1] === b);
  // Rule 12. N vs R: 90.3216 / 50.5138 = 1.788; N vs L: 90.3216 / 34.6212 = 2.609; R vs L: 50.5138 / 34.6212 = 1.459.
  assert.deepEqual(result.pairs.map((p) => [p.arms.join(''), p.total.ratio.toFixed(3), p.total.higher, p.total.verdict]), [['NR', '1.788', 'N', 'difference'], ['NL', '2.609', 'N', 'difference'], ['RL', '1.459', 'R', 'difference']]);
  // Main alone: 7.9348 / 5.5056 = 1.441 (R higher: the extra round trip).
  assert.deepEqual([pair('N', 'R').main.ratio.toFixed(3), pair('N', 'R').main.higher, pair('N', 'R').subagents.ratio.toFixed(3)], ['1.441', 'R', '1.992']);
  // Rule 14. N and R: same pass count. N and L: 10 vs 9, a difference of 1: quality not distinguishable, and the
  // ratio over the nine tasks both passed (all but h16, weight 1710 - 276 = 1434):
  //   N 1434 * 0.0496 = 71.1264; L 26.586 - 3.5604 = 23.0256; ratio 3.089.
  assert.deepEqual([pair('N', 'R').passDifference, pair('N', 'R').quality, pair('N', 'R').bothPassed.required, pair('N', 'R').bothPassed.tasks.length], [0, 'same pass count', false, 10]);
  const nl = pair('N', 'L');
  assert.deepEqual([nl.passed, nl.passDifference, nl.quality], [[10, 9], 1, 'not distinguishable']);
  assert.deepEqual([nl.bothPassed.required, nl.bothPassed.tasks, nl.bothPassed.a, nl.bothPassed.b, nl.bothPassed.ratio.toFixed(3), nl.bothPassed.higher], [true, IDS.filter((id) => id !== 'h16'), 71.1264, 23.0256, '3.089', 'N']);
  assert.deepEqual(nl.passedOnlyIn.N.map((entry) => [entry.id, entry.failedIn, entry.failed.length > 0]), [['h16', 'L', true]]);
  assert.deepEqual(nl.passedOnlyIn.L, []);
  // R and L over the nine both passed: R 1434 * 0.0249 = 35.7066; ratio 35.7066 / 23.0256 = 1.551.
  assert.deepEqual([pair('R', 'L').bothPassed.a, pair('R', 'L').bothPassed.ratio.toFixed(3)], [35.7066, '1.551']);
  // Rule 15. Nine tasks ran as light in L (all but the deferred h07, weight 126): enough to speak about light.
  //   N 1584 * 0.0496 = 78.5664; R 1584 * 0.0249 = 39.4416; L 26.586 - 6.2496 = 20.3364.
  assert.deepEqual([result.light.tasks, result.light.notLight, result.light.enough, result.light.statement], [IDS.filter((id) => id !== 'h07'), [{ id: 'h07', reason: 'route deferred: no_compatible_profile' }], true, null]);
  assert.deepEqual(['N', 'R', 'L'].map((key) => [result.light.arms[key].tasks, result.light.arms[key].passed, result.light.arms[key].usd]), [[9, 9, 78.5664], [9, 9, 39.4416], [9, 8, 20.3364]]);
  assert.deepEqual([nl.lightOnly.ratio.toFixed(3), pair('R', 'L').lightOnly.ratio.toFixed(3), pair('N', 'R').lightOnly.ratio.toFixed(3)], ['3.863', '1.939', '1.992']);
  assert.deepEqual([result.routedComparison.excluded, result.routedComparison.arms.L.usd], [['h07'], 20.3364]);

  const text = render(result);
  const manifestFails = JSON.parse(readFileSync(join(taskset, 'fixtures', 'flawed', 'h16', 'manifest.json'), 'utf8')).variants.find((v) => v.variant === FLAWED_H16).fails.length;
  for (const line of [
    'N no routing                      10/10   10/10  10/10',
    'L light forced (patched install)  9/10    10/10  10/10',
    '  N vs R: $90.3216 vs $50.5138, ratio 1.788x (N higher) -> difference   [subagents only 1.992x (N higher); Main only 1.441x (R higher)]',
    '  N vs L: $90.3216 vs $34.6212, ratio 2.609x (N higher) -> difference   [subagents only 3.190x (N higher); Main only 1.459x (L higher)]',
    '  R vs L: $50.5138 vs $34.6212, ratio 1.459x (R higher) -> difference   [subagents only 1.602x (R higher); Main only 1.013x (L higher)]',
    '  N vs R: passed 10 vs 10, difference 0 -> quality: same pass count',
    '    cost over the 9 task(s) both passed (required: the pass counts differ): $71.1264 vs $23.0256, ratio 3.089x (N higher)',
    '  Ran as a light profile in L: 9 of 10 (h01, h03, h05, h09, h11, h13, h15, h16, h18).',
    '  Not as light in L: h07 (route deferred: no_compatible_profile).',
    '  N vs L: whole arm 2.609x (N higher) (subagents only 3.190x (N higher)); light-only $78.5664 vs $20.3364, ratio 3.863x (N higher)',
    '   Linked to the task only after normalising whitespace or full-width / ASCII variants: L h03.',
    'L    task subagents  claude-sonnet-5-5  27         158,400  1,584,000  15,840,000  273,600         410,400         108,000        $20.3364',
    'L    task subagents  claude-fable-5-2   3          12,600   126,000    1,260,000   25,200          37,800          0              $6.2496',
    'R    high    31         20           10       10        0                    none              22 chars',
    // L judge: (400 + n) input per request, two per routed task (n = 1..10 without 4) and one for the deferral:
    //   2 * (9 * 400 + 51) + 404 = 7706; output 2 * (9 * 20 + 51) + 24 = 486; latency 2 * (9 * 300 + 51) + 304 = 5806 ms.
    'L    9       9        9          h07 (no_compatible_profile)  light x9      19              7,706     486        6s',
  ]) assert.equal(text.includes(line), true, `missing line: ${line}`);
  assert.equal(text.includes(`  N vs L: passed 10 vs 9, difference 1 -> quality: not distinguishable. h16 passed only in N (in L: ${manifestFails} failed check(s), named in section 1)`), true);
  assert.match(text, /L h16 not passed: hidden: /);
  assert.match(text, /h07 +en +bugfix +P +fable-5-2\/medium +\$6\.2496 +3t\/2c\/\d+s +P +implement_standard_high -> opus-5-5\/high +\$3\.1374 +3t\/2c\/\d+s +P +deferred:no_compatible_profile -> fable-5-2\/medium +\$6\.2496/);
  assert.match(text, /h16 +ko +bugfix +P .* D +implement_light_xhigh -> sonnet-5-5\/xhigh +\$3\.5604/);
  assert.doesNotMatch(text, /WARNING|^ *Only \d+ of \d+ tasks ran as a light profile/m);
  // No token count of one model is ever added to another's: the only sums across models are in USD.
  assert.equal(text.includes(count(171000 + 12600)), false);
  // Deterministic.
  assert.equal(render(compareArms({ N: clone(armN), R: clone(armR), L: clone(armL) })), text);
});
function count(n) { return n.toLocaleString('en-US'); }

test('compare: fewer than five light tasks, unknown costs, equal arms, a contaminated arm N, wrong files', () => {
  // Only four tasks ran as light in L: the statement rule 15 requires.
  const fewL = clone(armL);
  for (const task of fewL.tasks) if (!['h01', 'h03', 'h05', 'h09'].includes(task.id)) { task.ranAsLightProfile = false; task.notLightReason = 'route deferred: no_compatible_profile'; }
  const few = compareArms({ N: armN, R: armR, L: fewL });
  assert.deepEqual([few.light.tasks, few.light.enough], [['h01', 'h03', 'h05', 'h09'], false]);
  assert.equal(few.light.statement, 'Only 4 of 10 tasks ran as a light profile in arm L (fewer than 5): arm L says nothing about the cost of the light profile.');
  // Light-only over h01 h03 h05 h09 (weight 36 + 66 + 96 + 156 = 354): N 354 * 0.0496 = 17.5584; L 354 * 0.0129 = 4.5666.
  assert.deepEqual([few.light.arms.N.usd, few.light.arms.L.usd, few.pairs[1].lightOnly.ratio.toFixed(3)], [17.5584, 4.5666, '3.845']);
  assert.equal(render(few).includes(`  ${few.light.statement}`), true);
  // The whole-arm numbers are unchanged by that restriction.
  assert.equal(few.pairs[1].total.ratio.toFixed(3), '2.609');
  const none = clone(armL);
  for (const task of none.tasks) task.ranAsLightProfile = null;
  const unknown = compareArms({ N: armN, R: armR, L: none });
  assert.deepEqual([unknown.light.tasks, unknown.light.enough, unknown.pairs[1].lightOnly.verdict], [[], false, 'not computable']);

  // An arm whose total is unknown: no ratio and no verdict, in words.
  const blind = clone(armN);
  blind.totals.usd = { ...blind.totals.usd, subagents: null, total: null, missingPrices: ['claude-mystery-1'] };
  blind.tasks[0].subagent.usd = null;
  const partial = compareArms({ N: blind, R: armR, L: armL });
  assert.deepEqual([partial.pairs[0].total.ratio, partial.pairs[0].total.verdict, partial.pairs[0].bothPassed.unknown, partial.pairs[2].total.verdict], [null, 'not computable', { N: ['h01'], R: [] }, 'difference']);
  const shown = render(partial);
  assert.equal(shown.includes('  N vs R: - vs $50.5138, ratio not computable -> not computable'), true);
  assert.equal(shown.includes('  N: the total is unknown (no list price for claude-mystery-1). Nothing is guessed.'), true);
  assert.equal(shown.includes('[no known cost in N: h01]'), true);

  // Three identical arms: equal, not distinguishable, ceiling.
  const all = compareArms({ N: armN, R: { ...clone(armN), arm: 'R' }, L: { ...clone(armN), arm: 'L' } });
  assert.deepEqual([all.ceiling, all.pairs[0].total.verdict, all.pairs[0].total.higher, all.pairs[0].quality], [true, 'not distinguishable', 'equal', 'same pass count']);
  assert.equal(render(all).includes('Every arm passed every task: the costs below are costs of the same passes.'), true);
  // Two tasks apart is described as a difference in quality.
  const twoDown = clone(armL);
  twoDown.totals.passed = 8; twoDown.tasks[0].counted.passed = false;
  assert.equal(compareArms({ N: armN, R: armR, L: twoDown }).pairs[1].quality, 'difference');

  const contaminated = analyzeArm({ arm: 'N', project: reference, transcriptsDir: fixtureR.transcripts, check: fake, ...promptFiles });
  assert.match(render(compareArms({ N: contaminated, R: armR, L: armL })), /WARNING: arm N did not run as a no-routing arm \(refused calls: 10;/);
  assert.match(render(compareArms({ N: armN, R: { ...armR, prices: { ...armR.prices, sha256: 'other' } }, L: armL })), /WARNING: the arm files were priced with different price tables/);
  assert.match(render(compareArms({ N: armN, R: { ...armR, checker: { ...armR.checker, version: 'other' } }, L: armL })), /WARNING: the arm files were produced with different checker or task versions/);
  assert.throws(() => compareArms({ N: armR, R: armR, L: armL }), /analysed as arm R/);
  assert.throws(() => compareArms({ N: armN, R: {}, L: armL }), /arm R: not an arm file/);
});

test('the command lines: analyze writes the arm file, compare prints the same text every time', () => {
  const dir = fresh('cli');
  const analyzed = spawnSync(process.execPath, [join(here, 'analyze.mjs'), '--arm', 'R', '--project', reference, '--transcripts', fixtureR.transcripts, '--state-dir', fixtureR.stateDir, '--out', join(dir, 'r.json')], { encoding: 'utf8' });
  assert.equal(analyzed.status, 0, analyzed.stderr);
  assert.match(analyzed.stdout, /^arm R \(product as is\): passed 10\/10, done 10\/10, delegated 10\/10; list-price cost \$50\.5138 \(subagents \$42\.5790, Main \$7\.9348\); /);
  // The CLI reads session-prompt.txt / session-prefix.txt of this folder (absent until the session tooling writes them): only that part may differ.
  const written = JSON.parse(readFileSync(join(dir, 'r.json'), 'utf8'));
  assert.deepEqual({ ...written, main: { ...written.main, prompt: null }, warnings: null }, { ...clone(armR), main: { ...clone(armR).main, prompt: null }, warnings: null });
  assert.equal(spawnSync(process.execPath, [join(here, 'analyze.mjs'), '--arm', 'Q'], { encoding: 'utf8' }).status, 64);
  writeFileSync(join(dir, 'n.json'), JSON.stringify(armN));
  writeFileSync(join(dir, 'l.json'), JSON.stringify(armL));
  writeFileSync(join(dir, 'r2.json'), JSON.stringify(armR));
  const three = ['--n', join(dir, 'n.json'), '--r', join(dir, 'r2.json'), '--l', join(dir, 'l.json')];
  const cli = spawnSync(process.execPath, [join(here, 'compare.mjs'), ...three], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout, render(compareArms({ N: armN, R: armR, L: armL })));
  assert.equal(spawnSync(process.execPath, [join(here, 'compare.mjs'), ...three], { encoding: 'utf8' }).stdout, cli.stdout);
  assert.deepEqual(JSON.parse(spawnSync(process.execPath, [join(here, 'compare.mjs'), ...three, '--json'], { encoding: 'utf8' }).stdout), clone(compareArms({ N: armN, R: armR, L: armL })));
  assert.equal(spawnSync(process.execPath, [join(here, 'compare.mjs'), '--n', join(dir, 'n.json')], { encoding: 'utf8' }).status, 64);
  writeFileSync(join(dir, 'empty.json'), '');
  const empty = spawnSync(process.execPath, [join(here, 'compare.mjs'), '--n', join(dir, 'empty.json'), '--r', join(dir, 'r2.json'), '--l', join(dir, 'l.json')], { encoding: 'utf8' });
  assert.deepEqual([empty.status, /is empty/.test(empty.stderr)], [1, true]);
  const swapped = spawnSync(process.execPath, [join(here, 'compare.mjs'), '--n', join(dir, 'l.json'), '--r', join(dir, 'r2.json'), '--l', join(dir, 'n.json')], { encoding: 'utf8' });
  assert.deepEqual([swapped.status, /analysed as arm L/.test(swapped.stderr)], [1, true]);
});

// ---------------------------------------------------------------- freeze.mjs
test('freeze records the fixed inputs and tells a changed input from a repaired analyzer', () => {
  const now = snapshot();
  assert.deepEqual(Object.keys(now), ['schema', 'note', 'prices.json', 'session-prefix.txt', 'session-prompt.txt', 'tools', 'analysisTools', 'taskset2', 'baseRegistry']);
  assert.match(now['prices.json'], /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(now.analysisTools), ANALYSIS_TOOLS);
  assert.equal(Object.hasOwn(now.tools, 'usage.mjs'), true);
  for (const name of ['freeze.mjs', 'analysis.test.mjs', 'analyze-fixtures.mjs', 'posthoc-calibration.mjs', 'analyze.mjs', 'compare.mjs']) assert.equal(Object.hasOwn(now.tools, name), false);
  for (const hash of [...Object.values(now.tools), ...Object.values(now.analysisTools), ...Object.values(now.taskset2), now.baseRegistry]) assert.match(hash, /^[0-9a-f]{64}$/);
  // The task set this experiment reads is the one task set 2 froze.
  const frozen = JSON.parse(readFileSync(join(taskset, 'FROZEN.json'), 'utf8'));
  assert.deepEqual([now.taskset2['tasks-dev.json'], now.taskset2['main-prompt-dev.txt']], [frozen['tasks-dev.json'], frozen['main-prompt-dev.txt']]);
  assert.deepEqual(problems(now).filter((p) => !/^session-(prefix|prompt)\.txt does not exist$/.test(p)), []);
  assert.deepEqual(problems({ ...now, 'prices.json': null, taskset2: { ...now.taskset2, 'tasks-dev.json': 'x' } }).filter((p) => !/^session-/.test(p)), ['prices.json does not exist', '../taskset-2/tasks-dev.json is not the file ../taskset-2/FROZEN.json records']);

  assert.deepEqual(differences(clone(now), now), { fixed: [], analysis: [] });
  assert.deepEqual(differences(null, now), { fixed: ['FROZEN.json is missing or unreadable'], analysis: [] });
  const stored = clone(now);
  stored['prices.json'] = 'x'; stored.tools['usage.mjs'] = 'x'; stored.tools['gone.mjs'] = 'x'; stored.taskset2['FROZEN.json'] = 'x'; stored.analysisTools['compare.mjs'] = 'x';
  assert.deepEqual(differences(stored, now), { fixed: ['prices.json', 'tools/gone.mjs', 'tools/usage.mjs', 'taskset2/FROZEN.json'], analysis: ['analysisTools/compare.mjs'] });
  // A snapshot of another folder lists that folder's tools only.
  const other = fresh('freeze');
  writeFileSync(join(other, 'prices.json'), '{}');
  writeFileSync(join(other, 'tool.mjs'), '');
  writeFileSync(join(other, 'tool.test.mjs'), '');
  assert.deepEqual([Object.keys(snapshot(other).tools), snapshot(other)['session-prompt.txt'], snapshot(other).analysisTools], [['tool.mjs'], null, { 'analyze.mjs': null, 'compare.mjs': null }]);

  // The command line: as frozen once FROZEN.json exists; before that the check fails and says why.
  const cli = spawnSync(process.execPath, [join(here, 'freeze.mjs'), '--check'], { encoding: 'utf8' });
  if (existsSync(join(here, 'FROZEN.json'))) assert.equal(cli.status, 0, cli.stderr);
  else assert.deepEqual([cli.status, /not as frozen: FROZEN\.json is missing or unreadable/.test(cli.stderr)], [1, true]);
});

test('freeze keeps a separate record for run 2 and never rewrites the record of run 1', () => {
  const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
  const one = snapshot(), two = snapshot(here, { run: 2 });
  assert.deepEqual([frozenFile(1), frozenFile(2), frozenFile(undefined)], ['FROZEN.json', 'FROZEN.run2.json', 'FROZEN.json']);
  assert.deepEqual(Object.keys(two), ['schema', 'note', 'run', 'RUN2.md', 'RUN2.md:rules', 'PROTOCOL.md', 'prices.json', 'session-prefix.txt', 'session-prompt.txt', 'tools', 'analysisTools', 'taskset2', 'baseRegistry', 'product']);
  // Run 2 fixes what run 1 fixed (same prices, session prompt, tools, analysis tools, task set) ...
  for (const key of ['prices.json', 'session-prefix.txt', 'session-prompt.txt', 'tools', 'analysisTools', 'taskset2']) assert.deepEqual(two[key], one[key], key);
  // ... with its own base registry, and in addition the addendum, the three run-2 tools and the product.
  assert.deepEqual([two.run, two['RUN2.md'], two['PROTOCOL.md'], two.baseRegistry], [2, sha(join(here, 'RUN2.md')), sha(join(here, 'PROTOCOL.md')), sha(join(here, 'base-registry-run2.json'))]);
  assert.deepEqual([one.baseRegistry, one.baseRegistry === two.baseRegistry], [sha(join(here, '..', 'routing-exp', 'base-registry.json')), false]);
  for (const name of RUN2_TOOLS) assert.match(two.tools[name], /^[0-9a-f]{64}$/, name);
  assert.equal(two.product.version, JSON.parse(readFileSync(join(here, '..', '..', '..', 'orchestration', 'package.json'), 'utf8')).version);
  assert.match(two.product.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(problems(two), []);
  assert.deepEqual(problems({ ...two, 'RUN2.md': null, 'PROTOCOL.md': null, baseRegistry: null, tools: { ...two.tools, 'judge-check.mjs': undefined } }), ['baseRegistry does not exist', 'RUN2.md does not exist', 'PROTOCOL.md does not exist', 'judge-check.mjs does not exist']);
  assert.deepEqual(differences(clone(two), two), { fixed: [], analysis: [] });
  assert.deepEqual(differences(null, two), { fixed: ['FROZEN.run2.json is missing or unreadable'], analysis: [] });
  const stored = clone(two);
  stored['RUN2.md'] = 'x'; stored['PROTOCOL.md'] = 'x'; stored.baseRegistry = 'x'; stored.product.sha256 = 'x'; stored.tools['judge-check.mjs'] = 'x';
  assert.deepEqual(differences(stored, two), { fixed: ['baseRegistry', 'tools/judge-check.mjs', 'RUN2.md', 'PROTOCOL.md', 'product/sha256'], analysis: [] });
  // Filling in the status line, section 6 and section 8 of RUN2.md leaves its pre-registered part as it is; a change anywhere else does not.
  const addendum = readFileSync(join(here, 'RUN2.md'), 'utf8');
  const rules = run2Rules(addendum);
  assert.ok(rules.includes('## 4. ') && rules.includes('33.7601') && rules.includes('## 7. ') && !rules.includes('## 6. ') && !rules.includes('## 8. ') && !rules.includes('- 상태:'));
  const filled = addendum.replace(/^- 상태:.*$/m, '- 상태: 고정').replace('| `judge-check.mjs` R | (실행 세션이 기입: 출력 한 줄) |', '| `judge-check.mjs` R | ok |').trimEnd() + '\n| 무엇 | R | 세션 뒤 | 없음 |\n';
  assert.notEqual(filled, addendum);
  assert.equal(run2Rules(filled), rules);
  assert.notEqual(run2Rules(addendum.replace('33.7601', '30.0000')), rules);
  // Only the first status line of the header and the first block under each of the two known headings are left
  // out. Reading text slipped in under a look-alike heading, a repeated heading or a second status line is covered.
  for (const heading of RUN2_FILLED_LATER) assert.equal(addendum.split('\n').filter((line) => line.startsWith(heading)).length, 1, heading);
  const before5 = (block) => addendum.replace('\n## 5. ', `\n${block}\n\n## 5. `);
  for (const [name, changed] of [
    ['another heading numbered 6', before5('## 6. 덧붙이는 읽는 법\n\n합계가 22 미만이면 "쌈"으로 읽습니다.')],
    ['another heading numbered 8', before5('## 8. 덧붙임\n\n합계가 22 미만이면 "쌈"으로 읽습니다.')],
    ['section 6 repeated', before5('## 6. 실행 설정 (세션 시작 전에 채움)\n\n합계가 22 미만이면 "쌈"으로 읽습니다.')],
    ['section 8 repeated', `${addendum.trimEnd()}\n\n## 8. 편차 기록\n\n합계가 22 미만이면 "쌈"으로 읽습니다.\n`],
    ['a status line inside section 4', addendum.replace('\n## 5. ', '\n- 상태: 합계가 22 미만이면 "쌈"으로 읽습니다.\n\n## 5. ')],
    ['a second status line in the header', addendum.replace(/^(- 상태:.*)$/m, '$1\n- 상태: 합계가 22 미만이면 "쌈"으로 읽습니다.')],
  ]) { assert.notEqual(changed, addendum, name); assert.notEqual(run2Rules(changed), rules, name); }
  // A record that exists is never rewritten, for either run: a re-freeze after the sessions would make --check pass again.
  assert.deepEqual([writeRefusal(1, false), writeRefusal(2, false)], [null, null]);
  assert.match(writeRefusal(1, true), /FROZEN\.json .*not rewritten/);
  assert.match(writeRefusal(2, true), /FROZEN\.run2\.json exists: not rewritten/);
  assert.match(readFileSync(join(here, 'freeze.mjs'), 'utf8'), /const refusal = writeRefusal\(run, existsSync\(target\)\);\n\s+if \(refusal\) \{ console\.error\(refusal\); process\.exit\(1\); \}\n(?:.*\n)?\s+writeFileSync\(target/);
  assert.equal(two['RUN2.md:rules'], createHash('sha256').update(rules).digest('hex'));
  // A run-1 record is never taken for a run-2 record.
  assert.ok(differences(clone(one), two).fixed.includes('run'));

  // The command line. Run 1 is finished: its record is not rewritten, and its check names the run-2 tools without
  // failing on them (it fails on them, and only on them, with --strict).
  const cli = (...argv) => spawnSync(process.execPath, [join(here, 'freeze.mjs'), ...argv], { encoding: 'utf8' });
  if (existsSync(join(here, 'FROZEN.json'))) {
    const before = readFileSync(join(here, 'FROZEN.json'), 'utf8');
    const write = cli();
    assert.deepEqual([write.status, /not rewritten/.test(write.stderr), readFileSync(join(here, 'FROZEN.json'), 'utf8') === before], [1, true, true]);
    const recorded = JSON.parse(before);
    const changed = RUN2_TOOLS.filter((name) => recorded.tools[name] !== one.tools[name]).map((name) => `tools/${name}`).sort();
    const strict = cli('--check', '--strict');
    if (changed.length) assert.deepEqual([strict.status, strict.stderr.includes(`not as frozen (FROZEN.json): ${changed.join(', ')}\n`)], [1, true], strict.stderr);
    else assert.equal(strict.status, 0, strict.stderr);
  }
  const check2 = cli('--run', '2', '--check');
  if (existsSync(join(here, 'FROZEN.run2.json'))) assert.equal(check2.status, 0, check2.stderr);
  else assert.deepEqual([check2.status, /not as frozen \(FROZEN\.run2\.json\): FROZEN\.run2\.json is missing or unreadable/.test(check2.stderr)], [1, true]);
  assert.deepEqual([cli('--run', '3').status, cli('--strict').status, cli('--nonsense').status], [64, 64, 64]);
});

test('the analysis files carry no local path, user name or session id', () => {
  for (const name of ['analyze.mjs', 'compare.mjs', 'analyze-fixtures.mjs', 'analysis.test.mjs', 'freeze.mjs', 'README.analysis.md']) {
    const text = readFileSync(join(here, name), 'utf8');
    assert.doesNotMatch(text, new RegExp(['/Us', 'ers/|/ho', 'me/[a-z]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'].join('')), name);
  }
});
