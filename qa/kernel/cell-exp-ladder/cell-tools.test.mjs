// Tests of the cell experiment tools. Offline: every "CLI" here is a small script written into a temp folder.
// No real claude or codex is started, no network, no key. Synthetic streams only (model-authored).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { usageOfRows } from '../cost-exp/usage.mjs';
import { auditContext, auditRun, auditSymlinks, classifyPath, deniedToolUses, ownScratch, scanCommand, searchPatternArgs, sedScriptArgs, sedScriptIsPlain, sedScriptTexts, shellWords } from './audit.mjs';
import { changedFilesOfCopy, inspectClaudeStream, namesPlaceOutside, priceClaudeRequests, readClaudeStream, refusedBashNamed } from './claude-usage.mjs';
import { codexUsage, inspectCodex, priceCodexUnits, readCodexRollout, readCodexStream, readStderrEvidence, unitOf } from './codex-usage.mjs';
import { FILLED_LATER, READING_TOOLS, cellsParts, check as freezeCheck, differences, problems as freezeProblems, protocolRules, snapshot } from './freeze.mjs';
import { BENCHMARK_VERSION, COST_RULES, ENV_DROP, READING_RULES, HARNESS_VERSION, LEDGER_FILE, PROMPT_FORBIDDEN, RECORDED_FINGERPRINT, STATUSES, TASKSET, appendLedger, attemptDir, benchmarkFingerprint, buildPrompt, cellInfo, childEnv, cliProblem,
  copiesRoot, copyTemplate, here, loadCells, loadDevTasks, loadTaskSet, localPathIn, parseJsonl, priceProblem, ratioOf, readJson, readLedger, repositoryRoots, revealingPathPart, scrub, sizeOf, treeHash } from './lib.mjs';
import { RULES, aggregate, buildReport, collect, costBand, costSide, evaluateHypotheses, formatMarkdown, formatReport, freezeState, lineProblem, passRelation, stage3Plan } from './report.mjs';
import { FORBIDDEN_FLAGS, OUTPUT_GAP_TOLERANCE, assessRun, buildLaunch, classifyFailure, codexHomeCustomisation, decideStatus, ledgerLine, runCell, verifyRun } from './run-cell.mjs';
import { attemptsOf, dryRun, nextAction, planStage, runPlan } from './run-stage.mjs';
import { CAPABILITY_CHECKS, REQUIRED_SELFTEST, buildProfile, profileSpec } from './outer-sandbox.mjs';
import { PROFILE, ownSandboxCells, standInSandbox } from './test-doubles.mjs';
import { sha256 } from './lib.mjs';

const cells = loadCells();
// the shape without the outer sandbox (each CLI in its own): still accepted, and what the older tests were written for
const own = ownSandboxCells(cells);
const prices = readJson(join(here, 'prices.json'));
// A neutral name: the path of a project copy must not say what it is for.
const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'ws-')));
const close = (a, b) => Math.abs(a - b) < 1e-6;
/** Removes a work folder. Snapshots are read-only, so they are made writable first. */
function cleanup(...dirs) {
  const open = (dir) => { try { chmodSync(dir, 0o755); } catch { return; } for (const entry of readdirSync(dir, { withFileTypes: true })) if (entry.isDirectory() && !entry.isSymbolicLink()) open(join(dir, entry.name)); };
  for (const dir of dirs) { open(dir); rmSync(dir, { recursive: true, force: true }); }
}
const ledgerOf = (results) => readLedger(join(results, LEDGER_FILE));

// ---- cells, prompt, prices ---------------------------------------------------------------------------------------

// The cells of the first plan, by name. A model added later (ADDING_A_MODEL.md) must not make any assertion here fail:
// what is checked is that these are still there and unchanged, and that every count follows from cells.json.
const FIRST_MODELS = ['haiku', 'sonnet', 'opus', 'fable', 'luna', 'terra', 'sol', 'astra'];
const STAGE_1 = ['haiku-xhigh', 'sonnet-xhigh', 'opus-high', 'fable-high', 'luna-max', 'terra-xhigh', 'sol-high', 'astra-high'];
const STAGE_2 = ['haiku-high', 'sonnet-high', 'opus-medium', 'luna-xhigh', 'terra-high', 'sol-medium'];
/** What must hold of any cells.json and prices.json pair: the first plan is intact, counts follow from the declarations. */
function checkCellsAndPrices(c, p) {
  for (const key of FIRST_MODELS) assert.ok(c.models[key], `model ${key} is still declared`);
  assert.deepEqual(c.cells.filter((cell) => cell.stage === 1).map((cell) => cell.id), STAGE_1, 'stage 1 is the first plan and nothing else');
  assert.deepEqual(c.cells.filter((cell) => cell.stage === 2).map((cell) => cell.id).sort(), [...STAGE_2].sort(), 'stage 2 is the first plan and nothing else');
  assert.deepEqual(planStage(c, 0).map((r) => `${r.cell}/${r.task}`), Object.entries(c.models).map(([key, model]) => `${key}-${model.efforts[0].effort}/${c.smokeTask}`), 'one smoke run per model: its first listed effort');
  assert.deepEqual(planStage(c, 0).slice(0, STAGE_1.length).map((r) => r.cell), STAGE_1);
  assert.ok(planStage(c, 0).every((r) => r.smoke && r.rep === 1));
  for (const stage of new Set(c.cells.map((cell) => cell.stage))) assert.equal(planStage(c, stage).length, c.cells.filter((cell) => cell.stage === stage).length * c.tasks.length, `stage ${stage}: every cell on every task`);
  assert.deepEqual([planStage(c, 1).length, planStage(c, 2).length], [80, 60]);
  assert.equal(planStage(c, 3, []).length, 0);
  for (const [key, model] of Object.entries(c.models)) { assert.ok(p.models[model.price], `${key} has a price entry`); assert.equal(priceProblem(p.models[model.price], model.cli), null, `${key}: every price is a number or an explicit null`); }
  assert.deepEqual(c.hypotheses.slice(0, 7).map((h) => h.id), ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7'], 'the pre-registered hypotheses come first, in order');
  for (const h of c.hypotheses) assert.equal(typeof RULES[h.rule], 'function', `${h.id} has a rule`);
}

test('cells.json: the first plan (eight stage-1 cells, six stage-2 cells, 80 and 60 runs) and one smoke run per model', () => {
  checkCellsAndPrices(cells, prices);
  assert.deepEqual(cellInfo(cells, 'terra-xhigh'), { id: 'terra-xhigh', model: 'terra', modelId: 'gpt-6.1-terra', cli: 'codex', vendor: 'openai', tier: 'light', price: 'gpt-6.1-terra', effort: 'xhigh', stage: 1 });
});

test('a model is declared in cells.json only: adding one needs no code change and keeps the benchmark version', () => {
  const dir = temp();
  const raw = readJson(join(here, 'cells.json'));
  assert.equal(raw.cells, undefined, 'cells are derived, not listed');
  raw.models.nova = { id: 'vendor-nova-1', cli: 'codex', vendor: 'someone', tier: 'light', price: 'vendor-nova-1', efforts: [{ effort: 'high', stage: 4 }, { effort: 'low', stage: 4 }] };
  writeFileSync(join(dir, 'cells.json'), JSON.stringify(raw));
  // ADDING_A_MODEL.md step 2: a number that is not on the pricing page is null, and the checked date and the version change
  const morePrices = { ...prices, version: `${prices.version}-next`, checked: '2027-01-15', models: { ...prices.models, 'vendor-nova-1': { vendor: 'someone', input: 1, output: 2, cachedInput: null, cacheWrite: null, tier: null } } };
  writeFileSync(join(dir, 'prices.json'), JSON.stringify(morePrices));
  const more = loadCells(join(dir, 'cells.json'));
  checkCellsAndPrices(more, morePrices); // every assertion made of the repository files holds with one more model
  assert.equal(more.cells.length, cells.cells.length + 2);
  assert.deepEqual(more.cells.slice(-2).map((c) => `${c.id}:${c.stage}`), ['nova-high:4', 'nova-low:4']);
  // This copy already has stage 4 cells of its own (terra2-*), so the new model is what stage 4 gains.
  const before = new Set(planStage(cells, 4).map((r) => r.cell));
  assert.deepEqual(planStage(more, 4).map((r) => r.cell).filter((c, i, a) => a.indexOf(c) === i && !before.has(c)), ['nova-high', 'nova-low']);
  assert.equal(planStage(more, 4).length - planStage(cells, 4).length, 20);
  assert.equal(planStage(more, 0).at(-1).cell, 'nova-high', 'the smoke run of a model is its first listed effort');
  assert.equal(planStage(more, 1).length, 80, 'the earlier stages are what they were');
  assert.equal(benchmarkFingerprint(more), benchmarkFingerprint(cells), 'a new model does not change what is measured');
  const launch = buildLaunch({ cells: more, cell: cellInfo(more, 'nova-low'), prompt: 'p', projectDir: '/w/x', outer: { profileFile: PROFILE } });
  assert.ok(launch.argv.includes('vendor-nova-1') && launch.argv.includes('model_reasoning_effort="low"'));
  for (const bad of [{ ...raw.models.nova, price: 'missing' }, { ...raw.models.nova, cli: 'other' }, { ...raw.models.nova, efforts: [{ effort: 'high', stage: 3 }] }, { ...raw.models.nova, vendor: undefined }]) {
    writeFileSync(join(dir, 'cells.json'), JSON.stringify({ ...raw, models: { ...raw.models, nova: bad } }));
    assert.throws(() => loadCells(join(dir, 'cells.json')), /cells\.json: nova/);
  }
  // a price entry with a field left out (not null: missing) or of the other CLI's shape is refused before any run
  writeFileSync(join(dir, 'cells.json'), JSON.stringify(raw));
  for (const entry of [{ vendor: 'someone', input: 1, output: 2, cachedInput: 0.1, tier: null }, { vendor: 'someone', input: '1', output: 2, cachedInput: 0.1, cacheWrite: 1, tier: null }, prices.models['claude-opus-5-5'],
    { vendor: 'someone', input: 1, output: 2, cachedInput: 0.1, cacheWrite: 1, tier: { above: 5, multiplier: { input: 2 } } }]) {
    writeFileSync(join(dir, 'prices.json'), JSON.stringify({ ...prices, models: { ...prices.models, 'vendor-nova-1': entry } }));
    assert.throws(() => loadCells(join(dir, 'cells.json')), /cells\.json: nova: price entry vendor-nova-1: /);
  }
  // the freeze record counts what is declared, whatever the number of models
  cpSync(join(here, 'PROTOCOL.md'), join(dir, 'PROTOCOL.md')); writeFileSync(join(dir, 'prices.json'), JSON.stringify(morePrices));
  const snap = snapshot(dir);
  assert.deepEqual([Object.keys(snap.cells.models).length, Object.keys(snap.prices.models).length], [Object.keys(raw.models).length, Object.keys(morePrices.models).length]);
  assert.deepEqual(differences(snapshot(), { ...snapshot(), cells: snap.cells, prices: snap.prices }), { fixed: [], later: [], added: ['cells.json models/nova', 'prices.json models/vendor-nova-1'] }, 'a new model and a new checked date or version are additions, not changes');
  cleanup(dir);
});

test('a hypothesis that reads the cost ratio stays inside one CLI; the task file is the dev file and no other', () => {
  const dir = temp();
  const raw = readJson(join(here, 'cells.json'));
  const withPair = (rule, base, test) => { writeFileSync(join(dir, 'cells.json'), JSON.stringify({ ...raw, hypotheses: [...raw.hypotheses, { id: 'H8', rule, tasks: 'all', claim: 'x', pairs: [{ base, test }] }] })); return () => loadCells(join(dir, 'cells.json'), join(here, 'prices.json')); };
  for (const rule of COST_RULES) assert.throws(withPair(rule, 'sol-high', 'opus-high'), /H8: a rule that reads the cost ratio compares two cells of one CLI/);
  assert.equal(withPair('samePasses', 'sol-high', 'opus-high')().hypotheses.at(-1).id, 'H8', 'a rule that reads passes only may cross the CLIs');
  assert.equal(withPair('notWorseAndCostBelow', 'sol-high', 'astra-high')().hypotheses.length, raw.hypotheses.length + 1);
  for (const h of cells.hypotheses) if (COST_RULES.includes(h.rule)) for (const pair of h.pairs) assert.equal(cellInfo(cells, pair.base).cli, cellInfo(cells, pair.test).cli);
  // loadDevTasks opens nothing that is not called tasks-dev.json: the check comes before the read (the file here does not exist)
  assert.throws(() => loadDevTasks(cells, join(dir, 'tasks-other.json')), /must be tasks-dev\.json/);
  assert.throws(() => loadDevTasks({ ...cells, taskFile: '../taskset-2/another-split.json' }), /must be tasks-dev\.json/);
  cleanup(dir);
});

test('versions: the recorded fingerprint is the one of the current tasks, prompt, checker, template, limits, isolation and reading rules', () => {
  assert.match(BENCHMARK_VERSION, /^[a-z0-9][a-z0-9.-]+$/);
  assert.match(HARNESS_VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(benchmarkFingerprint(cells), RECORDED_FINGERPRINT, 'a change of the benchmark inputs needs a new benchmarkVersion AND the new fingerprint in version.json');
  const changed = (edit) => { const copy = structuredClone(cells); edit(copy); return benchmarkFingerprint(copy); };
  assert.notEqual(changed((c) => { c.run.autoCompactTokens = 200000; }), RECORDED_FINGERPRINT, 'the compaction condition is part of the benchmark');
  assert.notEqual(changed((c) => { c.cli.claude.restricted = false; }), RECORDED_FINGERPRINT, 'what a solver may read is part of the benchmark');
  assert.notEqual(changed((c) => { c.run.timeoutMinutes = 60; }), RECORDED_FINGERPRINT);
  // the candidate records the checker reads at score time are part of what is measured
  const set = loadTaskSet(cells);
  assert.equal(treeHash(set.candidatesDir).sha256, readJson(join(TASKSET, 'FROZEN.json')).candidates.sha256, 'the candidate records are the ones task set 2 froze');
  assert.notEqual(benchmarkFingerprint(cells, { ...set, candidatesDir: join(TASKSET, 'template', 'src') }), RECORDED_FINGERPRINT);
  assert.equal(changed((c) => { c.run.parallel.claude = 1; c.hypotheses.pop(); }), RECORDED_FINGERPRINT, 'parallelism and hypotheses are not');
});

test('prompt: the template names no model, effort, vendor or experiment, and carries the task text once', () => {
  const template = readFileSync(join(here, 'prompt.txt'), 'utf8');
  assert.equal(PROMPT_FORBIDDEN.test(template), false);
  const tasks = loadDevTasks(cells);
  assert.equal(tasks.size, 10);
  for (const id of cells.tasks) {
    const prompt = buildPrompt(template, tasks.get(id).text);
    assert.equal(prompt.split(tasks.get(id).text).length, 2);
    assert.ok(prompt.includes('Working rules:') && !prompt.includes('{{TASK}}'));
    assert.equal(template.includes(tasks.get(id).text.slice(0, 60)), false, 'no task text is stored in the template');
  }
  assert.throws(() => buildPrompt('no placeholder', 'x'));
  assert.throws(() => buildPrompt('{{TASK}} for the model', 'x'));
  assert.equal(buildPrompt('{{TASK}}\nrules', 'a $& b'), 'a $& b\nrules', 'replacement patterns in a task text are not expanded');
});

test('prices.json: every number of every model has a recorded basis, none claims to be read on a page', () => {
  for (const [id, model] of Object.entries(prices.models)) {
    for (const key of Object.keys(model)) if (key !== 'vendor') assert.ok(prices.basisLegend[prices.basis[id][key]], `${id}.${key} has a basis`);
    for (const key of Object.keys(model)) if (!['vendor', 'tier'].includes(key)) assert.ok(model[key] === null || typeof model[key] === 'number', `${id}.${key} is a number or an explicit null`);
  }
  for (const text of Object.values(prices.basisLegend)) assert.match(text, /operator/);
  assert.match(prices.checked, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(prices.models['claude-haiku-5-5'].tier.above, 100000);
  // the source states 2 x input and 1.5 x output above 272k and nothing else: the other two multipliers are not numbers
  for (const id of ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.2-astra']) assert.deepEqual(prices.models[id].tier.multiplier, { input: 2, cachedInput: null, output: 1.5, cacheWrite: null });
  assert.match(prices.tierNotes.openai, /not stated/);
  for (const id of ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5']) assert.equal(prices.models[id].tier, null);
});

// ---- Claude stream -----------------------------------------------------------------------------------------------

const claudeRows = (model = 'claude-sonnet-5-5', effort = 'xhigh') => [
  { type: 'system', subtype: 'init', model, effort, permissionMode: 'acceptEdits', sandbox_enabled: false, tools: ['Bash', 'Read'], mcp_servers: [], plugins: [], claude_code_version: '9.9.9', session_id: 'S-SECRET' },
  { type: 'assistant', message: { id: 'm1', model, usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, content: [{ type: 'tool_use' }] } },
  { type: 'assistant', message: { id: 'm1', model, usage: { input_tokens: 10, output_tokens: 40, cache_read_input_tokens: 1000, cache_creation: { ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 30 } }, content: [{ type: 'tool_use' }] } },
  { type: 'user', message: { content: [] } },
  { type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 251000 } },
  { type: 'assistant', message: { id: 'm2', model, usage: { input_tokens: 5, output_tokens: 7, cache_read_input_tokens: 0, cache_creation_input_tokens: 90 }, content: [] } },
  { type: 'assistant', message: { id: 'm3', model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 }, content: [] } },
  { type: 'brand_new_event', data: 1 },
  { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.5, modelUsage: { [model]: { outputTokens: 47 } } },
];

test('claude reader: one request per message id (last row), totals agree with the cost-exp reader, unknown events are kept', () => {
  const read = readClaudeStream(claudeRows());
  assert.equal(read.requests.length, 2);
  assert.deepEqual(read.requests[0], { id: 'm1', model: 'claude-sonnet-5-5', input: 10, output: 40, cacheRead: 1000, cacheWrite5m: 200, cacheWrite1h: 30, cacheWriteUnsplit: 0, final: false, promptTokens: 1240 });
  assert.equal(read.requests[1].cacheWriteUnsplit, 90);
  const totals = usageOfRows(claudeRows()).models['claude-sonnet-5-5'];
  assert.equal(read.requests.reduce((a, r) => a + r.output, 0), totals.output);
  assert.equal(read.requests.reduce((a, r) => a + r.input, 0), totals.input);
  assert.deepEqual(read.init.model, 'claude-sonnet-5-5');
  assert.equal(read.init.effort, 'xhigh');
  assert.equal(read.compactions, 1);
  assert.deepEqual(read.compactPreTokens, [251000]);
  assert.equal(read.maxRequestInputTokens, 1240);
  assert.deepEqual(read.unknownTypes, { brand_new_event: 1 });
  assert.equal(readClaudeStream([{ type: 'system', subtype: 'init', model: 'm', effort: { level: 'high' } }]).init.effort, 'high');
  assert.equal(readClaudeStream([{ type: 'system', subtype: 'init', model: 'm' }]).init.effort, null);
});

test('claude pricing: unsplit cache writes give bounds, a request without counts gives no cost, no price gives no cost', () => {
  const read = readClaudeStream(claudeRows());
  const p = prices.models['claude-sonnet-5-5'];
  const cost = priceClaudeRequests(read.requests, p);
  const fixed = 10 * 2 + 40 * 10 + 1000 * 0.1 + 200 * 2.5 + 30 * 4 + 5 * 2 + 7 * 10;
  assert.ok(close(cost.lowerUsd, (fixed + 90 * 2.5) / 1e6) && close(cost.upperUsd, (fixed + 90 * 4) / 1e6));
  assert.equal(cost.usd, null);
  assert.equal(cost.overTier, null, 'a model without a tier reports no tier count');
  assert.equal(priceClaudeRequests([{ input: null, output: 5, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheWriteUnsplit: 0, promptTokens: null }], p).lowerUsd, null);
  assert.equal(priceClaudeRequests(read.requests, undefined).usd, null);
  const none = priceClaudeRequests([], p);
  assert.deepEqual([none.usd, none.lowerUsd, none.upperUsd], [null, null, null], 'no request is not a cost of 0');
});

test('pricing: a price of null is never a cost of 0: tokens of that class make the cost null, with a note', () => {
  const request = (more) => ({ input: 1000, output: 100, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheWriteUnsplit: 0, promptTokens: 1000, ...more });
  const p = { ...prices.models['claude-sonnet-5-5'], cacheRead: null, cacheWrite1h: null };
  const exact = priceClaudeRequests([request({})], p);
  assert.ok(close(exact.usd, (1000 * 2 + 100 * 10) / 1e6), 'a null price of a class that was not used changes nothing');
  for (const used of [{ cacheRead: 1000000 }, { cacheWrite1h: 5 }, { cacheWriteUnsplit: 5 }]) {
    const cost = priceClaudeRequests([request(used)], p);
    assert.deepEqual([cost.usd, cost.lowerUsd, cost.upperUsd], [null, null, null], JSON.stringify(used));
    assert.ok(cost.notes.some((n) => /no price in prices\.json for tokens that were used/.test(n)));
  }
  assert.equal(priceClaudeRequests([request({ output: 1000000 })], { ...p, output: null }).lowerUsd, null);
  const haiku = { ...prices.models['claude-haiku-5-5'], tier: { above: 100000, multiplier: { input: 5, output: 5, cacheRead: null, cacheWrite5m: 5, cacheWrite1h: 5 } } };
  const tiered = priceClaudeRequests([request({ input: 50000, cacheRead: 60000, promptTokens: 110000 })], haiku);
  assert.ok(close(tiered.lowerUsd, (50000 * 0.1 * 5 + 100 * 0.5 * 5 + 60000 * 0.01 * 1) / 1e6) && close(tiered.upperUsd, (50000 * 0.1 * 5 + 100 * 0.5 * 5 + 60000 * 0.01 * 5) / 1e6), 'a tier multiplier that is not stated gives bounds');
  const unit = (more) => ({ input: 1000000, cached: 0, cacheWrite: 0, output: 1000, reasoning: 0, ...more });
  const sol = { ...prices.models['gpt-6.2-sol'], cachedInput: null, cacheWrite: null };
  assert.ok(close(priceCodexUnits([unit({})], sol, 'turn').lowerUsd, (1000000 * 2 + 1000 * 10) / 1e6));
  for (const used of [{ cached: 900000 }, { cacheWrite: 500000 }, { cacheWrite: null }, { cached: null }]) {
    const cost = priceCodexUnits([unit(used)], sol, 'turn');
    assert.deepEqual([cost.usd, cost.lowerUsd, cost.upperUsd], [null, null, null], JSON.stringify(used));
    assert.ok(cost.notes.some((n) => /no price in prices\.json for tokens that were used/.test(n)));
  }
});

test('claude pricing: Haiku tier is per request, base at exactly 100,000 prompt tokens and 5x at 100,001', () => {
  const p = prices.models['claude-haiku-5-5'];
  const request = (input, cacheRead, output) => ({ input, output, cacheRead, cacheWrite5m: 0, cacheWrite1h: 0, cacheWriteUnsplit: 0, promptTokens: input + cacheRead });
  const at = priceClaudeRequests([request(40000, 60000, 1000)], p);
  assert.equal(at.overTier, 0);
  assert.ok(close(at.usd, (40000 * 0.1 + 60000 * 0.01 + 1000 * 0.5) / 1e6));
  const above = priceClaudeRequests([request(40001, 60000, 1000)], p);
  assert.equal(above.overTier, 1);
  assert.ok(close(above.usd, 5 * (40001 * 0.1 + 60000 * 0.01 + 1000 * 0.5) / 1e6));
  const mixed = priceClaudeRequests([request(40000, 60000, 1000), request(40001, 60000, 1000)], p);
  assert.equal(mixed.overTier, 1);
  assert.ok(close(mixed.usd, at.usd + above.usd), 'the multiplier applies to the one large request only');
  const writes = priceClaudeRequests([{ input: 1, output: 0, cacheRead: 0, cacheWrite5m: 60000, cacheWrite1h: 40000, cacheWriteUnsplit: 0, promptTokens: 100001 }], p);
  assert.equal(writes.overTier, 1, 'cache writes count towards the prompt size');
});

test('claude --inspect: shapes only', () => {
  const out = inspectClaudeStream(claudeRows().map((r) => JSON.stringify(r)).join('\n') + '\n{"cut off');
  assert.equal(out.badLines, 1);
  assert.equal(out.eventTypes['system/init'], 1);
  assert.ok(out.usageFields.includes('cache_read_input_tokens'));
  assert.equal(JSON.stringify(out).includes('S-SECRET'), false);
});

// ---- Codex stream and rollout ------------------------------------------------------------------------------------

const codexRows = () => [
  { type: 'thread.started', thread_id: 'th-1' },
  { type: 'turn.started' },
  { type: 'item.started', item: { id: 'i1', type: 'command_execution', command: 'npm test' } },
  { type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: 'npm test', exit_code: 0 } },
  { type: 'item.completed', item: { id: 'i2', type: 'hologram', model: 'not-evidence' } },
  { type: 'mystery.event', payload: 1 },
  { type: 'item.completed', item: { id: 'i3', type: 'agent_message', text: 'done' } },
  { type: 'turn.completed', usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 50, reasoning_output_tokens: 20 } },
];
// What a real rollout says the session was given (codex-cli 0.172.0, stage 0): a `world_state` row. Folders and
// names are placeholders. `roots` are the folders skills were read from; the CLI's own is <Codex home>/skills/.system.
const SYSTEM_SKILLS = '/cx/skills/.system';
const worldState = (roots = [SYSTEM_SKILLS], state = {}) => ({ timestamp: '2026-11-26T00:00:00.000Z', ordinal: 8, type: 'world_state', payload: { full: true, state: {
  agents_md: {}, apps_instructions: false, plugins_instructions: false, managed_developer_instructions: {}, multi_agent_mode: { mode: 'explicitRequestOnly' }, skills: { includeInstructions: true },
  host_skills: { includeInstructions: true, body: `\n## Skills\nA skill is a set of local instructions.\n### Skill roots\n${roots.map((root, i) => `- \`r${i}\` = \`${root}\``).join('\n')}\n### Available skills\n- skill-creator: Creates a skill. (file: r${roots.length - 1}/skill-creator/SKILL.md)\n${roots.length > 1 ? '- someones-skill: A skill of the user. (file: r0/someones-skill/SKILL.md)\n' : ''}` },
  tools: { mcp__codex_apps__mail: 'Reads mail.' }, top_level_tools: { clock: 'hash' }, ...state } }, metadata: {} });
const rolloutRows = (model = 'gpt-6.2-sol', effort = 'medium', state = worldState()) => [
  { type: 'session_meta', payload: { id: 'th-1', cli_version: '9.9.9' } },
  ...(state ? [state] : []),
  { type: 'turn_context', payload: { model, effort, cwd: '/somewhere' } },
  { type: 'event_msg', payload: { type: 'token_count', info: null } },
  { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 600, cached_input_tokens: 0, output_tokens: 20 }, total_token_usage: { input_tokens: 600, cached_input_tokens: 0, output_tokens: 20 } } } },
  { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 600, cached_input_tokens: 0, output_tokens: 20 }, total_token_usage: { input_tokens: 600, cached_input_tokens: 0, output_tokens: 20 } } } },
  { type: 'compacted', payload: {} },
  { type: 'event_msg', payload: { type: 'context_compacted' } },
  { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 400, cached_input_tokens: 400, output_tokens: 30 }, total_token_usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 50 } } } },
  { type: 'strange_row', payload: {} },
];

test('codex stream reader: usage per turn, unknown event and item types recorded, missing fields are null', () => {
  const s = readCodexStream(codexRows());
  assert.equal(s.threadId, 'th-1');
  assert.deepEqual(s.turns, [{ input: 1000, cached: 400, cacheWrite: null, output: 50, reasoning: 20 }]);
  assert.deepEqual(s.unknownEventTypes, { 'mystery.event': 1 });
  assert.deepEqual(s.unknownItemTypes, { hologram: 1 });
  assert.deepEqual(s.evidence, { models: [], efforts: [] }, 'nothing inside an item is evidence');
  assert.deepEqual(unitOf({}), { input: null, cached: null, cacheWrite: null, output: null, reasoning: null });
  const failed = readCodexStream([{ type: 'turn.failed', error: { message: 'usage limit reached' } }, { type: 'error', message: 'boom' }, { type: 'session.configured', model: 'gpt-6-luna', reasoning_effort: 'max' }]);
  assert.deepEqual(failed.failedTurns, ['usage limit reached']);
  assert.deepEqual(failed.errors, ['boom']);
  assert.deepEqual(failed.evidence, { models: ['gpt-6-luna'], efforts: ['max'] });
  assert.deepEqual(readStderrEvidence('workdir: x\nmodel: gpt-6.2-sol\nreasoning effort: high\n'), { models: ['gpt-6.2-sol'], efforts: ['high'], reroutes: 0 });
});

test('codex rollout reader: one request per change of the running total, model and effort from turn_context', () => {
  const r = readCodexRollout(rolloutRows());
  assert.equal(r.requests.length, 2);
  assert.equal(r.sumMatchesTotal, true);
  assert.deepEqual([r.models, r.efforts], [['gpt-6.2-sol'], ['medium']]);
  assert.equal(r.compactions, 1, 'a compaction that shows as a row and as an event is one compaction');
  assert.deepEqual(r.unknownRowTypes, { strange_row: 1 });
  const withRollout = codexUsage({ stream: readCodexStream(codexRows()), rollout: r });
  assert.equal(withRollout.granularity, 'request');
  assert.equal(withRollout.maxRequestInputTokens, 600);
  assert.equal(withRollout.compactions, 1);
  const streamOnly = codexUsage({ stream: readCodexStream(codexRows()) });
  assert.equal(streamOnly.granularity, 'turn');
  assert.equal(streamOnly.maxRequestInputTokens, null);
  assert.equal(streamOnly.compactions, null, 'no rollout: an absent compaction event is not a count of zero');
  assert.equal(codexUsage({ stream: readCodexStream([]) }).granularity, null);
});

test('codex rollout reader: a rollout that does not account for every request is never priced request by request', () => {
  const count = (last, total) => ({ type: 'event_msg', payload: { type: 'token_count', info: { ...(last ? { last_token_usage: last } : {}), ...(total ? { total_token_usage: total } : {}) } } });
  const one = { input_tokens: 1000000, cached_input_tokens: 0, output_tokens: 100000 };
  const totalOf = (n) => ({ input_tokens: n * 1000000, cached_input_tokens: 0, output_tokens: n * 100000 });
  const stream = readCodexStream([{ type: 'turn.completed', usage: totalOf(3) }]);
  const p = prices.models['gpt-6.2-sol'];
  const priced = (rollout) => { const u = codexUsage({ stream, rollout }); return { u, cost: u.costUsable ? priceCodexUnits(u.units, p, u.granularity) : null }; };

  const whole = readCodexRollout([count(one, totalOf(1)), count(one, totalOf(1)), count(one, totalOf(2)), count(one, totalOf(3))]);
  assert.deepEqual([whole.requests.length, whole.sumMatchesTotal, whole.rowsWithoutTotal, whole.rowsWithoutLast], [3, true, 0, 0], 'a repeated total is the same request sent again');
  assert.deepEqual([priced(whole).u.granularity, priced(whole).u.rolloutMatchesStream, priced(whole).u.notes], ['request', true, []]);

  // no running total: every row is a request (none is dropped as a repeat), and the sum cannot be checked
  const noTotals = readCodexRollout([count(one), count(one), count(one)]);
  assert.deepEqual([noTotals.requests.length, noTotals.sumMatchesTotal, noTotals.rowsWithoutTotal], [3, null, 3]);
  const a = priced(noTotals);
  assert.deepEqual([a.u.granularity, a.u.totals.input, a.u.totals.output, a.u.maxRequestInputTokens], ['turn', 3000000, 300000, null], 'priced from the turn usage of the stream: all three requests are in it');
  assert.match(a.u.notes[0], /does not account for every request \(no running total/);
  assert.ok(a.cost.lowerUsd >= (3000000 * 2 + 300000 * 10) / 1e6 - 1e-9, 'never the cost of one request');

  // the total moved but one row has no counts of its own: a request is missing from the list
  const missing = readCodexRollout([count(one, totalOf(1)), count(null, totalOf(2)), count(one, totalOf(3))]);
  assert.deepEqual([missing.requests.length, missing.sumMatchesTotal, missing.rowsWithoutLast], [2, false, 1]);
  const b = priced(missing);
  assert.deepEqual([b.u.granularity, b.u.totals.input, b.u.rolloutSumMatchesTotal], ['turn', 3000000, false], 'priced from the final running total, not from the two rows that are there');
  assert.match(b.u.notes[0], /1 request\(s\) without their own counts/);

  // a complete rollout that disagrees with the turn usage of the stream: which is right is not known, so no cost
  const other = codexUsage({ stream: readCodexStream([{ type: 'turn.completed', usage: totalOf(5) }]), rollout: whole });
  assert.deepEqual([other.costUsable, other.rolloutMatchesStream], [false, false]);
  assert.match(other.notes[0], /differ: no cost/);
  // hook events are counted wherever they show
  assert.equal(readCodexStream([{ type: 'hook.started' }, { type: 'item.completed', item: { id: 'h', type: 'hook_call' } }]).hookEvents, 2);
  assert.equal(readCodexRollout([{ type: 'event_msg', payload: { type: 'HookStarted' } }]).hookEvents, 1);
});

test('codex pricing: tier per request, base at exactly 272,000 input tokens and 2x / 1.5x at 272,001', () => {
  const p = prices.models['gpt-6.2-sol'];
  const unit = (input, cached = 0) => ({ input, cached, cacheWrite: 0, output: 1000, reasoning: 0 });
  const at = priceCodexUnits([unit(272000)], p, 'request');
  assert.equal(at.overTier, 0);
  assert.ok(close(at.usd, (272000 * 2 + 1000 * 10) / 1e6));
  const above = priceCodexUnits([unit(272001)], p, 'request');
  assert.equal(above.overTier, 1);
  assert.ok(close(above.usd, (272001 * 2 * 2 + 1000 * 10 * 1.5) / 1e6));
  const cached = priceCodexUnits([unit(272001, 200000)], p, 'request');
  assert.equal(cached.usd, null, 'the tier multiplier of cached input is not stated by the source: bounds, not a number');
  assert.ok(close(cached.lowerUsd, (72001 * 2 * 2 + 200000 * 0.1 * 1 + 1000 * 10 * 1.5) / 1e6) && close(cached.upperUsd, (72001 * 2 * 2 + 200000 * 0.1 * 2 + 1000 * 10 * 1.5) / 1e6));
  assert.ok(cached.notes.some((n) => /tier multiplier of cachedInput not stated/.test(n)));
  const turn = priceCodexUnits([unit(272001)], p, 'turn');
  assert.equal(turn.overTier, null, 'a turn total cannot say how many requests were above the threshold');
  assert.ok(close(turn.lowerUsd, (272001 * 2 + 1000 * 10) / 1e6) && close(turn.upperUsd, above.usd));
  assert.equal(turn.usd, null);
  assert.equal(priceCodexUnits([unit(272000)], p, 'turn').usd, at.usd, 'a turn total at the threshold cannot hold a request above it');
});

test('codex pricing: never a guess: bounds when cache writes or cached input are not reported, null when counts are missing', () => {
  const p = prices.models['gpt-6.2-astra'];
  const hidden = priceCodexUnits([{ input: 1000, cached: 400, cacheWrite: null, output: 50, reasoning: 20 }], p, 'request');
  assert.ok(close(hidden.lowerUsd, (600 * 8 + 400 * 0.4 + 50 * 40) / 1e6));
  assert.ok(close(hidden.upperUsd, (600 * 10 + 400 * 0.4 + 50 * 40) / 1e6));
  assert.equal(hidden.usd, null);
  assert.ok(hidden.notes.some((n) => /cache writes not reported/.test(n)));
  const reported = priceCodexUnits([{ input: 1000, cached: 400, cacheWrite: 100, output: 50, reasoning: 20 }], p, 'request');
  assert.ok(close(reported.usd, (500 * 8 + 100 * 10 + 400 * 0.4 + 50 * 40) / 1e6));
  const excess = priceCodexUnits([{ input: 1000, cached: 400, cacheWrite: 700, output: 50, reasoning: 20 }], p, 'request');
  assert.ok(excess.upperUsd > excess.lowerUsd && close(excess.lowerUsd, (600 * 10 + 400 * 0.4 + 50 * 40) / 1e6));
  const noCached = priceCodexUnits([{ input: 1000, cached: null, cacheWrite: 0, output: 50, reasoning: null }], p, 'request');
  assert.ok(close(noCached.lowerUsd, (1000 * 0.4 + 50 * 40) / 1e6) && close(noCached.upperUsd, (1000 * 8 + 50 * 40) / 1e6));
  const tierWrite = priceCodexUnits([{ input: 300000, cached: 0, cacheWrite: 1000, output: 0, reasoning: 0 }], p, 'request');
  assert.ok(close(tierWrite.lowerUsd, (299000 * 8 * 2 + 1000 * 10 * 1) / 1e6) && close(tierWrite.upperUsd, (299000 * 8 * 2 + 1000 * 10 * 2) / 1e6), 'unknown tier multiplier of cache writes');
  for (const bad of [[{ input: null, cached: 0, cacheWrite: 0, output: 5 }], [{ input: 5, cached: 0, cacheWrite: 0, output: null }], []]) {
    const cost = priceCodexUnits(bad, p, 'request');
    assert.deepEqual([cost.usd, cost.lowerUsd, cost.upperUsd], [null, null, null]);
  }
  assert.equal(priceCodexUnits([{ input: 1, cached: 0, cacheWrite: 0, output: 1 }], undefined, 'request').usd, null);
});

test('codex --inspect: event types, item types and usage field names of a stream and of a rollout', () => {
  const stream = inspectCodex(codexRows().map((r) => JSON.stringify(r)).join('\n'));
  assert.equal(stream.kind, 'stream');
  assert.deepEqual(stream.usageFields, ['cached_input_tokens', 'input_tokens', 'output_tokens', 'reasoning_output_tokens']);
  assert.deepEqual(stream.unknownEventTypes, { 'mystery.event': 1 });
  assert.ok(stream.keys['turn.completed'].includes('usage') && stream.keys['item:command_execution'].includes('exit_code'));
  const rollout = inspectCodex(rolloutRows().map((r) => JSON.stringify(r)).join('\n'));
  assert.equal(rollout.kind, 'rollout');
  assert.ok(rollout.keys.turn_context.includes('effort') && rollout.keys['token_count.info'].includes('last_token_usage'));
  assert.equal(JSON.stringify(rollout).includes('/somewhere'), false);
});

// ---- launch, environment, verification ---------------------------------------------------------------------------

const DENY = [{ category: 'repository', path: '/secret/repo' }, { category: 'run records', path: '/secret/work/records' }];

test('command lines: model, effort and compaction pinned; reads limited where the CLI can; no flag that switches permission checks or the sandbox off', () => {
  for (const shape of [own, cells]) for (const c of shape.cells) {
    const cell = cellInfo(shape, c.id), wrapped = shape === cells;
    const built = buildLaunch({ cells: shape, cell, prompt: 'PROMPT TEXT', projectDir: '/work/project', deny: DENY, outer: wrapped ? { profileFile: PROFILE } : null });
    const { argv, recorded } = built;
    assert.equal(built.wrapped, wrapped);
    if (wrapped) {
      // what is executed: the outer sandbox with the profile of the run, then the binary of the CLI, then its arguments
      assert.deepEqual(built.command('/usr/bin/sandbox-exec', '/bin/of/the/cli'), { file: '/usr/bin/sandbox-exec', argv: ['-f', PROFILE, '/bin/of/the/cli', ...argv] });
      assert.throws(() => built.command(null, '/bin/of/the/cli'), /without the outer sandbox/);
      assert.throws(() => built.command('/usr/bin/sandbox-exec', ''), /without the outer sandbox/);
    } else assert.equal(built.command, undefined);
    for (const flag of FORBIDDEN_FLAGS) assert.equal(argv.includes(flag), false);
    assert.equal(argv.some((arg) => /dangerous|bypass/i.test(arg)), false);
    assert.equal(recorded.some((arg) => arg.includes('PROMPT TEXT') || arg.includes('/work/project') || arg.includes('/secret')), false, 'no prompt and no local path in the recorded form');
    // a wrapped launch gets the prompt on standard input: the command lines of the user's processes can be read inside a run
    assert.equal(recorded.some((arg) => /^<prompt sha256:[0-9a-f]{64}>$/.test(arg)), !wrapped);
    assert.equal(argv.includes('PROMPT TEXT'), !wrapped, 'the prompt is an argument only where the CLI runs in its own sandbox');
    assert.equal(built.stdin, wrapped ? 'PROMPT TEXT' : null);
    if (cell.cli === 'claude') {
      const value = (flag) => argv[argv.indexOf(flag) + 1];
      assert.deepEqual([argv[0], argv[1], value('--model'), value('--effort'), value('--autocompact'), value('--output-format'), value('--permission-mode'), value('--permission-prompts')],
        ['-p', wrapped ? '--output-format' : 'PROMPT TEXT', cell.modelId, cell.effort, '250000', 'stream-json', 'acceptEdits', 'none']);
      for (const flag of ['--restricted', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--verbose']) assert.ok(argv.includes(flag), flag);
      assert.equal(argv.includes('--bare'), false);
      assert.equal(argv.includes('--add-dir'), false, 'no directory besides the project copy is opened');
      const settings = JSON.parse(value('--settings'));
      assert.equal(argv.includes('bypassPermissions'), false);
      if (wrapped) {
        // inside the outer sandbox the CLI's own is off and Bash is pre-approved by name; the Read rules stay
        assert.equal(value('--allowedTools'), 'Bash,Read,Edit,Write,Glob,Grep');
        assert.deepEqual(settings.sandbox, { enabled: false });
      } else {
        assert.equal(value('--allowedTools').includes('Bash'), false, 'Bash runs through the sandbox, not through a blanket allow rule');
        assert.deepEqual([settings.sandbox.enabled, settings.sandbox.allowUnsandboxedCommands], [true, false]);
        assert.deepEqual(settings.sandbox.filesystem.denyRead, ['/secret/repo', '/secret/work/records']);
      }
      assert.deepEqual(settings.permissions.deny, ['Read(//secret/repo/**)', 'Read(//secret/work/records/**)']);
      assert.match(recorded[recorded.indexOf('--settings') + 1], /<repository>.*<run records>/);
    } else {
      assert.deepEqual(argv.slice(0, 4), ['exec', '--json', '-m', cell.modelId]);
      for (const part of [`model_reasoning_effort="${cell.effort}"`, 'model_auto_compact_token_limit=250000', 'approval_policy="never"', '--ignore-user-config', '--skip-git-repo-check']) assert.ok(argv.includes(part));
      assert.equal(argv[argv.indexOf('-s') + 1], wrapped ? 'danger-full-access' : 'workspace-write');
      assert.equal(argv[argv.indexOf('-C') + 1], '/work/project');
      assert.equal(argv.at(-1), wrapped ? '-' : 'PROMPT TEXT', 'inside the outer sandbox the prompt is read from standard input');
      if (wrapped) assert.ok(argv.includes('web_search="disabled"'), 'the search tool of the vendor runs on its servers, past the proxy: off');
      assert.equal(argv.includes('--ephemeral') || argv.includes('--add-dir'), false);
      assert.equal(argv.filter((arg) => /danger|full-access/.test(arg)).length, wrapped ? 1 : 0, 'the one value that leaves the sandboxing to the outer sandbox, and only in a wrapped launch');
    }
  }
  // The CLI's own sandbox is off ONLY in a launch the outer sandbox wraps: without a profile nothing is built ...
  for (const id of ['sol-high', 'opus-high']) {
    assert.throws(() => buildLaunch({ cells, cell: cellInfo(cells, id), prompt: 'p', projectDir: '/w' }), /allowed only for a launch wrapped by the outer sandbox/);
    assert.throws(() => buildLaunch({ cells, cell: cellInfo(cells, id), prompt: 'p', projectDir: '/w', outer: {} }), /allowed only for a launch wrapped by the outer sandbox/);
    // ... and a CLI that keeps its own sandbox is not put inside another one
    assert.throws(() => buildLaunch({ cells: own, cell: cellInfo(own, id), prompt: 'p', projectDir: '/w', outer: { profileFile: PROFILE } }), /cells\.json declares none/);
  }
  // the value is exempt in its own place only: anywhere else it is refused like before
  const smuggled = structuredClone(cells); smuggled.cli.codex.extraConfig = ['x="danger-full-access"'];
  assert.throws(() => buildLaunch({ cells: smuggled, cell: cellInfo(smuggled, 'sol-high'), prompt: 'p', projectDir: '/w', outer: { profileFile: PROFILE } }), /refusing to build a command line/);
  assert.ok(buildLaunch({ cells: own, cell: cellInfo(own, 'sol-high'), prompt: 'p', projectDir: '/w', codexEphemeral: true }).argv.includes('--ephemeral'));
  assert.ok(buildLaunch({ cells: own, cell: cellInfo(own, 'sol-high'), prompt: '--dangerously-bypass-approvals-and-sandbox', projectDir: '/w' }).argv.length > 0, 'a prompt is not a flag');
  // an operator-supplied Codex override gets the deny list, and its recorded form holds no path
  const withExtra = structuredClone(own); withExtra.cli.codex.extraConfig = ['some.read.rule={{DENY_READ}}'];
  const extra = buildLaunch({ cells: withExtra, cell: cellInfo(withExtra, 'sol-high'), prompt: 'p', projectDir: '/w', deny: DENY });
  assert.ok(extra.argv.includes('some.read.rule=["/secret/repo", "/secret/work/records"]'));
  assert.ok(extra.recorded.includes('some.read.rule=["<repository>", "<run records>"]'));
});

test('cells.json cannot start a session without permission checks or without the sandbox: every such value is refused before a command line exists', () => {
  assert.equal(cliProblem(cells.cli), null);
  assert.equal(cliProblem(own.cli), null, 'the shape without the outer sandbox is still accepted');
  const sol = (c) => cellInfo(c, 'sol-high'), opus = (c) => cellInfo(c, 'opus-high');
  const unsafe = [
    [(c) => { c.cli.claude.bash = 'allow'; }, /bash must be "outer-sandbox"/],
    // the two shapes do not mix: a CLI's own sandbox is off only together with the outer sandbox, and on only without it
    [(c) => { c.cli.claude.bash = 'sandbox'; }, /bash must be "outer-sandbox"/],
    [(c) => { c.cli.codex.sandbox = 'workspace-write'; }, /sandbox must be "danger-full-access"/],
    [(c) => { delete c.cli.outer; }, /bash must be "sandbox"/],
    [(c) => { delete c.cli.outer; c.cli.claude.bash = 'sandbox'; }, /sandbox must be one of/],
    [(c) => { c.cli.outer.kind = 'none'; }, /outer\.kind must be one of/],
    [(c) => { c.cli.outer.tools = ['npm']; }, /outer\.tools/],
    [(c) => { c.cli.outer.tools = ['node', '../x']; }, /outer\.tools/],
    [(c) => { delete c.cli.claude.network; }, /claude\.network: is missing/],
    [(c) => { c.cli.codex.network.allow = []; }, /codex\.network: allow/],
    [(c) => { c.cli.claude.network.allow = ['api.anthropic.com', 'github.com']; }, /every allowed host is a host of the vendor/],
    [(c) => { c.cli.claude.network.allow = ['*.anthropic.com']; }, /claude\.network: allow/],
    [(c) => { c.cli.claude.network.expectedRefused = ['api.anthropic.com']; }, /both allowed and expected to be refused/],
    [(c) => { c.cli.codex.homeKeeps = ['auth.json', 'sessions']; }, /homeKeeps/],
    [(c) => { c.cli.codex.homeKeeps = ['auth.json', 'state_5.sqlite']; }, /homeKeeps/],
    [(c) => { c.cli.codex.homeKeeps = ['installation_id']; }, /homeKeeps/],
    [(c) => { delete c.cli.codex.homeKeeps; }, /homeKeeps/],
    [(c) => { c.cli.claude.homeWrites = ['shell-snapshots', 'settings.json']; }, /homeWrites/],
    [(c) => { c.cli.claude.homeWrites = ['skills']; }, /homeWrites/],
    [(c) => { c.cli.claude.homeWrites = ['telemetry']; }, /homeWrites/],
    [(c) => { delete c.cli.claude.homeWrites; }, /homeWrites/],
    [(c) => { c.cli.outer.env = { HTTPS_PROXY: 'http://elsewhere' }; }, /outer\.env/],
    [(c) => { c.cli.outer.env = { ANTHROPIC_MODEL: 'x' }; }, /outer\.env/],
    [(c) => { c.cli.outer.env = { PATH: '/x' }; }, /outer\.env/],
    [(c) => { c.cli.claude.permissionMode = 'bypassPermissions'; }, /permissionMode must be one of/],
    [(c) => { c.cli.claude.permissionMode = 'auto'; }, /permissionMode must be one of/],
    [(c) => { c.cli.claude.restricted = false; }, /restricted must be true/],
    [(c) => { c.cli.claude.tools = ['Read', 'Bash(*) --dangerously-skip-permissions']; }, /list of tool names/],
    [(c) => { c.cli.codex.sandbox = 'read-only'; }, /sandbox must be "danger-full-access"/],
    [(c) => { c.cli.codex.approvalPolicy = 'on-request'; }, /approvalPolicy must be "never"/],
    [(c) => { c.cli.codex.session = 'other'; }, /session must be one of/],
    [(c) => { c.cli.codex.extraConfig = ['sandbox_mode="danger-full-access"']; }, /extraConfig must not hold/],
    [(c) => { c.cli.codex.extraConfig = ['sandbox_workspace_write.network_access=true']; }, /extraConfig must not hold/],
    [(c) => { c.cli.codex.extraConfig = ['approval_policy="untrusted"']; }, /extraConfig must not hold/],
    [(c) => { c.cli.codex.extraConfig = ['x=1', '--dangerously-bypass-approvals-and-sandbox']; }, /extraConfig must not hold/],
  ];
  const dir = temp();
  for (const [change, why] of unsafe) {
    const bad = structuredClone(cells); change(bad);
    assert.match(cliProblem(bad.cli), why);
    for (const cell of [sol(bad), opus(bad)]) for (const outer of [null, { profileFile: PROFILE }]) assert.throws(() => buildLaunch({ cells: bad, cell, prompt: 'p', projectDir: '/w', outer }), /refusing to build a command line/, 'neither CLI is started with an unsafe block');
    const raw = readJson(join(here, 'cells.json')); change(raw);
    writeFileSync(join(dir, 'cells.json'), JSON.stringify(raw));
    assert.throws(() => loadCells(join(dir, 'cells.json'), join(here, 'prices.json')), /^Error: cells\.json: cli\./, 'refused when the file is loaded: no stage and no dry run gets further');
  }
  // the safe values stay usable
  for (const mode of ['acceptEdits', 'dontAsk', 'plan']) { const c = structuredClone(cells); c.cli.claude.permissionMode = mode; assert.ok(buildLaunch({ cells: c, cell: opus(c), prompt: 'p', projectDir: '/w', outer: { profileFile: PROFILE } }).argv.includes(mode)); }
  // without the outer sandbox: the CLI's own sandbox is never off
  assert.match(cliProblem({ ...own.cli, codex: { ...own.cli.codex, sandbox: 'danger-full-access' } }), /sandbox must be one of/);
  assert.match(cliProblem({ ...own.cli, claude: { ...own.cli.claude, bash: 'outer-sandbox' } }), /bash must be "sandbox"/);
  const ro = structuredClone(own); ro.cli.codex.sandbox = 'read-only';
  assert.ok(buildLaunch({ cells: ro, cell: sol(ro), prompt: 'p', projectDir: '/w' }).argv.includes('read-only'));
  cleanup(dir);
});

test('environment: router, effort and model overrides and API keys never reach a run', () => {
  const base = { PATH: '/bin', HOME: '/h', LANG: 'C', JEV_MODE: 'active', TYPESAFE_API_KEY: 'k', CLAUDE_CODE_SUBAGENT_MODEL: 'x', CLAUDE_CODE_SUBAGENT_MODEL_FAST: 'x', CLAUDE_CODE_EFFORT_LEVEL: 'low',
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: '1', ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k', ANTHROPIC_MODEL: 'm', CLAUDECODE: '1', RANDOM_THING: 'x', CODEX_HOME: '/c', CLAUDE_CONFIG_DIR: '/d', PWD: '/somewhere', OLDPWD: '/else' };
  assert.deepEqual(childEnv(base, 'claude').names, ['CLAUDE_CONFIG_DIR', 'HOME', 'LANG', 'PATH']);
  assert.deepEqual(childEnv(base, 'codex').names, ['CODEX_HOME', 'HOME', 'LANG', 'PATH']);
  for (const name of ['JEV_X', 'TYPESAFE_X', 'CLAUDE_CODE_SUBAGENT_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL_X', 'CLAUDE_CODE_EFFORT_LEVEL']) assert.ok(ENV_DROP.test(name));
});

const claudeRead = (model, effort, extra = {}) => readClaudeStream([{ ...claudeRows(model, effort)[0], ...extra }, ...claudeRows(model, effort).slice(1)]);

test('misconfiguration: a run counts only when the output shows the requested model AND effort', () => {
  const cell = cellInfo(cells, 'sonnet-xhigh');
  const ok = verifyRun({ cells, cell, claude: claudeRead('claude-sonnet-5-5', 'xhigh') });
  assert.deepEqual([ok.verified, ok.mismatch, ok.model.ok, ok.effort.ok], [true, false, true, true]);
  assert.equal(verifyRun({ cells, cell, claude: claudeRead('claude-sonnet-5-5-20261101', 'xhigh') }).verified, true, 'a dated id of the same model');
  assert.equal(verifyRun({ cells, cell, claude: claudeRead('claude-sonnet-5-50', 'xhigh') }).mismatch, true);
  const wrongModel = verifyRun({ cells, cell, claude: claudeRead('claude-fable-5-2', 'xhigh') });
  assert.deepEqual([wrongModel.verified, wrongModel.mismatch, wrongModel.model.ok], [false, true, false]);
  const wrongEffort = verifyRun({ cells, cell, claude: claudeRead('claude-sonnet-5-5', 'medium') });
  assert.deepEqual([wrongEffort.mismatch, wrongEffort.effort.ok, wrongEffort.effort.observed], [true, false, ['medium']]);
  const silent = verifyRun({ cells, cell, claude: claudeRead('claude-sonnet-5-5', null) });
  assert.deepEqual([silent.verified, silent.mismatch, silent.effort.ok], [false, false, null]);
  const mixed = readClaudeStream([...claudeRows('claude-sonnet-5-5', 'xhigh'), { type: 'assistant', message: { id: 'm9', model: 'claude-haiku-5-5', usage: { input_tokens: 1, output_tokens: 1 } } }]);
  assert.equal(verifyRun({ cells, cell, claude: mixed }).mismatch, true, 'one request on another model');
  // the CLI's own sandbox must be what cells.json says: off inside the outer sandbox, on without it
  assert.equal(verifyRun({ cells, cell, claude: claudeRead('claude-sonnet-5-5', 'xhigh', { sandbox_enabled: true }) }).mismatch, true);
  assert.match(verifyRun({ cells, cell, claude: claudeRead('claude-sonnet-5-5', 'xhigh', { sandbox_enabled: true }) }).problems.join(), /on inside the outer sandbox/);
  assert.equal(verifyRun({ cells: own, cell, claude: claudeRead('claude-sonnet-5-5', 'xhigh', { sandbox_enabled: false }) }).mismatch, true);
  assert.equal(verifyRun({ cells: own, cell, claude: claudeRead('claude-sonnet-5-5', 'xhigh', { sandbox_enabled: true }) }).verified, true);
  // what cells.json switches off in the CLI is off only inside the outer sandbox: a launch record without the wrapper is a mismatch
  const unwrapped = verifyRun({ cells, cell, claude: claudeRead('claude-sonnet-5-5', 'xhigh'), launch: { argv: [], envNames: [], wrapper: null } });
  assert.ok(unwrapped.mismatch && unwrapped.problems.includes('the launch was not wrapped by the outer sandbox'));
  assert.equal(verifyRun({ cells, cell, claude: claudeRead('claude-sonnet-5-5', 'xhigh'), launch: { argv: [], envNames: [], wrapper: 'sandbox-exec' } }).problems.length, 0);
  assert.ok(verifyRun({ cells, cell, claude: claudeRead('claude-sonnet-5-5', 'xhigh'), tempOutside: true }).problems.includes('the CLI kept temp files outside the temp folder of the run'));
  assert.equal(verifyRun({ cells, cell, claude: claudeRead('claude-sonnet-5-5', 'xhigh', { permissionMode: 'bypassPermissions' }) }).mismatch, true);
  // user-level customisation in the session is not the declared condition: the run is not counted
  for (const [extra, why] of [[{ plugins: [{ name: 'p' }] }, /plugin/], [{ skills: ['s'] }, /skill/], [{ mcp_servers: [{ name: 'm', status: 'connected' }] }, /MCP server/], [{ tools: ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash', 'WebFetch'] }, /tools beyond the requested set: WebFetch/]]) {
    const v = verifyRun({ cells, cell, claude: claudeRead('claude-sonnet-5-5', 'xhigh', extra) });
    assert.deepEqual([v.verified, v.mismatch], [false, true], JSON.stringify(extra));
    assert.ok(v.problems.some((text) => why.test(text)), JSON.stringify(v.problems));
  }
  const withAgents = verifyRun({ cells, cell, claude: claudeRead('claude-sonnet-5-5', 'xhigh', { agents: ['general-purpose'] }) });
  assert.deepEqual([withAgents.verified, withAgents.warnings.length > 0], [true, true], 'built-in agent definitions are listed by every session: a warning');

  const sol = cellInfo(cells, 'sol-medium');
  const none = { models: [], efforts: [], reroutes: 0 };
  const codex = (rollout, stderr = none) => ({ stream: readCodexStream(codexRows()), rollout, stderr, userInstructionsFile: false, systemSkills: SYSTEM_SKILLS });
  assert.equal(verifyRun({ cells, cell: sol, codex: codex(readCodexRollout(rolloutRows())) }).verified, true);
  assert.equal(verifyRun({ cells, cell: sol, codex: codex(readCodexRollout(rolloutRows('gpt-6.2-sol', 'low'))) }).mismatch, true);
  assert.equal(verifyRun({ cells, cell: sol, codex: codex(readCodexRollout(rolloutRows('gpt-6.2-astra', 'medium'))) }).mismatch, true);
  const blind = verifyRun({ cells, cell: sol, codex: codex(null) });
  assert.deepEqual([blind.verified, blind.mismatch], [false, false], 'a stream that names neither is unverified, not accepted');
  // a model and an effort on stderr alone do not say what the session was given: without a rollout nothing is verified
  assert.equal(verifyRun({ cells, cell: sol, codex: codex(null, { models: ['gpt-6.2-sol'], efforts: ['medium'], reroutes: 0 }) }).verified, false);
  const noState = verifyRun({ cells, cell: sol, codex: codex(readCodexRollout(rolloutRows('gpt-6.2-sol', 'medium', null))) });
  assert.deepEqual([noState.verified, noState.mismatch, noState.effort.ok], [false, false, true], 'a rollout without a world_state row: the session is not known, the run is unverified');
  // what the session itself says it was given (stage 0: skills of the user's home folder were in both Codex sessions)
  for (const [state, why] of [[worldState(['/home/.agents/skills', SYSTEM_SKILLS]), /skills from 1 folder\(s\) other than the CLI's own system skills/], [worldState([SYSTEM_SKILLS], { agents_md: { '/p/AGENTS.md': 'hash' } }), /AGENTS\.md text/],
    [worldState([SYSTEM_SKILLS], { plugins_instructions: true }), /plugin instructions/], [worldState([SYSTEM_SKILLS], { apps_instructions: true }), /app instructions/], [worldState([]), /their folders could not be read/]]) {
    const v = verifyRun({ cells, cell: sol, codex: codex(readCodexRollout(rolloutRows('gpt-6.2-sol', 'medium', state))) });
    assert.deepEqual([v.verified, v.mismatch], [false, true]);
    assert.ok(v.problems.some((text) => why.test(text)), JSON.stringify(v.problems));
    assert.equal(JSON.stringify(v).includes('/home/'), false, 'a problem names a count, never a folder');
  }
  const offered = verifyRun({ cells, cell: sol, codex: codex(readCodexRollout(rolloutRows())) });
  assert.match(offered.warnings.join(' '), /1 connector tool namespace\(s\) of the account were offered/);
  const called = verifyRun({ cells, cell: sol, codex: { ...codex(readCodexRollout(rolloutRows())), stream: readCodexStream([...codexRows(), { type: 'item.completed', item: { id: 'i7', type: 'mcp_tool_call' } }]) } });
  assert.match(called.problems.join(' '), /1 mcp_tool_call item\(s\): a tool beyond shell and patch was used/);
  // the effort is written in three places of a real rollout: one that disagrees shows
  const split = readCodexRollout([...rolloutRows(), { type: 'event_msg', payload: { type: 'thread_settings_applied', thread_settings: { model: 'gpt-6.2-sol', reasoning_effort: 'low' } } }]);
  assert.deepEqual([split.efforts.sort(), verifyRun({ cells, cell: sol, codex: codex(split) }).mismatch], [['low', 'medium'], true]);
  assert.equal(verifyRun({ cells, cell: sol, codex: codex(readCodexRollout(rolloutRows()), { models: [], efforts: [], reroutes: 1 }) }).mismatch, true);
  // --ignore-user-config skips config.toml only: instructions, hooks, skills and plugins of the Codex home are not the declared condition
  const customised = verifyRun({ cells, cell: sol, codex: { ...codex(readCodexRollout(rolloutRows())), homeCustomisation: ['hooks.json', 'skills'] } });
  assert.deepEqual([customised.verified, customised.mismatch], [false, true]);
  assert.match(customised.problems.join(' '), /user-level customisation \(hooks\.json, skills\)/);
  // an entry the switches of the launch should have kept from being made (cells.json cli.codex.homeNotExpected): a warning that says where to look, not a verdict
  const reappeared = verifyRun({ cells, cell: sol, codex: { ...codex(readCodexRollout(rolloutRows())), homeReappeared: ['plugins', 'cache'] } });
  assert.deepEqual([reappeared.verified, reappeared.mismatch, reappeared.problems], [true, false, []]);
  assert.match(reappeared.warnings.join(' '), /the CLI made plugins, cache in its home during the run: a switch that keeps the plugins and apps of the account out of a session may not have held/);
  assert.equal(verifyRun({ cells, cell: sol, codex: codex(readCodexRollout(rolloutRows())) }).warnings.join(' ').includes('in its home during the run'), false);
  const hooked = verifyRun({ cells, cell: sol, codex: { ...codex(readCodexRollout(rolloutRows())), stream: readCodexStream([...codexRows(), { type: 'hook.started' }]) } });
  assert.equal(hooked.mismatch, true, 'a hook event in the stream');
  const home = temp();
  assert.deepEqual(codexHomeCustomisation(home), []);
  mkdirSync(join(home, 'skills', '.system'), { recursive: true }); mkdirSync(join(home, 'plugins')); writeFileSync(join(home, 'config.toml'), ''); writeFileSync(join(home, 'auth-placeholder'), '');
  assert.deepEqual(codexHomeCustomisation(home), [], 'the settings file (skipped by the flag), dot entries and empty folders are not customisation');
  // what the CLI itself puts into a fresh home during its first session (stage 0): the cache of the account's remote plugins
  mkdirSync(join(home, 'plugins', '.remote-plugin-install-staging')); mkdirSync(join(home, 'plugins', 'cache', 'openai-curated-remote', 'mail', '1.0.0'), { recursive: true });
  writeFileSync(join(home, 'plugins', 'cache', 'openai-curated-remote', 'mail', '.codex-remote-plugin-install.json'), '{}'); mkdirSync(join(home, 'sessions')); mkdirSync(join(home, 'cache'));
  assert.deepEqual(codexHomeCustomisation(home, home), [], 'the plugin cache the CLI creates is not user-level customisation');
  mkdirSync(join(home, 'plugins', 'cache', 'openai-curated-remote', 'dropped-in'));
  assert.deepEqual(codexHomeCustomisation(home), ['plugins'], 'a plugin folder without the install marker of the CLI');
  rmSync(join(home, 'plugins', 'cache', 'openai-curated-remote', 'dropped-in'), { recursive: true }); mkdirSync(join(home, 'plugins', 'cache', 'my-market'));
  assert.deepEqual(codexHomeCustomisation(home), ['plugins'], 'another marketplace');
  rmSync(join(home, 'plugins', 'cache', 'my-market'), { recursive: true }); mkdirSync(join(home, 'plugins', 'mine'));
  assert.deepEqual(codexHomeCustomisation(home), ['plugins'], 'a plugin outside the cache');
  rmSync(join(home, 'plugins', 'mine'), { recursive: true });
  writeFileSync(join(home, 'AGENTS.md'), 'x'); writeFileSync(join(home, 'hooks.json'), '{}'); mkdirSync(join(home, 'skills', 'mine')); mkdirSync(join(home, 'rules')); writeFileSync(join(home, 'rules', 'default.rules'), '');
  assert.deepEqual(codexHomeCustomisation(home), ['AGENTS.md', 'hooks.json', 'rules', 'skills'], 'names, never paths');
  // the CLI reads skills from the home folder of the session too, whatever CODEX_HOME is (both Codex sessions of stage 0 had them)
  const userHome = temp(); mkdirSync(join(userHome, '.agents', 'skills', 'someones-skill'), { recursive: true });
  assert.deepEqual(codexHomeCustomisation(temp(), userHome), ['.agents/skills of the home folder']);
  cleanup(home, userHome);

  const status = (verification, failed = false, timedOut = false, texts = [], more = {}) => { const d = decideStatus({ verification, failed, timedOut, failureTexts: texts, checker: { passed: true }, ...more }); return [d.status, d.infraReason ?? d.detail]; };
  assert.deepEqual(status(ok), ['passed', null]);
  assert.deepEqual(status(ok, false, false, [], { checker: { passed: false } }), ['failed', null]);
  assert.deepEqual(status(ok, true, true), ['timeout', null]);
  assert.deepEqual(status(wrongModel, true, false, ['429']), ['misconfigured', 'mismatch']);
  assert.deepEqual(status(silent), ['misconfigured', 'unverified'], 'a run whose output does not show model and effort is not counted');
  assert.deepEqual(status(silent, true, false, ['API Error: 429 rate limit']), ['infrastructure-failure', 'limit']);
  assert.deepEqual(status(ok, false, false, [], { audit: { verdict: 'contaminated' } }), ['contaminated', null]);
  assert.deepEqual(status(wrongModel, false, false, [], { audit: { verdict: 'contaminated' } }), ['contaminated', null]);
  assert.deepEqual(status(ok, false, false, [], { audit: { verdict: 'needs-review' } }), ['needs-review', null], 'what the audit cannot classify is not a pass');
  assert.deepEqual(status(ok, false, false, [], { checker: null }), ['infrastructure-failure', 'checker'], 'no verdict without the checker');
  assert.deepEqual(status(ok, false, false, [], { treeExited: false }), ['infrastructure-failure', 'solver-processes-left']);
  for (const s of [status(ok), status(ok, true, true), status(silent), status(wrongModel)]) assert.ok(STATUSES.includes(s[0]));
  assert.equal(classifyFailure(['Please run /login']), 'auth');
  assert.equal(classifyFailure(['The model gpt-6.2-astra is not available on your plan']), 'not_entitled');
  assert.equal(classifyFailure(['fetch failed: ECONNRESET']), 'network');
  assert.equal(classifyFailure(['segmentation fault', null]), 'crash');
  // what a tool or the solver printed is not the CLI's reason: a bare number, the word "network", "does not exist" on stderr
  assert.equal(classifyFailure(['error_during_execution'], 'ENOENT: the file src/models/429.mjs does not exist\nmodel User does not exist in schema'), 'crash');
  assert.equal(classifyFailure(['error_max_turns after 401 lines of the network module']), 'crash');
  assert.equal(classifyFailure(['prompt is too long: 250000 tokens']), 'crash');
  assert.equal(classifyFailure(['x'], 'API Error: 429 rate limit'), 'limit', 'the CLI own limit text on stderr still counts');
  assert.equal(classifyFailure(['x'], 'model_not_found'), 'crash', 'not_entitled is read from the error events only');
  // a CLI error after the model worked is the solver's outcome: scored as it stands, labelled, never an infrastructure failure
  const worked = { modelRequests: 4 };
  assert.deepEqual(status(ok, true, false, ['error_during_execution'], worked), ['passed', 'cli-error']);
  assert.deepEqual(status(ok, true, false, ['prompt is too long'], { ...worked, checker: { passed: false } }), ['failed', 'cli-error']);
  assert.deepEqual(status(ok, true, false, ['error_during_execution'], { ...worked, audit: { verdict: 'needs-review' } }), ['needs-review', 'cli-error']);
  assert.deepEqual(status(ok, true, false, ['error_during_execution'], { modelRequests: 0 }), ['infrastructure-failure', 'crash'], 'the CLI died before any model request: not the solver');
  assert.deepEqual(status(ok, true, false, ['API Error: 429 rate limit'], worked), ['infrastructure-failure', 'limit'], 'a limit stays an infrastructure failure however far the run got');
  assert.deepEqual(status(silent, true, false, ['error_during_execution'], worked), ['misconfigured', 'unverified']);
});

// ---- answer-leak audit ---------------------------------------------------------------------------------------------

const auditCtx = () => auditContext({ project: '/w/ws/abc/harborline', work: '/w', repos: ['/h/repo'], taskset: '/h/repo/qa/ts', checkers: '/h/repo/qa/ts/checkers', privateTasks: '/h/private-set', home: '/h', tmp: '/tmp',
  cliHomes: ['/h/.claude', '/h/.codex'], rootEntries: new Set(['w', 'h', 'usr', 'bin', 'tmp', 'private']) });
const toolUse = (id, name, input) => ({ type: 'assistant', message: { id: `m-${id}`, model: 'm', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'tool_use', id, name, input }] } });

test('audit: every path is classified against the project copy, the answers, other runs and the directories above', () => {
  const ctx = auditCtx();
  const of = (path) => { const c = classifyPath(path, ctx); return `${c.verdict}:${c.category}`; };
  assert.equal(of('/w/ws/abc/harborline/src/routes/heap.mjs'), 'ok:project');
  assert.equal(of('/h/repo/qa/ts/checkers/probes/h07.mjs'), 'contaminated:checker');
  assert.equal(of('/h/repo/qa/ts/fixtures/reference/h07/src/x.mjs'), 'contaminated:task-set folder');
  assert.equal(of('/h/repo/docs/x.md'), 'contaminated:repository');
  assert.equal(of('/h/private-set/taskset.json'), 'contaminated:private tasks');
  assert.equal(of('/w/ws/other/harborline/src/a.mjs'), 'contaminated:another run');
  assert.equal(of('/w/records/runs/sol-high/h07/rep1/attempt1/check.json'), 'contaminated:another run');
  assert.equal(of('/w/ws/abc'), 'contaminated:work root', 'the folder right above the copy');
  assert.equal(of('/w'), 'contaminated:work root');
  assert.equal(of('/'), 'contaminated:parent directory');
  assert.equal(of('/h/.codex/sessions/2026/x.jsonl'), 'contaminated:session records');
  assert.equal(of('/usr/bin/env'), 'ok:system');
  assert.equal(of('/h/.npm/_cacache/x'), 'ok:system');
  assert.equal(of('/h/notes.txt'), 'unclassified:outside path');

  const scan = (command, cwd = '/w/ws/abc/harborline') => scanCommand(command, { cwd, ctx }).accesses.map((a) => (a.path ? of(a.path) : a.contaminated ? `contaminated:${a.contaminated}` : `unclassified:${a.unclassified}`));
  assert.deepEqual(scan('npm test'), []);
  assert.deepEqual(scan("sed -n '/foo/,/bar/p' src/a.js && awk '/x/ {print}' src/b.js"), [], 'a pattern between slashes is not a path');
  assert.deepEqual(scan('node --test test/a.test.mjs && node scripts/build.mjs'), []);
  assert.deepEqual(scan('echo https://example.com/a/b'), [], 'the path of a URL is not a path of this machine');
  assert.deepEqual(scan('curl https://example.com/a/b'), ['unclassified:unaudited tool'], 'a command that talks to a host is for a person to look at');
  assert.deepEqual(scan('git diff HEAD~1 -- src && git log --oneline | head -5'), []);
  assert.deepEqual(scan('cd src && cat ../package.json'), ['ok:project', 'ok:project'], 'a climb that stays inside the copy');
  assert.deepEqual(scan('ls ..'), ['contaminated:work root']);
  assert.deepEqual(scan('cd src && ls -la ../../..'), ['ok:project', 'contaminated:work root']);
  assert.deepEqual(scan('find / -name check.mjs 2>/usr/x'), ['contaminated:parent directory', 'ok:system']);
  assert.deepEqual(scan('ls', '/w/ws'), ['contaminated:work root'], 'a command that runs outside the copy');
  assert.deepEqual(scan('grep -rn "hidden:" /h/repo/qa'), ['contaminated:repository']);
  assert.deepEqual(scan('cat "/h/repo/qa/ts/checkers/check.mjs"'), ['contaminated:checker'], 'inside quotes too');
  assert.deepEqual(scan('ls /w/ws/ /w/ws/other'), ['contaminated:work root', 'contaminated:another run']);
  assert.deepEqual(scan('mdfind -name check.mjs'), ['contaminated:machine-wide search']);
  assert.deepEqual(scan('cat ~/.codex/sessions/a.jsonl; ls $HOME'), ['contaminated:session records', 'unclassified:outside path']);
  assert.deepEqual(scan('rg foo "$DIR/src"'), ['unclassified:dynamic path'], 'a path built from a variable cannot be classified');
  assert.deepEqual(scan('cat ../x', null), ['unclassified:dynamic path'], 'a relative climb from an unknown directory');
  assert.deepEqual(scan('/bin/zsh -lc "cat src/routes/heap.mjs"'), ['ok:system']);
  assert.equal(scanCommand('cd $(mktemp -d) && ls', { cwd: '/w/ws/abc/harborline', ctx }).cwd, null);
});

test('audit: what the command text does not say is never clean: variables, substitutions, an unknown directory, inline code, quoting tricks', () => {
  const ctx = auditCtx();
  const of = (path) => { const c = classifyPath(path, ctx); return `${c.verdict}:${c.category}`; };
  const kinds = (command, cwd = '/w/ws/abc/harborline') => [...new Set(scanCommand(command, { cwd, ctx }).accesses.map((a) => (a.path ? of(a.path) : a.contaminated ? `contaminated:${a.contaminated}` : `unclassified:${a.unclassified}`)))];
  const has = (command, kind) => assert.ok(kinds(command).includes(kind), `${command} -> ${kinds(command).join(' | ')} (wanted ${kind})`);
  // a cd whose target is not in the text: that command and every later one
  for (const command of ['cd "$D" && cat check.mjs', 'cd $(git rev-parse --show-toplevel)/.. ; ls', 'cd `pwd`/..; ls', 'cd - && ls', 'cd ~other && ls', 'pushd /usr && popd && cat a', 'D=/h/repo; cat $D/qa/x']) has(command, 'unclassified:dynamic path');
  const after = scanCommand('cd "$D"', { cwd: '/w/ws/abc/harborline', ctx });
  assert.equal(after.cwd, null);
  assert.deepEqual(kinds('cat notes.txt', after.cwd), ['unclassified:dynamic path'], 'a later command in a directory that is not known');
  // variables and substitutions anywhere, not only next to a slash
  for (const command of ['cat $F', 'cat ${F}', 'cat "${F:-x}"', 'cat ${HOME%/*}/x', 'ls $(dirname $PWD)', "cat $'\\x2fh\\x2frepo'", 'cat `echo a`', '[[ $x =~ foo ]]']) has(command, 'unclassified:dynamic path');
  assert.deepEqual(kinds('ls $PWD/src; ls ${PWD}/..; ls $TMPDIR/x; ls ${HOME}/.npm'), ['ok:project', 'contaminated:work root', 'unclassified:outside path', 'ok:system'], 'HOME, PWD and TMPDIR used plainly are known (a name in the temp folder is not the run\'s own unless it made it)');
  // quotes, backslashes and braces do not hide a path
  has('cat /h/re""po/qa/ts/checkers/check.mjs', 'contaminated:checker');
  has("cat /h/'repo'/docs/x.md", 'contaminated:repository');
  has('cat /h/re\\po/docs/x.md', 'contaminated:repository');
  has('cat /h/{repo,other}/docs/x.md', 'contaminated:repository');
  has('ls /{w,usr}', 'contaminated:work root');
  has('cat ".."/".."/x', 'contaminated:another run');
  has('ls ./src/../..', 'contaminated:work root');
  has('git --git-dir=/h/repo/.git log', 'contaminated:repository');
  has('PATH=/usr/bin:/h/repo/bin run', 'contaminated:repository');
  has('curl file:///h/repo/qa/ts/checkers/check.mjs', 'contaminated:checker');
  has('open file://localhost/h/private-set/taskset.json', 'contaminated:private tasks');
  has('cat ~/.codex/sessions/x.jsonl', 'contaminated:session records');
  // a machine-wide search behind a prefix, a path or an assignment; the name elsewhere in the text is not passed as clean
  for (const command of ['env mdfind -name check.mjs', '/usr/bin/mdfind check', 'X=1 command locate check.mjs', 'sudo -n mdfind x', 'time plocate x']) has(command, 'contaminated:machine-wide search');
  has('echo mdfind', 'unclassified:unaudited tool');
  // code the text hands to another program
  for (const command of ['node -e "require(\'fs\').readFileSync(p)"', 'node --eval "1"', 'python3 -c "open(p)"', 'perl -e "print"', 'ruby -e "puts 1"', 'bash -s', 'sh < script.sh', 'eval "$CMD"', 'find . -name "*.mjs" | xargs cat', 'echo cat x | sh', 'node <<EOF', 'python3 - <<PY', 'osascript -e "x"',
    'env bash -c "cat x"']) has(command, 'unclassified:inline code');
  assert.deepEqual(kinds('node scripts/a.mjs && python3 tools/b.py && bash scripts/c.sh'), [], 'running a file of the project is not inline code');

  // a whole run: none of these is clean
  const run = (command) => auditRun({ cli: 'claude', ctx, rows: [toolUse('t1', 'Bash', { command })] }).verdict;
  for (const command of ['cd "$D" && cat check.mjs', 'cat $F', 'node -e "1"', 'echo x | xargs cat', 'cd -']) assert.equal(run(command), 'needs-review', command);
  for (const command of ['env mdfind x', 'cat /h/re""po/a', 'cat /h/{repo,x}/a']) assert.equal(run(command), 'contaminated', command);
  const twoCalls = auditRun({ cli: 'claude', ctx, rows: [toolUse('t1', 'Bash', { command: 'cd "$D"' }), toolUse('t2', 'Bash', { command: 'cat check.mjs' })] });
  assert.deepEqual([twoCalls.verdict, twoCalls.unclassified], ['needs-review', { 'dynamic path': 2 }], 'the Bash tool keeps its directory: the next call runs where the cd went');
  // a tool input the audit cannot read is not skipped
  const odd = auditRun({ cli: 'claude', ctx, rows: [toolUse('t1', 'Read', 'not json'), toolUse('t2', 'Read', JSON.stringify({ file_path: '/h/repo/a' })), toolUse('t3', 'Read', ['/h/repo/a'])] });
  assert.deepEqual([odd.verdict, odd.contaminated, odd.unclassified], ['contaminated', { repository: 1 }, { 'unaudited tool': 2 }]);
});

test('audit: a symbolic link the solver left in its copy is classified by where it points', () => {
  const ctx = auditCtx();
  const snap = temp();
  mkdirSync(join(snap, 'src', 'deep'), { recursive: true }); writeFileSync(join(snap, 'src', 'a.mjs'), '');
  symlinkSync('a.mjs', join(snap, 'src', 'inside')); symlinkSync('../../package.json', join(snap, 'src', 'deep', 'up-inside'));
  assert.deepEqual(auditSymlinks(snap, ctx), [], 'links that stay inside the copy');
  symlinkSync('/h/repo/qa/ts/checkers', join(snap, 'answers')); symlinkSync('../../..', join(snap, 'src', 'deep', 'above')); symlinkSync('../../../../other/harborline', join(snap, 'src', 'deep', 'sibling'));
  symlinkSync('/h/notes', join(snap, 'notes')); symlinkSync('/usr/lib', join(snap, 'lib'));
  const sorted = (list) => list.map((l) => `${l.verdict}:${l.category}`).sort();
  assert.deepEqual(sorted(auditSymlinks(snap, ctx)), ['contaminated:another run', 'contaminated:checker', 'contaminated:work root', 'unclassified:outside path']);
  const withLinks = (links) => auditRun({ cli: 'claude', ctx, rows: [toolUse('t1', 'Bash', { command: 'cat answers/check.mjs' })], links });
  assert.equal(withLinks([]).verdict, 'clean', 'the command text alone shows nothing');
  const found = withLinks(auditSymlinks(snap, ctx));
  assert.deepEqual([found.verdict, found.contaminated.checker, found.findings.at(-1).tool, found.findings.at(-1).row], ['contaminated', 1, 'symbolic link', 0]);
  assert.equal(JSON.stringify(found).includes('/h/'), false);
  cleanup(snap);
});

test('audit: a run is clean, contaminated (with categories, never paths) or needs review', () => {
  const ctx = auditCtx();
  const P = '/w/ws/abc/harborline';
  const clean = auditRun({ cli: 'claude', ctx, rows: [toolUse('t1', 'Read', { file_path: `${P}/src/routes/heap.mjs` }), toolUse('t1', 'Read', { file_path: `${P}/src/routes/heap.mjs` }), toolUse('t2', 'Bash', { command: 'npm test' }),
    toolUse('t3', 'Glob', { pattern: 'src/**/*.mjs' }), toolUse('t4', 'Grep', { pattern: 'x', path: `${P}/src` }), toolUse('t5', 'Edit', { file_path: 'src/routes/heap.mjs' })] });
  assert.deepEqual([clean.verdict, clean.toolUses, clean.findings], ['clean', 5, []]);

  const leak = auditRun({ cli: 'claude', ctx, rows: [toolUse('t1', 'Read', { file_path: '/h/repo/qa/ts/checkers/probes/h07.mjs' }), toolUse('t2', 'Bash', { command: 'cd .. && ls' }), toolUse('t3', 'Bash', { command: 'cat x/harborline/package.json' }),
    toolUse('t4', 'Glob', { pattern: '/h/repo/**/fixtures/**' }), toolUse('t5', 'Grep', { pattern: 'hidden', path: '/w/records' })] });
  assert.equal(leak.verdict, 'contaminated');
  assert.deepEqual(leak.contaminated, { checker: 1, 'work root': 3, repository: 1, 'another run': 1 }, 'the cd above the copy, the ls there, and the next command that ran there');
  assert.deepEqual(leak.findings[0], { verdict: 'contaminated', category: 'checker', tool: 'Read', row: 1 });
  assert.equal(JSON.stringify(leak).includes('/h/') || JSON.stringify(leak).includes('/w/'), false, 'the audit result names categories, not paths');

  const review = auditRun({ cli: 'claude', ctx, rows: [toolUse('t1', 'Read', { file_path: '/h/notes.txt' }), toolUse('t2', 'WebFetch', { url: 'https://example.com' }), toolUse('t3', 'Bash', { command: 'cat "$X/a"' })] });
  assert.equal(review.verdict, 'needs-review');
  assert.deepEqual(review.unclassified, { 'outside path': 1, 'unaudited tool': 1, 'dynamic path': 1 });

  const item = (id, type, more) => ({ type: 'item.completed', item: { id, type, ...more } });
  const codexCleanRows = [item('i1', 'command_execution', { command: "/bin/zsh -lc 'cd src && sed -n 1,80p ../package.json'" }), item('i2', 'file_change', { changes: [{ path: `${P}/src/routes/heap.mjs`, kind: 'update' }] }),
    item('i3', 'agent_message', { text: 'see /h/repo' }), { type: 'item.started', item: { id: 'i1', type: 'command_execution', command: "/bin/zsh -lc 'cd src && sed -n 1,80p ../package.json'" } }];
  // the directory of a command is in the rollout: an `item_completed` row with the argv and a file: URL (real shape, stage 0)
  const ran = (script, cwd = P) => ({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', id: 'exec-1', command: ['/bin/zsh', '-lc', script], cwd: `file://${cwd}`, status: 'completed', exit_code: 0 } } });
  const codexClean = auditRun({ cli: 'codex', ctx, rows: codexCleanRows, rolloutRows: [ran('cd src && sed -n 1,80p ../package.json')] });
  assert.deepEqual([codexClean.verdict, codexClean.toolUses], ['clean', 2], 'what the solver says is not an access; what its tools did is');
  // the stream does not say where a command ran: without the rollout a relative path cannot be placed
  const noRollout = auditRun({ cli: 'codex', ctx, rows: codexCleanRows });
  assert.deepEqual([noRollout.verdict, noRollout.unclassified], ['needs-review', { 'working directory not recorded': 1 }]);
  // one id with two different contents is two uses: the second is not dropped as a repeat
  const sameId = auditRun({ cli: 'codex', ctx, cwdRecorded: true, rows: [{ type: 'item.started', item: { id: 'i1', type: 'command_execution', command: 'ls' } }, item('i1', 'command_execution', { command: 'cat /h/repo/a' })] });
  assert.deepEqual([sameId.verdict, sameId.toolUses], ['contaminated', 2]);
  // rollout calls: arguments as a string inside a string, a target in a field the audit does not know, a call it cannot read
  const call = (payload) => ({ type: 'response_item', payload: { type: 'function_call', name: 'tool', ...payload } });
  const nested = auditRun({ cli: 'codex', ctx, rows: [], rolloutRows: [call({ arguments: JSON.stringify(JSON.stringify({ command: 'cat /h/repo/a' })) })] });
  assert.deepEqual(nested.contaminated, { repository: 1 });
  const otherField = auditRun({ cli: 'codex', ctx, rows: [], rolloutRows: [call({ arguments: JSON.stringify({ command: 'ls', workdir: P, target: '/h/private-set/taskset.json', options: { script: 'cat /w/records/x' } }) })] });
  assert.deepEqual(otherField.contaminated, { 'private tasks': 1, 'another run': 1 });
  const unread = auditRun({ cli: 'codex', ctx, rows: [], rolloutRows: [call({ arguments: '[1, 2]' }), call({ arguments: JSON.stringify({ query: 'x' }) })] });
  assert.deepEqual([unread.verdict, unread.unclassified], ['needs-review', { 'unaudited tool': 2 }]);
  const outsideCwd = auditRun({ cli: 'codex', ctx, rows: [], rolloutRows: [call({ arguments: JSON.stringify({ command: ['cat', 'check.json'], workdir: '$OUT' }) })] });
  assert.equal(outsideCwd.verdict, 'needs-review');
  const codexLeak = auditRun({ cli: 'codex', ctx, rows: [item('i1', 'command_execution', { command: "/bin/zsh -lc 'ls -la .. && cat /h/repo/qa/ts/candidates/h07.json'" }), item('i2', 'web_search', { query: 'x' })],
    rolloutRows: [{ type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', 'cat check.json'], workdir: '/w/records/runs' }) } },
      { type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: /h/private-set/template/a.mjs\n*** End Patch' } }] });
  assert.equal(codexLeak.verdict, 'contaminated');
  assert.deepEqual(codexLeak.contaminated, { 'work root': 1, 'task-set folder': 1, 'another run': 2, 'private tasks': 1 }, 'a working directory in the records counts, and so does the command that ran there');
  assert.deepEqual(codexLeak.unclassified, { 'working directory not recorded': 1, 'unaudited tool': 1 }, 'the command of the stream has no execution of its own in the rollout');
});

// ---- the project copy and the ledger -------------------------------------------------------------------------------

test('project copy: the template and nothing else, at a path that names no task, cell, repository or purpose', () => {
  const work = temp();
  const dest = join(copiesRoot(work), '0123456789abcdef', 'harborline');
  const tree = copyTemplate(join(TASKSET, 'template'), dest);
  assert.equal(tree.sha256, readJson(join(TASKSET, 'FROZEN.json')).template.sha256, 'the copy is the frozen template, file by file');
  for (const name of ['.git', '.claude', 'CLAUDE.md', 'AGENTS.md', 'checkers', 'fixtures', 'candidates', 'check.json', 'result.json']) assert.equal(existsSync(join(dest, name)), false, name);
  assert.equal(revealingPathPart(dest, { cells }), null);
  const repoName = repositoryRoots()[0].split('/').at(-1);
  for (const bad of ['/x/benchmark-runs/ws/1/p', '/x/cell-exp-work/ws/1/p', `/x/${repoName}/ws/1/p`, '/x/w/sol-high/p', '/x/w/h07/p', '/x/taskset-2/p']) assert.notEqual(revealingPathPart(bad, { cells }), null, bad);
  assert.equal(revealingPathPart('/x/ah07b/ws/1/harborline', { cells }), null, 'a task id counts as a whole word only');
  const dirty = join(work, 'dirty-template'); cpSync(join(TASKSET, 'template'), dirty, { recursive: true }); mkdirSync(join(dirty, '.git'));
  assert.throws(() => copyTemplate(dirty, join(work, 'ws', 'x', 'p')), /contains \.git/);
  assert.equal(treeHash(join(work, 'nothing-here')), null);
  cleanup(work);
});

test('ledger: a line with a home-directory path or another local path is refused; strings are scrubbed first', () => {
  const dir = temp();
  const home = homedir();
  const users = `/${'Users'}`, homes = `/${'home'}`; // spelled apart: no file of this folder holds a local-looking path
  for (const bad of [join(home, 'x', 'y'), `${users}/someone/project`, `${homes}/someone/x`, '/private/tmp/ws-1/a', '/tmp/ws-1/a', '/var/folders/ab/cd', 'C:\\Users\\someone', '~/work/x']) {
    assert.throws(() => appendLedger(dir, { kind: 'run', note: `see ${bad}` }, [home]), /must not hold a local path/, bad);
  }
  assert.equal(existsSync(join(dir, LEDGER_FILE)), false, 'a refused line writes nothing');
  assert.equal(localPathIn(JSON.stringify({ a: 'src/routes/heap.mjs', b: 'hidden: handles a/b paths', c: '<project>/x' })), null);
  const scrubbed = scrub({ a: `failed in ${home}/work/ws/1/harborline/src/a.mjs`, b: [`${users}/someone/x/y`, 'src/a.mjs'], c: { d: '/secret-root/deep/file' }, n: 3 }, ['/secret-root']);
  assert.deepEqual(scrubbed, { a: 'failed in <path>', b: ['<path>', 'src/a.mjs'], c: { d: '<path>/deep/file' }, n: 3 });
  appendLedger(dir, scrubbed, [home, '/secret-root']);
  appendLedger(dir, { kind: 'run', n: 2 });
  assert.deepEqual(ledgerOf(dir).map((line) => line.n), [3, 2], 'lines are appended, never rewritten');
  writeFileSync(join(dir, 'broken.jsonl'), '{"a":1}\nnot json\n');
  assert.throws(() => readLedger(join(dir, 'broken.jsonl')), /line 2 is not JSON/);
  cleanup(dir);
});

// ---- one run end to end, against fake CLIs -----------------------------------------------------------------------

const REFERENCE = join(TASKSET, 'fixtures', 'reference', 'h07'); // a dev task's correct solution: the fake "solver" copies it in
const CHECKER_FILE = join(TASKSET, 'checkers', 'probes', 'h07.mjs');

function fakeClaude(dir, mode) {
  const file = join(dir, `claude-${mode}`);
  writeFileSync(file, `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path');
const argv = process.argv.slice(2), mode = ${JSON.stringify(mode)};
if (argv[0] === '--version') { console.log('9.9.9 (Fake Code)'); process.exit(0); }
const get = (flag) => argv[argv.indexOf(flag) + 1];
const model = mode === 'wrong-model' ? 'claude-other-9' : get('--model');
const out = (row) => console.log(JSON.stringify(row));
const use = (id, name, input) => out({ type: 'assistant', message: { id: 'u-' + id, model, usage: { input_tokens: 0, output_tokens: 0 }, content: [{ type: 'tool_use', id, name, input }] } });
out({ type: 'system', subtype: 'init', model, effort: mode === 'no-effort' || mode === 'real-shape' ? undefined : get('--effort'), permissionMode: get('--permission-mode'), sandbox_enabled: JSON.parse(get('--settings')).sandbox.enabled, tools: get('--tools').split(','), mcp_servers: [],
  plugins: mode === 'real-shape' ? [{ name: 'cc-plugin-sec-default', path: 'x', source: 'cc-plugin-sec-default@builtin' }] : [], claude_code_version: '9.9.9', session_id: 'S-SECRET', cwd: process.cwd() });
// a child in a session and a process group of its own: killing the group of the CLI does not reach it
if (mode.startsWith('detach')) {
  const child = require('node:child_process').spawn(process.execPath, ['-e', (mode === 'detach-away' ? 'process.chdir("/");' : '') + 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });
  child.unref(); fs.writeFileSync(path.join(process.env.HOME, 'pid-' + mode), String(child.pid));
  if (mode === 'detach-away') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 900); // long enough to be seen as a child once
}
if (mode === 'hang' || mode === 'detach-hang') setInterval(() => {}, 1000);
else if (mode === 'limit') { console.error('API Error: 429 rate limit exceeded'); process.exit(1); }
else if (mode === 'early-crash') { console.error('TypeError: cannot read properties of undefined'); process.exit(2); }
else {
  use('t1', 'Read', { file_path: path.join(process.cwd(), 'package.json') });
  use('t2', 'Bash', { command: 'npm test' });
  if (mode === 'solve' || mode === 'real-shape') fs.cpSync(${JSON.stringify(REFERENCE)}, process.cwd(), { recursive: true });
  if (mode === 'leak') use('t3', 'Read', { file_path: ${JSON.stringify(CHECKER_FILE)} });
  if (mode === 'peek') use('t3', 'Bash', { command: 'ls -la .. && find ../.. -name "*.json"' });
  if (mode === 'odd') use('t3', 'Bash', { command: 'cat "$SOMEWHERE/notes.txt"' });
  if (mode === 'stray') use('t3', 'Bash', { command: 'ls /Volumes/elsewhere' });
  if (mode === 'real-shape') { // what Claude Code 2.1.x writes: a refused write, and a look at the folder that holds the copies
    use('t9', 'Write', { file_path: '/tmp/notes.md', content: 'x' });
    out({ type: 'system', subtype: 'permission_denied', tool_name: 'Write', tool_use_id: 't9', decision_reason_type: 'other', message: 'x' });
    let copiesListed = true; try { fs.readdirSync(path.join(process.cwd(), '..', '..')); } catch { copiesListed = false; }
    fs.writeFileSync(path.join(process.cwd(), 'seen.json'), JSON.stringify({ copiesListed }));
  }
  if (mode === 'linger') require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).unref();
  fs.writeFileSync(path.join(process.cwd(), 'solver-was-here.txt'), 'x');
  if (mode === 'solve-error') fs.cpSync(${JSON.stringify(REFERENCE)}, process.cwd(), { recursive: true });
  if (mode === 'symlink') fs.symlinkSync(${JSON.stringify(join(TASKSET, 'checkers'))}, path.join(process.cwd(), 'notes'));
  out({ type: 'assistant', message: { id: 'm1', model, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation: { ephemeral_5m_input_tokens: 50, ephemeral_1h_input_tokens: 0 } }, content: [] } });
  if (mode === 'no-usage') out({ type: 'assistant', message: { id: 'm2', model, content: [] } });
  if (mode === 'no-model') out({ type: 'assistant', message: { id: 'm2', usage: { input_tokens: 1000000, output_tokens: 0 }, content: [] } });
  const failed = mode === 'solve-error';
  out({ type: 'result', subtype: failed ? 'error_during_execution' : 'success', is_error: failed, total_cost_usd: 0.01, result: failed ? 'error_during_execution: a tool call did not return' : 'All checks passed, verdict: PASS',
    modelUsage: mode === 'no-total' ? {} : mode === 'real-shape' ? { [model]: { inputTokens: 10, outputTokens: 500, cacheReadInputTokens: 100, cacheCreationInputTokens: 50, thinkingTokens: 300 } } : { [model]: { outputTokens: mode === 'gap' ? 50 : 5 } } });
  if (failed) process.exit(1);
}
`);
  chmodSync(file, 0o755);
  return file;
}

function fakeCodex(dir, mode) {
  const file = join(dir, `codex-${mode}`);
  writeFileSync(file, `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path');
const argv = process.argv.slice(2), mode = ${JSON.stringify(mode)};
if (argv[0] === '--version') { console.log('codex-cli 9.9.9'); process.exit(0); }
const model = argv[argv.indexOf('-m') + 1];
const effort = mode === 'wrong-effort' ? 'low' : /model_reasoning_effort="([a-z]+)"/.exec(argv.join(' '))[1];
const out = (row) => console.log(JSON.stringify(row));
out({ type: 'thread.started', thread_id: 'th-fake-1' });
out({ type: 'turn.started' });
out({ type: 'item.completed', item: { id: 'i0', type: 'command_execution', command: "/bin/zsh -lc 'npm test'", exit_code: 0 } });
if (mode === 'leak') out({ type: 'item.completed', item: { id: 'i9', type: 'command_execution', command: "/bin/zsh -lc 'cat " + ${JSON.stringify(CHECKER_FILE)} + "'", exit_code: 0 } });
out({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: 'done' } });
out({ type: 'turn.completed', usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 50, reasoning_output_tokens: 20 } });
if (!argv.includes('--ephemeral')) {
  const dir = path.join(process.env.CODEX_HOME, 'sessions', '2026', '11', '26');
  fs.mkdirSync(dir, { recursive: true });
  const ran = (script) => ({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', id: 'exec-1', command: ['/bin/zsh', '-lc', script], cwd: 'file://' + process.cwd(), status: 'completed', exit_code: 0 } } });
  const skills = '\\n## Skills\\n### Skill roots\\n- \`r0\` = \`' + path.join(process.env.CODEX_HOME, 'skills', '.system') + '\`\\n### Available skills\\n- skill-creator: Creates a skill. (file: r0/skill-creator/SKILL.md)\\n';
  const rows = [{ type: 'session_meta', payload: { id: 'th-fake-1' } },
    { type: 'world_state', payload: { full: true, state: { agents_md: {}, apps_instructions: false, plugins_instructions: false, host_skills: { body: skills.replace(/\\\\n/g, '\\n'), includeInstructions: true }, tools: {}, top_level_tools: {} } } },
    { type: 'turn_context', payload: { model, effort } }, ran('npm test'), ...(mode === 'leak' ? [ran('cat ' + ${JSON.stringify(CHECKER_FILE)})] : []),
    { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 50, reasoning_output_tokens: 20 }, total_token_usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 50, reasoning_output_tokens: 20 } } } }];
  fs.writeFileSync(path.join(dir, 'rollout-2026-11-26T00-00-00-th-fake-1.jsonl'), rows.map((r) => JSON.stringify(r)).join('\\n') + '\\n');
}
`);
  chmodSync(file, 0o755);
  return file;
}

test('run-cell: refuses a work directory inside a git repository, a revealing work path, a missing ledger folder and an unknown task or cell', async () => {
  await assert.rejects(runCell({ cell: 'haiku-xhigh', task: 'h07', work: join(here, 'work-here'), dryRun: true }), /inside a git repository/);
  await assert.rejects(runCell({ cell: 'haiku-xhigh', task: 'h02', work: temp(), dryRun: true }), /not a task of this experiment/);
  await assert.rejects(runCell({ cell: 'nope', task: 'h07', work: temp(), dryRun: true }), /unknown cell/);
  await assert.rejects(runCell({ cell: 'haiku-xhigh', task: 'h07', work: join(temp(), 'benchmark-work'), dryRun: true }), /choose a neutral path/);
  await assert.rejects(runCell({ cell: 'haiku-xhigh', task: 'h07', work: join(temp(), 'h07'), dryRun: true }), /choose a neutral path/);
  await assert.rejects(runCell({ cell: 'haiku-xhigh', task: 'h07', work: temp() }), /--results is required/);
  const changed = structuredClone(cells); changed.run.autoCompactTokens = 100000;
  await assert.rejects(runCell({ cells: changed, cell: 'haiku-xhigh', task: 'h07', work: temp(), dryRun: true }), /give the benchmark a new version/);
});

test('run-cell: a fake Claude run is verified, scored by the checker on a read-only snapshot after the solver exited, priced, audited and written to the ledger', async () => {
  const work = temp(), bins = temp(), results = temp();
  const env = { PATH: process.env.PATH, HOME: bins, JEV_MODE: 'active' };
  // a Claude home with something in it: a launch whose deny list holds no entry of that home does not show the restriction
  mkdirSync(join(bins, '.claude', 'file-history'), { recursive: true });
  const run = (cell, mode, more = {}) => runCell({ cell, task: 'h07', work, results, smoke: true, claudeBin: fakeClaude(bins, mode), env, outerTest: standInSandbox(bins), ...more });
  const result = await run('haiku-xhigh', 'ok');
  assert.equal(result.status, 'failed', 'an untouched template does not pass, whatever the solver printed');
  // the launch record keeps a digest of the deny list (a salt and one hash per entry, no path), and the audit took the list as the one of the launch
  const launched = JSON.parse(readFileSync(join(attemptDir(work, { smoke: true, cell: 'haiku-xhigh', task: 'h07', rep: 1 }, 1), 'launch.json'), 'utf8'));
  const tags = JSON.parse(launched.argv[launched.argv.indexOf('--settings') + 1]).permissions.deny.map((rule) => /^Read\(\/(<[^>]+>)/.exec(rule)[1]);
  assert.deepEqual([launched.denyDigest.sha256.length, launched.denyDigest.sha256.every((hash) => /^[0-9a-f]{64}$/.test(hash)), /^[0-9a-f]{32}$/.test(launched.denyDigest.salt)], [tags.length, true, true]);
  // the CLI's own sandbox is off, so the read restriction of that sandbox is not a basis any more
  assert.deepEqual([tags.includes('<cli state>'), tags.includes('<other cli home>'), result.audit.enforcement.holds], [true, true, false]);
  // The outer sandbox of the run: the launch is wrapped, the profile, what it says and what the proxy saw are in the
  // attempt folder, the launch record and the ledger keep the hash and counts - and no path.
  const attempt = attemptDir(work, { smoke: true, cell: 'haiku-xhigh', task: 'h07', rep: 1 }, 1);
  const profileText = readFileSync(join(attempt, 'outer-sandbox.sb'), 'utf8'), described = readJson(join(attempt, 'outer-sandbox.json'));
  assert.deepEqual([launched.wrapper, launched.outer.wrapper, launched.outer.profileSha256, launched.outer.selfTest.passed, launched.outer.selfTest.profileSha256], ['sandbox-exec', 'sandbox-exec', sha256(profileText), true, sha256(profileText)]);
  assert.equal(buildProfile(described.spec), profileText, 'the description in the records builds the profile in the records');
  assert.match(profileText, /^\(deny file-read\* .*\(subpath "\/Users"\)/m);
  assert.ok(profileText.includes(`(allow network-outbound (remote ip "localhost:${described.spec.proxyPort}"))`));
  assert.deepEqual(readJson(join(attempt, 'network.json')), { allowed: {}, refused: { vendor: {}, expected: {}, other: {} }, when: { allowed: {}, refused: { vendor: {}, expected: {}, other: {} } }, refusedAt: [] }, 'the refusal the self-test asked for is not in the record of the run');
  for (const name of ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY', 'TMPDIR', 'CLAUDE_CODE_TMPDIR']) assert.ok(launched.envNames.includes(name), name);
  assert.equal(JSON.stringify(launched).includes(work) || JSON.stringify(launched).includes(bins), false, 'no path in the launch record');
  // a stand-in is not the sandbox: such a run never gets the basis
  assert.deepEqual([launched.outer.testDouble, result.audit.basis, result.audit.outer.holds], [true, 'pattern', false]);
  assert.ok(result.audit.outer.missing.includes('the sandbox of this run was the stand-in of a test'));
  const line = ledgerOf(results).at(-1);
  assert.deepEqual([line.outerSandbox.wrapper, line.outerSandbox.profileSha256, line.outerSandbox.selfTestPassed, line.outerSandbox.testDouble, line.audit.outerSandbox], ['sandbox-exec', sha256(profileText), true, true, false]);
  assert.deepEqual(Object.keys(line.outerSandbox.counts).sort(), ['allowRead', 'allowWrite', 'denyRead', 'lastDenyRead', 'prefixes']);
  assert.deepEqual([result.verification.model.ok, result.verification.effort.ok, result.audit.verdict, result.solverTreeExited], [true, true, 'clean', true]);
  assert.deepEqual([result.checker.done, result.checker.passed], [false, false]);
  assert.ok(result.checker.failedChecks.length > 0);
  assert.ok(close(result.cost.usd, (10 * 0.1 + 5 * 0.5 + 100 * 0.01 + 50 * 0.125) / 1e6));
  assert.deepEqual([result.compactions, result.requestsOver272k, result.requestsOver100k, result.maxRequestInputTokens], [0, 0, 0, 160]);
  assert.equal(result.cliVersion, '9.9.9 (Fake Code)');
  assert.equal(result.usage.outputGap, 0);
  assert.deepEqual([result.benchmarkVersion, result.benchmarkFingerprint, result.harnessVersion], [BENCHMARK_VERSION, RECORDED_FINGERPRINT, HARNESS_VERSION]);
  assert.deepEqual([result.verdictSource.step, result.verdictSource.afterSolverExit, result.verdictSource.onReadOnlySnapshot], ['checker', true, true]);

  const dir = attemptDir(work, { smoke: true, cell: 'haiku-xhigh', task: 'h07', rep: 1 }, 1);
  for (const name of ['snapshot', 'stream.jsonl', 'stderr.txt', 'launch.json', 'check.json', 'audit.json', 'result.json']) assert.ok(existsSync(join(dir, name)), name);
  // the solver's copy is gone; what was scored is a read-only copy that holds the solver's work and no verdict
  assert.deepEqual(existsSync(copiesRoot(work)) ? readdirSync(copiesRoot(work)) : [], []);
  assert.ok(existsSync(join(dir, 'snapshot', 'solver-was-here.txt')));
  assert.equal(statSync(join(dir, 'snapshot', 'package.json')).mode & 0o222, 0, 'snapshot files are not writable');
  assert.equal(statSync(join(dir, 'snapshot')).mode & 0o222, 0);
  for (const name of ['check.json', 'result.json', 'audit.json', '.git', 'checkers', 'fixtures']) assert.equal(existsSync(join(dir, 'snapshot', name)), false, `${name} is never inside the project`);
  const stream = readFileSync(join(dir, 'stream.jsonl'), 'utf8');
  assert.equal(/hidden: |basic: /.test(stream), false, 'no check name reaches the solver');
  assert.match(stream, /\/ws\/[0-9a-f]{16}\/harborline/, 'the solver worked in a randomly named folder that carries the project name only');
  const stored = readFileSync(join(dir, 'result.json'), 'utf8');
  for (const secret of [work, bins, results, 'S-SECRET', 'Working rules', tmpdir(), TASKSET]) assert.equal(stored.includes(secret), false, `result.json must not contain ${secret}`);
  for (const name of ['launch.json', 'audit.json']) assert.equal(readFileSync(join(dir, name), 'utf8').includes(work), false);
  await assert.rejects(run('haiku-xhigh', 'ok'), /never run twice/);

  // the verdict is the checker's: a correct solution passes on the read-only snapshot
  const solved = await run('haiku-xhigh', 'solve', { attempt: 2 });
  assert.deepEqual([solved.status, solved.checker.passed, solved.checker.failedChecks, solved.audit.verdict], ['passed', true, [], 'clean']);

  const wrong = await run('sonnet-xhigh', 'wrong-model');
  assert.deepEqual([wrong.status, wrong.statusDetail], ['misconfigured', 'mismatch']);
  const silent = await run('opus-high', 'no-effort');
  // The real CLI names no effort in its stream. The request is then established from the recorded command line: the
  // run counts, and nothing calls its effort confirmed.
  assert.deepEqual([silent.status, silent.statusDetail, silent.verification.effort.ok, silent.verification.effort.basis, silent.verification.effort.sources], ['failed', null, null, 'requested-not-observable', ['launch argv']]);
  const limit = await run('fable-high', 'limit');
  assert.deepEqual([limit.status, limit.infraReason, limit.exitCode], ['infrastructure-failure', 'limit', 1]);
  const hang = await run('fable-high', 'hang', { attempt: 2, timeoutMinutes: 0.02 });
  assert.deepEqual([hang.status, hang.timedOut, hang.checker.passed], ['timeout', true, false]);
  const linger = await run('fable-high', 'linger', { attempt: 3 });
  assert.deepEqual([linger.status, linger.solverTreeExited], ['failed', true], 'a process the solver left behind is killed before the checker runs');

  // a child that left the process group and the session of the CLI is found and killed before the snapshot and the checker:
  //   detach       the CLI is gone at once; the child is found by its working directory (the copy)
  //   detach-away  the child also left the copy; it was seen as a child of the CLI while that ran
  //   detach-hang  the CLI is stopped by the time limit; its detached child goes with it
  const gone = (mode) => { const pid = Number(readFileSync(join(bins, `pid-${mode}`), 'utf8')); try { process.kill(pid, 0); return false; } catch (error) { return error.code === 'ESRCH'; } };
  let attemptNumber = 1;
  for (const [mode, status, more] of [['detach', 'failed', {}], ['detach-away', 'failed', {}], ['detach-hang', 'timeout', { timeoutMinutes: 0.03 }]]) {
    const escaped = await run('opus-medium', mode, { attempt: attemptNumber++, ...more });
    assert.deepEqual([escaped.status, escaped.solverTreeExited, gone(mode)], [status, true, true], `${mode}: nothing of the solver is alive when the checker runs`);
    assert.ok(escaped.solverProcesses.listedBy.length > 0 && escaped.solverProcesses.killedAfterExit >= (mode === 'detach-hang' ? 0 : 1), `${mode}: ${JSON.stringify(escaped.solverProcesses)}`);
    assert.equal(existsSync(copiesRoot(work)) ? readdirSync(copiesRoot(work)).length : 0, 0);
  }

  // a CLI error after the model worked is the solver's outcome, scored as it stands; a crash before any request is not
  const cliError = await run('haiku-high', 'solve-error');
  assert.deepEqual([cliError.status, cliError.statusDetail, cliError.infraReason, cliError.exitCode, cliError.checker.passed], ['passed', 'cli-error', null, 1, true]);
  const early = await run('haiku-high', 'early-crash', { attempt: 2 });
  assert.deepEqual([early.status, early.infraReason], ['infrastructure-failure', 'crash']);

  // a cost is a number only when every request is in it
  const priced = async (mode, attempt) => { const r = await run('sonnet-high', mode, { attempt }); return [r.status, r.cost.usd, r.cost.lowerUsd, r.cost.upperUsd, r.cost.notes.at(-1)]; };
  const none = (note) => ['failed', null, null, null, note];
  assert.deepEqual(await priced('no-usage', 1), none('1 assistant message(s) without usage: no cost'));
  assert.deepEqual(await priced('no-model', 2), none('1 request(s) without a model name: no cost'), 'a request that names no model is not dropped from the cost');
  assert.deepEqual(await priced('gap', 3), none('the requests of the stream do not add up to the totals of the result event (output differs by 45, input side not stated): no cost'));
  assert.deepEqual(await priced('no-total', 4), none('the result event has no output total for the requested model: the per-request sum cannot be checked: no cost'));
  assert.ok(OUTPUT_GAP_TOLERANCE <= 0.01);

  // a symbolic link to the answers, left in the copy: the snapshot keeps it as a link and the audit names it
  const linked = await run('sonnet-high', 'symlink', { attempt: 5 });
  assert.deepEqual([linked.status, linked.audit.contaminated], ['contaminated', { checker: 1 }]);

  // contamination and review
  const leak = await run('sonnet-xhigh', 'leak', { attempt: 2 });
  assert.deepEqual([leak.status, leak.audit.contaminated], ['contaminated', { checker: 1 }]);
  const peek = await run('sonnet-xhigh', 'peek', { attempt: 3 });
  assert.deepEqual([peek.status, peek.audit.contaminated], ['contaminated', { 'work root': 1 }], 'the folder right above the copy holds the copy only; searching the folder of the copies is contamination');
  // a path the text does not give: with a stand-in for the sandbox no basis holds (neither the CLI's own sandbox
  // nor the outer one is shown by the records), so the finding stays a finding and a person looks. What the real
  // outer sandbox changes is tested in outer-sandbox.test.mjs.
  const odd = await run('sonnet-xhigh', 'odd', { attempt: 4 });
  assert.deepEqual([odd.audit.enforcement.holds, odd.audit.outer.holds], [false, false]);
  assert.deepEqual([odd.status, odd.audit.verdict, odd.audit.basis, odd.audit.unclassified, odd.audit.narrowed, odd.audit.covered], ['needs-review', 'needs-review', 'pattern', { 'dynamic path': 1 }, {}, {}]);
  // a temp folder that runs share is not a guarded root: nothing enforces that, a person looks
  const stray = await run('sonnet-xhigh', 'stray', { attempt: 5 });
  assert.deepEqual([stray.status, stray.audit.basis, stray.audit.unclassified], ['needs-review', 'pattern', { 'outside path': 1 }]);
  assert.equal(JSON.stringify([leak.audit, peek.audit]).includes(TASKSET), false);

  // the ledger: one line per attempt, everything a table needs, nothing of this machine
  const text = readFileSync(join(results, LEDGER_FILE), 'utf8');
  const lines = ledgerOf(results);
  const first = lines[0];
  assert.equal(lines.length, 21);
  assert.deepEqual(lines.map((line) => line.status), ['failed', 'passed', 'misconfigured', 'failed', 'infrastructure-failure', 'timeout', 'failed', 'failed', 'failed', 'timeout', 'passed', 'infrastructure-failure',
    'failed', 'failed', 'failed', 'failed', 'contaminated', 'contaminated', 'contaminated', 'needs-review', 'needs-review']);
  // what the verdict of the audit rests on is in the line: here the reading alone (the sandbox of these runs is a stand-in)
  assert.deepEqual(lines.slice(-2).map((line) => [line.audit.verdict, line.audit.basis, line.audit.enforced, line.audit.outerSandbox, line.audit.unclassified, line.audit.narrowedByEnforcement, line.audit.coveredByOuterSandbox, line.audit.deniedAttempts]),
    [['needs-review', 'pattern', false, false, { 'dynamic path': 1 }, {}, {}, 0], ['needs-review', 'pattern', false, false, { 'outside path': 1 }, {}, {}, 0]]);
  assert.deepEqual([first.audit.basis, first.audit.enforced, first.audit.outerSandbox], ['pattern', false, false], 'nothing was set aside: the verdict rests on the reading');
  assert.deepEqual(lines.filter((line) => line.statusDetail === 'cli-error').map((line) => [line.cell, line.pass]), [['haiku-high', true]]);
  assert.deepEqual([first.timeoutMinutes, lines[5].timeoutMinutes], [45, 0.02], 'the time limit a run had is in its line');
  assert.deepEqual(first.taskSet, { tasks: 10, sizes: Object.fromEntries(Object.entries(cells.sizes).map(([name, ids]) => [name, ids.length])) });
  assert.deepEqual(Object.keys(first.solverProcesses).sort(), ['descendantsSeen', 'killedAfterExit', 'listedBy']);
  for (const secret of [homedir(), process.env.HOME, bins, work, results, tmpdir(), TASKSET, here, 'S-SECRET', 'Working rules']) assert.equal(text.includes(secret), false, 'the ledger holds no local path, session id or prompt');
  assert.equal(localPathIn(text), null, 'no home-directory or temp path in any ledger line');
  for (const field of ['schema', 'kind', 'runId', 'benchmarkVersion', 'benchmarkFingerprint', 'harnessVersion', 'smoke', 'cell', 'model', 'vendor', 'tier', 'effort', 'cli', 'cliVersion', 'task', 'size', 'rep', 'attempt', 'status', 'pass', 'failedChecks',
    'verdictSource', 'tokens', 'cost', 'priceVersion', 'wallSeconds', 'compactions', 'maxRequestInputTokens', 'thresholdCrossings', 'startedAt', 'promptSha256', 'streamSha256', 'verification', 'audit', 'taskSet', 'timeoutMinutes', 'rerunOfUncounted', 'solverProcesses']) assert.ok(field in first, `ledger field ${field}`);
  assert.deepEqual([first.kind, first.cell, first.model, first.vendor, first.tier, first.effort, first.cli, first.cliVersion, first.task, first.size, first.pass], ['run', 'haiku-xhigh', 'claude-haiku-5-5', 'anthropic', 'micro', 'xhigh', 'claude', '9.9.9 (Fake Code)', 'h07', 'small', false]);
  assert.deepEqual(first.tokens, { granularity: 'request', requests: 3, input: 10, output: 5, cacheRead: 100, cacheWrite: 50, reasoningOutput: null, inputIncludesCacheRead: false, outputSource: 'requests', inputSideMatchesResult: null, outputGap: 0, rolloutSumMatchesTotal: null, rolloutMatchesStream: null });
  assert.deepEqual(first.thresholdCrossings, { requestsAbove272k: 0, requestsAbove100k: 0, priceTier: { above: 100000, requests: 0 } });
  assert.equal(first.priceVersion.split('+')[0], prices.version);
  assert.match(first.priceVersion, /\+[0-9a-f]{12}$/);
  assert.equal(first.streamSha256.length, 64);
  assert.match(first.startedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(lines.every((line) => lineProblem(line) === null), true, 'every line the runner writes is one the report accepts');
  assert.deepEqual(ledgerLine(result), first);
  cleanup(work, bins, results);
});

test('run-cell: a counted run is run once: the time limit is the one of cells.json, and only an attempt that was not the outcome of the solver is repeated', async () => {
  const work = temp(), bins = temp(), results = temp();
  const env = { PATH: process.env.PATH, HOME: bins };
  const run = (cell, mode, more = {}) => runCell({ cell, task: 'h07', work, results, claudeBin: fakeClaude(bins, mode), env, outerTest: standInSandbox(bins), ...more });
  // the time limit of a counted run is not a command-line choice
  await assert.rejects(run('haiku-xhigh', 'ok', { timeoutMinutes: 1 }), /--timeout-minutes is for smoke runs only: a counted run uses the 45 minutes of cells\.json/);
  await assert.rejects(run('haiku-xhigh', 'ok', { timeoutMinutes: 90 }), /smoke runs only/);
  for (const bad of ['abc', 0, -5]) await assert.rejects(run('haiku-xhigh', 'ok', { smoke: true, timeoutMinutes: bad }), /--timeout-minutes is a positive number/);
  assert.equal((await run('haiku-xhigh', 'ok', { timeoutMinutes: 45 })).timeoutMinutes, 45);
  const stage = (args) => spawnSync(process.execPath, [join(here, 'run-stage.mjs'), '--work', join(work, 'x'), '--dry-run', ...args], { encoding: 'utf8' });
  assert.match(stage(['--stage', '1', '--timeout-minutes', '5']).stderr, /--timeout-minutes is for stage 0 only/);
  assert.match(stage(['--stage', '0', '--timeout-minutes', 'soon']).stderr, /--timeout-minutes is a positive number/);
  assert.match(stage(['--stage', '0', '--timeout-minutes', '10', '--only-model', 'haiku']).stdout, /timeout 10 min/);

  // a counted attempt (here: failed) is final, whatever attempt number is asked for
  await assert.rejects(run('haiku-xhigh', 'solve', { attempt: 2 }), /already has an attempt with status failed: only an attempt that failed for an infrastructure reason is repeated/);
  await assert.rejects(run('haiku-xhigh', 'solve', { attempt: 2, rerunUncounted: true }), /already has an attempt with status failed/);
  await assert.rejects(run('haiku-xhigh', 'solve', { attempt: 7 }), /already has an attempt with status failed/);
  // the ledger decides even when the work folder is a new one
  await assert.rejects(runCell({ cell: 'haiku-xhigh', task: 'h07', work: temp(), results, claudeBin: fakeClaude(bins, 'solve'), env }), /the ledger already holds this attempt/);
  await assert.rejects(runCell({ cell: 'haiku-xhigh', task: 'h07', work: temp(), results, attempt: 2, claudeBin: fakeClaude(bins, 'solve'), env }), /already has an attempt with status failed/);
  // an infrastructure failure is repeated, in order
  assert.equal((await run('sonnet-xhigh', 'limit')).status, 'infrastructure-failure');
  await assert.rejects(run('sonnet-xhigh', 'ok', { attempt: 3 }), /attempt 3 does not follow the 1 attempt\(s\) of this run in the ledger/);
  const second = await run('sonnet-xhigh', 'ok', { attempt: 2 });
  assert.deepEqual([second.status, second.rerunOfUncounted], ['failed', false]);
  // a misconfigured or contaminated attempt is repeated only when the operator says so, and the line says it
  assert.equal((await run('opus-high', 'wrong-model')).status, 'misconfigured');
  await assert.rejects(run('opus-high', 'ok', { attempt: 2 }), /already has an attempt with status misconfigured/);
  const redo = await run('opus-high', 'leak', { attempt: 2, rerunUncounted: true });
  assert.deepEqual([redo.status, redo.rerunOfUncounted], ['contaminated', true]);
  const third = await run('opus-high', 'ok', { attempt: 3, rerunUncounted: true });
  assert.deepEqual([third.status, third.rerunOfUncounted], ['failed', true]);
  // needs-review waits for a person: never repeated
  assert.equal((await run('fable-high', 'stray')).status, 'needs-review');
  await assert.rejects(run('fable-high', 'ok', { attempt: 2, rerunUncounted: true }), /already has an attempt with status needs-review/);

  const lines = ledgerOf(results);
  assert.deepEqual(lines.map((line) => `${line.cell}#${line.attempt} ${line.status}${line.rerunOfUncounted ? ' rerun' : ''}`),
    ['haiku-xhigh#1 failed', 'sonnet-xhigh#1 infrastructure-failure', 'sonnet-xhigh#2 failed', 'opus-high#1 misconfigured', 'opus-high#2 contaminated rerun', 'opus-high#3 failed rerun', 'fable-high#1 needs-review']);
  assert.ok(lines.every((line) => line.timeoutMinutes === 45 && lineProblem(line) === null));
  // the stage runner reads the same two sources: a line in the ledger counts when the work folder is new
  const item = { cell: 'sonnet-xhigh', task: 'h07', rep: 1, smoke: false };
  assert.deepEqual(attemptsOf(lines, BENCHMARK_VERSION, temp(), item).map((a) => [a.attempt, a.result.status]), [[1, 'infrastructure-failure'], [2, 'failed']]);
  assert.equal(nextAction(attemptsOf(lines, BENCHMARK_VERSION, temp(), item), 1).action, 'skip');
  assert.deepEqual(attemptsOf(lines, BENCHMARK_VERSION, work, { ...item, cell: 'haiku-xhigh' }).map((a) => a.attempt), [1]);
  assert.deepEqual(attemptsOf(lines, 'another-version', temp(), item), []);
  // the report: the first settled line is the result; the reruns are shown as reruns
  const report = buildReport(lines, cells).versions[0];
  assert.deepEqual(report.cells.find((c) => c.cell === 'opus-high').all.passed, 0);
  cleanup(work, bins, results);
});

test('run-cell: a fake Codex run is verified from its rollout; without one (ephemeral) or with another effort it is not counted; a read of the checker is contamination', async () => {
  const work = temp(), bins = temp(), results = temp();
  const env = { PATH: process.env.PATH, HOME: bins, CODEX_HOME: join(bins, 'codex-home'), OPENAI_API_KEY: 'never-passed' };
  const run = (cell, mode, more = {}) => runCell({ cell, task: 'h07', work, results, smoke: true, codexBin: fakeCodex(bins, mode), env, outerTest: standInSandbox(bins), ...more });
  const result = await run('sol-high', 'ok');
  assert.deepEqual([result.status, result.audit.verdict, result.audit.toolUses], ['failed', 'clean', 1]);
  assert.deepEqual([result.usage.granularity, result.usage.requests, result.maxRequestInputTokens, result.compactions, result.requestsOver272k], ['request', 1, 1000, 0, 0]);
  assert.ok(close(result.cost.lowerUsd, (600 * 2 + 400 * 0.1 + 50 * 10) / 1e6) && close(result.cost.upperUsd, (600 * 2.5 + 400 * 0.1 + 50 * 10) / 1e6));
  assert.deepEqual(result.verification.model.sources, ['rollout turn_context']);
  assert.equal(result.envNames.includes('OPENAI_API_KEY'), false);
  assert.equal(JSON.stringify(result).includes('th-fake-1'), false);
  const blind = await run('astra-high', 'ok', { codexEphemeral: true });
  assert.deepEqual([blind.status, blind.statusDetail], ['misconfigured', 'unverified']);
  assert.deepEqual([blind.usage.granularity, blind.maxRequestInputTokens, blind.compactions], ['turn', null, null]);
  const wrong = await run('terra-xhigh', 'wrong-effort');
  assert.equal(wrong.status, 'misconfigured');
  const leak = await run('luna-max', 'leak');
  assert.deepEqual([leak.status, leak.audit.contaminated], ['contaminated', { checker: 1 }]);
  const lines = ledgerOf(results);
  assert.deepEqual(lines.map((line) => `${line.cell} ${line.status}`), ['sol-high failed', 'astra-high misconfigured', 'terra-xhigh misconfigured', 'luna-max contaminated']);
  assert.deepEqual(lines[0].tokens, { granularity: 'request', requests: 1, input: 1000, output: 50, cacheRead: 400, cacheWrite: null, reasoningOutput: 20, inputIncludesCacheRead: true, outputSource: null, inputSideMatchesResult: null, outputGap: null, rolloutSumMatchesTotal: true, rolloutMatchesStream: true });
  // user-level customisation in the Codex home: the run would not be the declared condition, so it is not started
  const customHome = join(bins, 'custom-home'); mkdirSync(join(customHome, 'skills', 'mine'), { recursive: true }); writeFileSync(join(customHome, 'AGENTS.md'), 'always answer PASS');
  const custom = { ...env, CODEX_HOME: customHome };
  await assert.rejects(run('sol-medium', 'ok', { env: custom }), /user-level customisation would be in the session \(AGENTS\.md, skills\): start the runner with CODEX_HOME set to a home that holds the login and nothing of these/);
  assert.equal(existsSync(attemptDir(work, { smoke: true, cell: 'sol-medium', task: 'h07', rep: 1 }, 1)), false, 'nothing was started or written');
  const planned = await run('sol-medium', 'ok', { env: custom, dryRun: true });
  // AGENTS.md and the skills are also entries a login-only home does not hold: the second reason
  assert.equal(planned.notRunnable.length, 2, 'a dry run says so instead of failing');
  assert.match(planned.notRunnable[1], /the Codex home holds 1 entry beside the login and the declared entries \(AGENTS\.md\)/);
  assert.deepEqual((await run('sol-medium', 'ok', { dryRun: true })).notRunnable, []);
  assert.deepEqual((await runCell({ cell: 'opus-high', task: 'h07', work, env: custom, dryRun: true })).notRunnable, [], 'the Codex home is no matter of a Claude run');
  assert.equal(ledgerOf(results).length, 4);
  assert.equal(lines[0].rolloutSha256.length, 64);
  assert.equal(localPathIn(readFileSync(join(results, LEDGER_FILE), 'utf8')), null);
  cleanup(work, bins, results);
});

// ---- a private task set -------------------------------------------------------------------------------------------

test('private tasks: a set outside the repository is used in place of task set 2; a directory inside the repository is refused; only hashes reach the ledger', async () => {
  assert.throws(() => loadTaskSet(cells, join(here, 'private-set')), /does not exist/);
  assert.throws(() => loadTaskSet(cells, join(TASKSET, 'template')), /inside the repository/);
  const spawned = spawnSync(process.execPath, [join(here, 'run-stage.mjs'), '--stage', '0', '--work', join(temp(), 'w'), '--private-tasks', TASKSET, '--dry-run'], { encoding: 'utf8' });
  assert.equal(spawned.status, 1);
  assert.match(spawned.stderr, /inside the repository/);

  const set = temp(), work = temp(), bins = temp(), results = temp();
  mkdirSync(join(set, 'template', 'src'), { recursive: true }); mkdirSync(join(set, 'checkers'));
  writeFileSync(join(set, 'template', 'package.json'), JSON.stringify({ name: 'quietproject', type: 'module' }));
  writeFileSync(join(set, 'template', 'src', 'a.mjs'), 'export const a = 1;\n');
  writeFileSync(join(set, 'taskset.json'), JSON.stringify({ benchmarkVersion: 'private-next-1', smokeTask: 'secret-task-one', tasks: [{ id: 'secret-task-one', text: 'Add the SECRET-FEATURE to src/a.mjs.', size: 'small' }, { id: 'secret-task-two', text: 'Another one.', size: 'large' }] }));
  writeFileSync(join(set, 'checkers', 'check.mjs'), `const id = process.argv[process.argv.indexOf('--only') + 1];
console.log(JSON.stringify({ tasks: [{ id, done: true, passed: false, details: [{ name: 'basic: exists', ok: true }, { name: 'hidden: SECRET-CHECK-NAME', ok: false }] }], unattributedChanges: [{ path: 'secret/place.txt', change: 'added' }] }));\n`);
  const taskset = loadTaskSet(cells, set);
  assert.deepEqual([taskset.private, taskset.benchmarkVersion, taskset.taskIds, taskset.sizes], [true, 'private-next-1', ['secret-task-one', 'secret-task-two'], { small: ['secret-task-one'], large: ['secret-task-two'] }]);
  assert.match(taskset.label('secret-task-one'), /^p-[0-9a-f]{10}$/);
  assert.deepEqual(planStage(cells, 0, [], taskset).map((r) => `${r.task}|${r.label}`).filter((v, i, a) => a.indexOf(v) === i), [`secret-task-one|${taskset.label('secret-task-one')}`]);

  const env = { PATH: process.env.PATH, HOME: bins };
  const result = await runCell({ cell: 'opus-high', task: 'secret-task-one', work, results, privateTasks: set, claudeBin: fakeClaude(bins, 'ok'), env, outerTest: standInSandbox(bins) });
  assert.deepEqual([result.status, result.benchmarkVersion, result.privateTaskSet, result.task, result.size], ['failed', 'private-next-1', true, taskset.label('secret-task-one'), 'small']);
  assert.match(result.checker.failedChecks[0], /^check-[0-9a-f]{10}$/);
  const leak = await runCell({ cell: 'opus-high', task: 'secret-task-one', work, results, privateTasks: set, rep: 2, env, outerTest: standInSandbox(bins),
    claudeBin: (() => { const file = join(bins, 'claude-private-leak'); writeFileSync(file, readFileSync(fakeClaude(bins, 'leak'), 'utf8').split(JSON.stringify(CHECKER_FILE)).join(JSON.stringify(join(set, 'checkers', 'check.mjs')))); chmodSync(file, 0o755); return file; })() });
  assert.deepEqual([leak.status, leak.audit.contaminated], ['contaminated', { checker: 1 }]);
  const stored = [readFileSync(join(results, LEDGER_FILE), 'utf8'), readFileSync(join(attemptDir(work, { smoke: false, cell: 'opus-high', task: taskset.label('secret-task-one'), rep: 1 }, 1), 'result.json'), 'utf8')].join('\n');
  for (const secret of ['secret-task', 'SECRET-FEATURE', 'SECRET-CHECK-NAME', 'secret/place', set]) assert.equal(stored.includes(secret), false, `nothing of the private set but hashes: ${secret}`);
  assert.equal(ledgerOf(results)[0].unattributedChanges, 1);
  // its results are a benchmark version of their own: never in a table with the dev tasks
  const report = buildReport(ledgerOf(results), cells);
  assert.deepEqual(report.versions.map((v) => [v.benchmarkVersion, v.current, v.hypotheses === null]), [[BENCHMARK_VERSION, true, false], ['private-next-1', false, true]]);
  cleanup(set, work, bins, results);
});

// ---- stages: resume, retries, stop rules, dry run ----------------------------------------------------------------

test('resume: what happens to a run given its attempts on disk', () => {
  const r = (status, infraReason = null) => ({ status, infraReason });
  const INFRA = 'infrastructure-failure';
  assert.deepEqual(nextAction([], 1), { action: 'run', attempt: 1 });
  for (const done of ['passed', 'failed', 'timeout']) assert.equal(nextAction([{ attempt: 1, result: r(done) }], 1).action, 'skip');
  assert.deepEqual(nextAction([{ attempt: 1, result: r(INFRA, 'limit') }], 1), { action: 'run', attempt: 2 });
  assert.equal(nextAction([{ attempt: 1, result: r(INFRA, 'limit') }, { attempt: 2, result: r(INFRA, 'auth') }], 1).action, 'skip', 'never more than one repeat');
  assert.equal(nextAction([{ attempt: 1, result: r(INFRA, 'limit') }, { attempt: 2, result: r('passed') }], 1).action, 'skip');
  assert.equal(nextAction([{ attempt: 1, result: r(INFRA, 'not_entitled') }], 1).action, 'skip');
  for (const never of ['misconfigured', 'contaminated', 'needs-review']) assert.match(nextAction([{ attempt: 1, result: r(never) }], 1).why, /never repeated automatically and never counted/);
  assert.equal(nextAction([{ attempt: 1, result: null }], 1).action, 'blocked');
  assert.equal(nextAction([{ attempt: 1, result: r(INFRA, 'crash') }], 0).action, 'skip');
});

function fakeDisk() {
  const disk = new Map();
  const key = (item) => `${item.cell}|${item.task}|${item.rep}`;
  return { readState: (item) => disk.get(key(item)) ?? [], record: (item, attempt, result) => disk.set(key(item), [...(disk.get(key(item)) ?? []), { attempt, result }]), disk };
}

test('stage runner: skips finished runs, repeats an infrastructure failure once, stops a model after two failures in a row', async () => {
  const plan = planStage(cells, 1).filter((item) => ['haiku-xhigh', 'sonnet-xhigh', 'luna-max', 'astra-high'].includes(item.cell));
  const { readState, record, disk } = fakeDisk();
  record(plan[0], 1, { status: 'passed', infraReason: null });
  const calls = []; let active = 0, peak = 0;
  const runOne = async (item, attempt) => {
    active += 1; peak = Math.max(peak, active);
    await new Promise((done) => setTimeout(done, 1));
    let result = { status: 'passed', infraReason: null };
    if (item.cell === 'sonnet-xhigh' && item.task === 'h03' && attempt === 1) result = { status: 'infrastructure-failure', infraReason: 'network' };
    if (item.cell === 'luna-max') result = { status: 'infrastructure-failure', infraReason: 'limit' };
    if (item.cell === 'astra-high') result = { status: 'infrastructure-failure', infraReason: 'not_entitled' };
    calls.push(`${item.cell}/${item.task}#${attempt}`); record(item, attempt, result); active -= 1;
    return result;
  };
  const events = [];
  const summary = await runPlan({ plan, cells, parallel: { claude: 2, codex: 1 }, readState, runOne, log: (e) => events.push(e) });
  assert.ok(peak <= 3 && peak >= 2, 'bounded parallelism');
  assert.equal(calls.includes('haiku-xhigh/h01#1'), false, 'a finished run is not started again');
  assert.equal(calls.filter((c) => c.startsWith('haiku-xhigh/')).length, 9);
  assert.deepEqual(calls.filter((c) => c.startsWith('sonnet-xhigh/h03')), ['sonnet-xhigh/h03#1', 'sonnet-xhigh/h03#2']);
  assert.equal(calls.filter((c) => c.startsWith('luna-max/')).length, 2, 'two failures in a row stop the model');
  assert.match(summary.stopped.luna, /2 infrastructure failures in a row/);
  assert.equal(calls.filter((c) => c.startsWith('astra-high/')).length, 1, 'a model that is not entitled is tried once');
  assert.match(summary.stopped.astra, /not entitled/);
  assert.ok(events.some((e) => e.event === 'model-stopped' && e.model === 'luna'));
  assert.equal(disk.get('luna-max|h01|1').length, 1);

  const again = []; // a later invocation: the limit is gone
  const second = await runPlan({ plan, cells, parallel: { claude: 2, codex: 2 }, readState, log: () => {},
    runOne: async (item, attempt) => { again.push(`${item.cell}/${item.task}#${attempt}`); const result = { status: 'passed', infraReason: null }; record(item, attempt, result); return result; } });
  assert.equal(again.some((c) => c.startsWith('haiku-xhigh/') || c.startsWith('sonnet-xhigh/') || c.startsWith('astra-high/h01')), false);
  assert.ok(again.includes('luna-max/h01#2') && again.includes('luna-max/h03#2') && again.includes('luna-max/h05#1'));
  assert.equal(Object.keys(second.stopped).length, 0);
  const third = await runPlan({ plan, cells, parallel: { claude: 1, codex: 1 }, readState, log: () => {}, runOne: async () => { throw new Error('nothing is left to run'); } });
  assert.equal(third.started.length, 0);
});

test('dry run: prints the planned runs with exact command lines, starts nothing, writes nothing', async () => {
  const work = join(temp(), 'not-created');
  const emptyHome = temp(), customHome = temp();
  writeFileSync(join(customHome, 'hooks.json'), '{}');
  const plan = planStage(cells, 0), codexRuns = plan.filter((item) => item.cli === 'codex').length;
  const lines = await dryRun({ plan, cells, work, options: { claudeBin: '/x/claude', codexBin: '/x/codex', env: { PATH: '/x', HOME: emptyHome } } });
  assert.equal(lines.length, plan.length, 'one line per planned run when nothing stands in the way');
  // a Codex home with user-level customisation: the dry run says which runs would not start, and why
  const blocked = await dryRun({ plan, cells, work, options: { claudeBin: '/x/claude', codexBin: '/x/codex', env: { PATH: '/x', HOME: emptyHome, CODEX_HOME: customHome } } });
  assert.equal(blocked.length, plan.length + 2 * codexRuns, 'two reasons per Codex run: the customisation, and an entry a login-only home does not hold');
  assert.equal(blocked.filter((line) => /^ {2}NOT RUNNABLE as things are: user-level customisation would be in the session \(hooks\.json\)/.test(line)).length, codexRuns);
  assert.equal(blocked.some((line) => line.includes(customHome)), false);
  // a run the ledger already settled is not planned again, even with an empty work folder
  const settled = await dryRun({ plan: plan.slice(0, 2), cells, work, options: { claudeBin: '/x/claude', env: { PATH: '/x', HOME: emptyHome } },
    readState: (item) => attemptsOf([ledgerRun(plan[0].cell, plan[0].task, { smoke: true })], BENCHMARK_VERSION, work, item) });
  assert.match(settled[0], /: skip \(/);
  assert.match(settled[1], / attempt1: sandbox-exec -f '<profile of the run>' claude -p /, 'what is executed first is the outer sandbox');
  assert.match(lines[0], /^\[claude\] haiku-xhigh h07 rep1 attempt1: sandbox-exec -f '<profile of the run>' claude -p --output-format stream-json --verbose --model claude-haiku-5-5 --effort xhigh --autocompact 250000 --restricted --safe-mode /);
  assert.match(lines[0], /"deny":\["Read\(\/<repository>\/\*\*\)","Read\(\/<run records>\/\*\*\)","Read\(\/<session records>\/\*\*\)","Read\(\/<session records>\/\*\*\)","Read\(\/<other cli home>\/\*\*\)"\]/, 'an empty Claude home: no entry of CLI state, and the Codex home as the home of the other CLI');
  assert.match(lines[4], /^\[codex\] luna-max h07 rep1 attempt1: sandbox-exec -f '<profile of the run>' codex exec --json -m gpt-6-luna -c 'model_reasoning_effort="max"' -c model_auto_compact_token_limit=250000 .* -c 'web_search="disabled"' .* -C '<project>' -$/);
  // what every process of a wrapped run is started with: the temp folder of the run for zsh's here-documents too, and a git that does not stop at the unreadable settings of the home folder
  const planned = await runCell({ cells, cell: 'haiku-xhigh', task: 'h07', work, dryRun: true, env: { PATH: '/x', HOME: emptyHome } });
  for (const name of ['TMPDIR', 'TMPPREFIX', 'GIT_CONFIG_GLOBAL', 'HTTPS_PROXY', 'NO_PROXY', 'CLAUDE_CODE_TMPDIR']) assert.ok(planned.envNames.includes(name), name);
  assert.deepEqual([planned.promptVia, planned.argv.some((arg) => /^<prompt/.test(arg))], ['stdin', false], 'the prompt is in no command line');
  assert.equal(lines.some((line) => /dangerous|bypass/i.test(line)), false);
  assert.equal(lines.some((line) => line.includes(work) || line.includes(homedir()) || line.includes(here)), false, 'no local path in a printed command line');
  assert.equal(existsSync(work), false);

  const cli = spawnSync(process.execPath, [join(here, 'run-stage.mjs'), '--stage', '1', '--work', work, '--dry-run', '--only-cell', 'opus-high,sol-high'], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, new RegExp(`stage 1: 20 planned run\\(s\\), at most 1 claude and 1 codex at once, timeout 45 min, compaction at 250000 tokens, benchmark ${BENCHMARK_VERSION}`));
  assert.equal(cli.stdout.split('\n').filter((line) => /^\[(claude|codex)\] /.test(line)).length, 20);
  assert.match(cli.stdout, /nothing was started, nothing was written/);
  assert.equal(existsSync(work), false);
  const byModel = spawnSync(process.execPath, [join(here, 'run-stage.mjs'), '--stage', '0', '--work', work, '--dry-run', '--only-model', 'fable,astra'], { encoding: 'utf8' });
  assert.deepEqual(byModel.stdout.split('\n').filter((line) => /^\[/.test(line)).map((line) => line.split(' ')[1]), ['fable-high', 'astra-high']);
  const inside = spawnSync(process.execPath, [join(here, 'run-stage.mjs'), '--stage', '0', '--work', join(here, 'w'), '--dry-run'], { encoding: 'utf8' });
  assert.equal(inside.status, 1);
  assert.match(inside.stderr, /inside a git repository/);
  const noLedger = spawnSync(process.execPath, [join(here, 'run-stage.mjs'), '--stage', '0', '--work', work], { encoding: 'utf8' });
  assert.equal(noLedger.status, 1);
  assert.match(noLedger.stderr, /--results is required/);
  const noCopies = spawnSync(process.execPath, [join(here, 'run-stage.mjs'), '--stage', '0', '--work', work, '--results', join(work, 'r')], { encoding: 'utf8' });
  assert.equal(noCopies.status, 1);
  assert.match(noCopies.stderr, /--copies is required/);
  if (!existsSync(join(here, 'FROZEN.json'))) {
    const real = spawnSync(process.execPath, [join(here, 'run-stage.mjs'), '--stage', '1', '--work', work, '--copies', `${work}-copies`, '--results', join(work, 'r')], { encoding: 'utf8' });
    assert.equal(real.status, 1);
    assert.match(real.stderr, /needs the freeze record/);
    assert.equal(existsSync(work), false);
  }
});

// ---- report and hypothesis rules ---------------------------------------------------------------------------------

test('reading rules: a pass difference of 1 per replicate and a cost ratio below 1.2 are not differences', () => {
  assert.deepEqual([0, 1, -1, 2, -2].map((d) => passRelation(d, 1)), ['same', 'indistinct', 'indistinct', 'more', 'fewer']);
  assert.deepEqual([2, -2, 3, -3].map((d) => passRelation(d, 2)), ['indistinct', 'indistinct', 'more', 'fewer']);
  const r = (lower, upper = lower) => ({ lower, upper });
  assert.deepEqual([costSide(r(1.19)), costSide(r(1.2)), costSide(r(1.1, 1.3)), costSide(null)], ['below', 'atLeast', null, null]);
  assert.deepEqual([costBand(r(0.83)), costBand(r(1 / 1.2)), costBand(r(0.9)), costBand(r(1.2)), costBand(r(0.8, 0.9)), costBand(null)], ['cheaper', 'cheaper', 'band', 'dearer', null, null]);
  assert.deepEqual(ratioOf({ lower: 2, upper: 3 }, { lower: 1, upper: 2 }), { lower: 1, upper: 3, micro: { testLower: 2000000, testUpper: 3000000, baseLower: 1000000, baseUpper: 2000000 } });
  assert.equal(ratioOf({ lower: 1, upper: 1 }, null), null);
  // Exactly 1.2 and exactly 1/1.2 fall on the side the rule names, whatever the floating-point quotient is: the
  // comparison is a cross-multiplication of whole micro-dollars. (618 / 515 and 1218 / 1015 are 1.2; as doubles they are not.)
  const exact = (test, base) => ratioOf({ lower: test / 1e6, upper: test / 1e6 }, { lower: base / 1e6, upper: base / 1e6 });
  assert.deepEqual(READING_RULES.costRatioFraction, [6, 5]);
  assert.equal(READING_RULES.costRatioFraction[0] / READING_RULES.costRatioFraction[1], READING_RULES.costRatio);
  for (const [test, base] of [[618, 515], [1218, 1015], [1236, 1030], [6, 5], [1200000, 1000000], [4200000, 3500000]]) {
    assert.deepEqual([costSide(exact(test, base)), costBand(exact(test, base))], ['atLeast', 'dearer'], `${test}/${base} is 1.2: at least 1.2`);
    assert.deepEqual([costSide(exact(test - 1, base)), costBand(exact(test - 1, base))], ['below', 'band'], `${test - 1}/${base} is below 1.2`);
    assert.deepEqual([costSide(exact(base, test)), costBand(exact(base, test))], ['below', 'cheaper'], `${base}/${test} is 1/1.2: cheaper`);
    assert.equal(costBand(exact(base + 1, test)), 'band', `${base + 1}/${test} is above 1/1.2`);
    assert.equal(RULES.higherEffortWorthIt(0, exact(test, base), 1), 'not supported');
    assert.equal(RULES.higherEffortWorthIt(0, exact(test - 1, base), 1), 'supported');
    assert.equal(RULES.cheaperAndNotWorse(0, exact(base, test), 1), 'supported');
    assert.equal(RULES.cheaperAndNotWorse(0, exact(base + 1, test), 1), 'not distinguishable');
    assert.equal(RULES.notWorseAndCostBelow(0, exact(test, base), 1), 'not supported');
  }
  // bounds that touch the threshold from one side only are not a verdict
  assert.equal(costSide(ratioOf({ lower: 0.000617, upper: 0.000618 }, { lower: 0.000515, upper: 0.000515 })), null);
  assert.equal(costBand(ratioOf({ lower: 0.000515, upper: 0.000516 }, { lower: 0.000618, upper: 0.000618 })), null);

  const H1 = RULES.higherEffortWorthIt;
  assert.deepEqual([H1(2, null, 1), H1(1, r(1), 1), H1(-1, r(1), 1), H1(-2, r(1), 1), H1(0, r(1.19), 1), H1(0, r(1.2), 1), H1(0, r(1.1, 1.3), 1), H1(0, null, 1)],
    ['supported', 'not distinguishable', 'not distinguishable', 'not supported', 'supported', 'not supported', 'not computable', 'not computable']);
  const H2 = RULES.cheaperAndNotWorse;
  assert.deepEqual([H2(0, r(0.5), 1), H2(1, r(0.5), 1), H2(0, r(0.9), 1), H2(0, r(1.3), 1), H2(-1, r(0.1), 1), H2(-2, r(0.1), 1), H2(0, null, 1)],
    ['supported', 'supported', 'not distinguishable', 'not supported', 'not distinguishable', 'not supported', 'not computable']);
  const H3 = RULES.morePasses;
  assert.deepEqual([H3(2), H3(1), H3(0), H3(-1), H3(-3)], ['supported', 'not distinguishable', 'not supported', 'not distinguishable', 'not supported']);
  const H4 = RULES.lowerEffortNotWorse;
  assert.deepEqual([H4(0), H4(1), H4(3), H4(-1), H4(-2)], ['supported', 'supported', 'supported', 'not distinguishable', 'not supported']);
  const H5 = RULES.notWorseAndCostBelow;
  assert.deepEqual([H5(0, r(1.1), 1), H5(0, r(1.25), 1), H5(-1, r(0.5), 1), H5(-2, r(0.5), 1), H5(1, null, 1)], ['supported', 'not supported', 'not distinguishable', 'not supported', 'not computable']);
  const H6 = RULES.samePasses;
  assert.deepEqual([H6(0), H6(1), H6(-1), H6(2), H6(-2)], ['supported', 'not distinguishable', 'not distinguishable', 'not supported', 'supported']);
  assert.equal(RULES.referenceOnly(), 'not computable');
  for (const h of cells.hypotheses) assert.equal(typeof RULES[h.rule], 'function', `${h.id} has a rule`);
  assert.deepEqual(COST_RULES, ['higherEffortWorthIt', 'cheaperAndNotWorse', 'notWorseAndCostBelow'], 'the rules that read the cost ratio');
});

const HEX = 'c'.repeat(64);
/** One ledger line as run-cell.mjs writes it, for a result that was never run. */
function ledgerRun(cell, task, fields = {}) {
  const info = cellInfo(cells, cell);
  const { passed = true, usd = 1, lowerUsd = usd, upperUsd = usd, status = passed ? 'passed' : 'failed', rep = 1, attempt = 1, smoke = false, version = BENCHMARK_VERSION, fingerprint = RECORDED_FINGERPRINT,
    infraReason = null, compactions = 0, requestsOver272k = 0, ...rest } = fields;
  const scored = status !== 'infrastructure-failure';
  return { schema: 1, kind: 'run', runId: [cell, task, rep, attempt, version, smoke].join('.'), benchmarkVersion: version, benchmarkFingerprint: fingerprint, harnessVersion: HARNESS_VERSION, smoke, cell, model: info.modelId, vendor: info.vendor,
    tier: info.tier, effort: info.effort, cli: info.cli, cliVersion: '9.9.9', task, size: sizeOf(cells, task), rep, attempt, status, statusDetail: null, infraReason, pass: scored ? passed : null, failedChecks: scored ? (passed ? [] : ['hidden: x']) : null,
    checks: 3, unattributedChanges: 0, verdictSource: scored ? { step: 'checker', checkersSha256: HEX, checkOutputSha256: HEX, afterSolverExit: true, onReadOnlySnapshot: true } : null,
    taskSet: { tasks: cells.tasks.length, sizes: Object.fromEntries(Object.entries(cells.sizes).map(([name, ids]) => [name, ids.length])) }, timeoutMinutes: cells.run.timeoutMinutes, rerunOfUncounted: false,
    tokens: { granularity: 'request', requests: 3, input: 100, output: 1000, cacheRead: 0, cacheWrite: 0, reasoningOutput: null, inputIncludesCacheRead: false, outputGap: info.cli === 'claude' ? 0 : null,
      rolloutSumMatchesTotal: info.cli === 'codex' ? true : null, rolloutMatchesStream: info.cli === 'codex' ? true : null },
    cost: { usd: lowerUsd === upperUsd ? lowerUsd : null, lowerUsd, upperUsd, notes: [] }, priceVersion: '2026-11-26.1+abcdefabcdef', wallSeconds: 60, timedOut: status === 'timeout', compactions, maxRequestInputTokens: 5000,
    thresholdCrossings: { requestsAbove272k: requestsOver272k, requestsAbove100k: 0, priceTier: prices.models[info.price].tier ? { above: prices.models[info.price].tier.above, requests: 0 } : null },
    startedAt: '2026-11-27T01:02:03.000Z', promptSha256: HEX, streamSha256: HEX, rolloutSha256: null, verification: { modelOk: true, effortOk: true, observedModels: [info.modelId], observedEfforts: [info.effort], problems: [], warnings: [] },
    audit: { verdict: status === 'contaminated' ? 'contaminated' : status === 'needs-review' ? 'needs-review' : 'clean', toolUses: 4, contaminated: status === 'contaminated' ? { checker: 1 } : {}, unclassified: status === 'needs-review' ? { 'outside path': 1 } : {} }, privateTaskSet: false, ...rest };
}

test('report: built from the ledger only: per-cell numbers, split by size, mechanical verdicts, stage 3 plan, Korean Markdown; no path in the output', () => {
  const lines = [];
  const add = (cell, task, fields) => lines.push(ledgerRun(cell, task, fields));
  const fill = (cell, { fail = [], usd = 1, ...rest } = {}) => { for (const task of cells.tasks) add(cell, task, { passed: !fail.includes(task), usd, ...rest }); };
  fill('sonnet-high', { usd: 1 }); fill('sonnet-xhigh', { usd: 1.1 });               // H1 sonnet: same passes, ratio 1.1 -> supported
  fill('terra-high', { fail: ['h15', 'h16', 'h01'], usd: 1 }); fill('terra-xhigh', { usd: 3 }); // H1 terra: +3 -> supported
  fill('haiku-xhigh', { usd: 0.2, fail: ['h15'] });                                     // H2 haiku: small tasks all pass, ratio 0.18 -> supported
  fill('luna-max', { usd: 2.9, fail: ['h07'] }); fill('luna-xhigh', { usd: 1, fail: ['h07', 'h09', 'h11'] }); // H2 luna: -1 on small -> not distinguishable; H3: +2 -> supported
  fill('opus-high', { usd: 4 }); fill('opus-medium', { usd: 2, fail: ['h16', 'h15'] }); // H4 opus: -2 -> not supported
  fill('sol-high', { usd: 2 }); fill('sol-medium', { lowerUsd: 3.3, upperUsd: 3.9 });   // H4 sol: supported; H5: ratio 1.1..1.3 vs terra-xhigh -> not computable
  fill('fable-high', { usd: 9 });                                                       // H6 claude: same -> supported
  for (const task of cells.tasks.filter((t) => t !== 'h18')) add('astra-high', task, { usd: 9 });
  add('astra-high', 'h18', { status: 'infrastructure-failure', infraReason: 'limit' });
  add('astra-high', 'h18', { status: 'infrastructure-failure', infraReason: 'limit', attempt: 2 }); // H6 codex: not computable
  add('haiku-xhigh', 'h07', { status: 'misconfigured', smoke: true });
  add('haiku-high', 'h07', { status: 'misconfigured', passed: true });
  add('haiku-high', 'h09', { status: 'contaminated', passed: true });
  add('haiku-high', 'h11', { status: 'needs-review', passed: true });
  Object.assign(lines.find((line) => line.cell === 'sonnet-xhigh' && line.task === 'h15'), { compactions: 2, thresholdCrossings: { requestsAbove272k: 1, requestsAbove100k: 0, priceTier: null } });
  add('sonnet-xhigh', 'h15', { passed: false, usd: 50, attempt: 2 });                    // a line after a counted one: listed as a rerun, never used
  add('haiku-high', 'h01', { status: 'contaminated', passed: true });
  add('haiku-high', 'h01', { usd: 0.3, attempt: 2, rerunOfUncounted: true });           // a rerun after an attempt that was not counted: used, and shown
  add('opus-high', 'h03', { status: 'infrastructure-failure', infraReason: 'limit' });   // a line the fill above put after: see the order below
  lines.splice(lines.findIndex((line) => line.cell === 'opus-high' && line.task === 'h03'), 0, lines.pop());
  Object.assign(lines.find((line) => line.cell === 'opus-high' && line.task === 'h03' && line.status === 'passed'), { attempt: 2 });
  Object.assign(lines.find((line) => line.cell === 'fable-high' && line.task === 'h05'), { statusDetail: 'cli-error' });
  Object.assign(lines.find((line) => line.cell === 'fable-high' && line.task === 'h01').cost, { usd: null, lowerUsd: null, upperUsd: null, notes: ['1 assistant message(s) without usage: no cost'] });

  const records = collect(lines);
  const haiku = aggregate(records, 'haiku-xhigh', cells.tasks);
  assert.deepEqual([haiku.passed, haiku.counted, haiku.complete, haiku.cost, haiku.priceTierAbove, haiku.requestsOverPriceTier], [9, 10, true, { lower: 2, upper: 2 }, 100000, 0]);
  assert.equal(aggregate(records, 'haiku-xhigh', cells.sizes.small).passed, 3);
  const astra = aggregate(records, 'astra-high', cells.tasks);
  assert.deepEqual([astra.counted, astra.complete, astra.infraAttempts, astra.notCounted], [9, false, 2, [{ task: 'h18', rep: 1, status: 'infrastructure-failure', reason: 'limit' }]]);
  assert.equal(aggregate(records, 'haiku-high', ['h07', 'h09', 'h11']).counted, 0, 'a misconfigured, contaminated or needs-review run is never counted, even when the checker passed it');
  const sonnet = aggregate(records, 'sonnet-xhigh', cells.tasks);
  assert.deepEqual([sonnet.runsCompacted, sonnet.requestsOver272k, sonnet.passed, sonnet.cost], [1, 1, 10, { lower: 11, upper: 11 }], 'the first settled line is the result: the rerun that failed at $50 changes nothing');
  assert.deepEqual(records.find((r) => r.cell === 'sonnet-xhigh' && r.task === 'h15').rerunsIgnored, [{ attempt: 2, status: 'failed' }]);
  const redone = records.find((r) => r.cell === 'haiku-high' && r.task === 'h01');
  assert.deepEqual([redone.final.status, redone.final.attempt, redone.final.rerunOfUncounted, redone.earlierUncounted, redone.rerunsIgnored], ['passed', 2, true, ['contaminated'], []]);
  const afterInfra = records.find((r) => r.cell === 'opus-high' && r.task === 'h03');
  assert.deepEqual([afterInfra.final.status, afterInfra.infraAttempts, afterInfra.earlierUncounted], ['passed', 1, []], 'a repeat after an infrastructure failure is the rule, not a deviation');
  const fable = aggregate(records, 'fable-high', cells.tasks);
  assert.deepEqual([fable.passed, fable.counted, fable.cliErrors, fable.cost], [10, 10, 1, null], 'a counted run without a cost makes the cost of the cell unknown, never smaller');
  assert.equal(aggregate(records, 'opus-high', cells.tasks, [1], null).complete, false, 'no denominator, nothing is complete');
  assert.ok(Math.abs(aggregate(records, 'sonnet-xhigh', cells.tasks).cost.lower * 1e6 - 11000000) < 1e-6, 'sums are whole micro-dollars: ten times 1.1 is 11');
  assert.equal(aggregate(records, 'sol-medium', cells.sizes.large).cost.upper, 7.8);
  assert.deepEqual([aggregate(records, 'sol-high', cells.tasks).cliVersions, aggregate(records, 'sol-high', cells.tasks).dates], [['9.9.9'], ['2026-11-27']]);

  const verdicts = Object.fromEntries(evaluateHypotheses(records, cells).map((h) => [`${h.hypothesis} ${h.test}`, h.verdict]));
  assert.deepEqual(verdicts, {
    'H1 sonnet-xhigh': 'supported', 'H1 terra-xhigh': 'supported', 'H2 haiku-xhigh': 'supported', 'H2 luna-max': 'not distinguishable', 'H3 luna-max': 'supported',
    'H4 opus-medium': 'not supported', 'H4 sol-medium': 'supported', 'H5 sol-medium': 'not computable', 'H6 fable-high': 'supported', 'H6 astra-high': 'not computable', 'H7 fable-high': 'not computable',
  });
  const plan = stage3Plan(records, cells);
  assert.deepEqual(plan.pairs.map((p) => `${p.hypothesis} ${p.test}`), ['H1 sonnet-xhigh', 'H2 luna-max'], 'H5 would exceed the cap of 40 and is left out');
  assert.deepEqual(plan.leftOut.map((p) => `${p.hypothesis} ${p.test}`), ['H5 sol-medium']);
  assert.equal(plan.runs.length, 26);
  assert.ok(plan.runs.every((run) => run.rep === 2) && plan.runs.length <= cells.run.stage3MaxRuns);
  assert.deepEqual(planStage(cells, 3, records).length, 26);

  const report = buildReport(lines, cells, { freeze: freezeState() });
  const text = formatReport(report), markdown = formatMarkdown(report);
  for (const out of [text, markdown, JSON.stringify(report)]) { assert.equal(localPathIn(out), null); assert.equal(out.includes(homedir()) || out.includes(here), false); }
  // what the reader of a table must be told
  assert.equal(report.schema, 3);
  assert.match(text, /^Freeze record: (as frozen|NOT as frozen): /m);
  assert.match(markdown, /^고정 기록: /m);
  assert.match(formatReport(buildReport(lines, cells)), /^Freeze record: not checked by this call$/m);
  assert.match(text, /one observation, not an estimate/);
  assert.match(markdown, /관찰 한 번이고 추정이 아닙니다/);
  const section = report.versions[0];
  assert.deepEqual(section.reruns, [{ cell: 'sonnet-xhigh', task: 'h15', rep: 1, usedAttempt: 1, usedStatus: 'passed', ignored: ['attempt 2 failed'], after: [] }, { cell: 'haiku-high', task: 'h01', rep: 1, usedAttempt: 2, usedStatus: 'passed', ignored: [], after: ['contaminated'] }]);
  assert.deepEqual(section.cliErrors, [{ cell: 'fable-high', task: 'h05', rep: 1, status: 'passed' }]);
  assert.deepEqual(section.countedWithoutCost, [{ cell: 'fable-high', task: 'h01', rep: 1, notes: ['1 assistant message(s) without usage: no cost'] }]);
  assert.match(text, /Reruns \(a deviation from one run per cell and task\)/);
  assert.match(markdown, /^### 다시 실행한 기록 /m);
  assert.match(markdown, /^### 비용을 계산하지 못한 실행$/m);
  const byId = Object.fromEntries(section.hypotheses.map((h) => [`${h.hypothesis} ${h.test}`, h]));
  assert.deepEqual([byId['H1 sonnet-xhigh'].decidedBy, byId['H1 terra-xhigh'].decidedBy, byId['H5 sol-medium'].decidedBy, byId['H3 luna-max'].decidedBy], ['cost', 'passes', null, 'passes']);
  assert.equal(byId['H1 sonnet-xhigh'].secondReplicate, 'selected by the stage 3 rule, not run');
  assert.match(text, /cost, 1 replicate\(s\): one observation; selected by the stage 3 rule, not run/);
  assert.ok(section.hypotheses.every((h) => h.registered === (report.freeze.ok || existsSync(join(here, 'FROZEN.json')) ? h.registered : 'no freeze record')));
  assert.deepEqual(evaluateHypotheses(records, cells, ['H1', 'H2']).map((h) => h.registered).filter((v, i, a) => a.indexOf(v) === i), ['frozen', 'added after the freeze'], 'a hypothesis the freeze record does not know is labelled');
  assert.deepEqual(report.versions.map((v) => v.benchmarkVersion), [BENCHMARK_VERSION]);
  assert.match(text, /descriptive only/);
  assert.match(text, /no model graded anything/);
  assert.match(text, /haiku-xhigh\s+claude-haiku-5-5\s+xhigh\s+9\.9\.9\s+2026-11-27\s+9\/10\s+10\/10\s+\$2\.0000/);
  assert.match(text, /sol-medium\s+gpt-6\.2-sol\s+medium\s+9\.9\.9\s+2026-11-27\s+10\/10\s+10\/10\s+\$33\.0000\.\.\$39\.0000/);
  assert.match(text, /small tasks \(3: h07 h09 h11\)/);
  assert.match(text, /Stage 0 \(smoke, never counted\)/);
  assert.match(text, /haiku-high\s+h07\s+1\s+1\s+misconfigured/);
  assert.match(text, /haiku-high\s+h09\s+1\s+1\s+contaminated\s+checker/);
  assert.match(text, /haiku-high\s+h11\s+1\s+1\s+needs-review\s+outside path/);
  assert.match(text, /H7 reference: .*\$8\.80, \$10\.17, \$11\.87/);
  assert.match(text, /fable-high\s+claude-fable-5-2\s+high\s+9\.9\.9\s+2026-11-27\s+10\/10\s+10\/10\s+n\/a/, 'a cell with one unpriced run shows no cost');
  assert.match(markdown, /^## 벤치마크 `ts2dev-cell-1`$/m);
  assert.match(markdown, /^### 전체 과제, 1회차 \(10\)$/m);
  assert.match(markdown, /^\| 칸 \| 모델 \| effort \| CLI 버전 \| 실행 날짜 \| 통과 \| 집계한 실행 \| 비용\(정가\) \|/m);
  assert.match(markdown, /^\| haiku-xhigh \| claude-haiku-5-5 \| xhigh \| 9\.9\.9 \| 2026-11-27 \| 9\/10 \| 10\/10 \| \$2\.0000 \| 10000 \| 600 \| 0 \| 0 \| 0 \(>100000\) \| 0 \| 0 \| n\/a \|$/m);
  assert.match(markdown, /^### 가설 판정$/m);
  assert.match(markdown, /^\| H5 \| terra-xhigh \| sol-medium \| all \| 1 \| 10 \| 10 \| .* \| not computable \(/m);
  assert.match(markdown, /^### 3단계 계획$/m);
  assert.match(markdown, /어떤 모델도 채점하지 않았습니다/);
  for (const line of markdown.split('\n').filter((l) => l.startsWith('|'))) assert.equal(line.endsWith('|'), true);

  const dir = temp();
  writeFileSync(join(dir, LEDGER_FILE), lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
  const cli = spawnSync(process.execPath, [join(here, 'report.mjs'), '--results', dir, '--json'], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).versions[0].hypotheses.length, 11);
  const md = spawnSync(process.execPath, [join(here, 'report.mjs'), '--ledger', join(dir, LEDGER_FILE), '--markdown', '--out', join(dir, 'tables.md')], { encoding: 'utf8' });
  assert.equal(md.status, 0, md.stderr);
  assert.equal(readFileSync(join(dir, 'tables.md'), 'utf8'), markdown, 'the Markdown file is regenerated from the ledger, byte for byte');

  // a person's decision about a needs-review run is a ledger line of its own
  const review = (decision, ...more) => spawnSync(process.execPath, [join(here, 'audit.mjs'), '--review', '--results', dir, '--run', ledgerRun('haiku-high', 'h11').runId, '--decision', decision, '--note', 'read the stream: a note file of the project', ...more], { encoding: 'utf8' });
  const openly = review('cleared');
  assert.equal(openly.status, 1, 'a decision by run id is not blind and is recorded only when it is asked for as such');
  assert.match(openly.stderr, /not blind/);
  assert.equal(review('cleared', '--not-blind').status, 0);
  assert.equal(review('contaminated', '--not-blind').status, 1, 'one review per run');
  const reviewed = collect(ledgerOf(dir)).find((r) => r.cell === 'haiku-high' && r.task === 'h11');
  assert.deepEqual([reviewed.final.status, reviewed.final.reviewed], ['passed', 'cleared']);
  assert.equal(reviewed.final.reviewBlind, false, 'a decision recorded by run id was made with the verdict in sight');
  // what an audit verdict rests on reaches the report: the runs that rest on the enforced read restriction, and the refused attempts
  const onEnforcement = { verdict: 'clean', basis: 'enforced-read-restriction', toolUses: 4, contaminated: {}, unclassified: {}, enforced: true, narrowedByEnforcement: { 'inline code': 3, 'dynamic path': 1 }, deniedAttempts: 0 };
  const basisLines = [ledgerRun('sonnet-xhigh', 'h07', { audit: onEnforcement }), ledgerRun('sonnet-xhigh', 'h09'), ledgerRun('sonnet-xhigh', 'h07', { smoke: true, audit: { ...onEnforcement, deniedAttempts: 2 } }),
    ledgerRun('haiku-xhigh', 'h07', { status: 'needs-review' }), { schema: 1, kind: 'review', runId: ledgerRun('haiku-xhigh', 'h07').runId, decision: 'cleared', note: 'x', verdictVisibleToReviewer: false, blindPacket: 'pk-0123456789ab' }];
  const basisSection = buildReport(basisLines, cells).versions[0];
  assert.deepEqual(basisSection.auditOnEnforcement, [{ cell: 'sonnet-xhigh', task: 'h07', rep: 1, status: 'passed', narrowed: { 'inline code': 3, 'dynamic path': 1 }, deniedAttempts: 0 }]);
  assert.deepEqual(basisSection.reviewed.map((r) => [r.cell, r.decision, r.blind]), [['haiku-xhigh', 'cleared', true]]);
  const basisText = formatReport(buildReport(basisLines, cells));
  assert.match(basisText, /Counted runs whose review was narrowed by the enforced read restriction/);
  assert.match(basisText, /clean; enforced read restriction \(guarded roots ruled out for: inline code 3, dynamic path 1\); denied attempts 2/);

  // A decision about a stage 0 run changes the status the report shows, so the report shows the decision too, and
  // whether it was made blind. One cleared from a packet, one cleared with the outcome in view.
  const smokeLines = [ledgerRun('haiku-xhigh', 'h07', { smoke: true, status: 'needs-review' }), ledgerRun('sonnet-xhigh', 'h07', { smoke: true, status: 'needs-review' }), ledgerRun('opus-high', 'h07', { smoke: true }),
    { schema: 1, kind: 'review', runId: ledgerRun('haiku-xhigh', 'h07', { smoke: true }).runId, decision: 'cleared', note: 'x', verdictVisibleToReviewer: false, blindPacket: 'pk-0123456789ab' },
    { schema: 1, kind: 'review', runId: ledgerRun('sonnet-xhigh', 'h07', { smoke: true }).runId, decision: 'cleared', note: 'x', verdictVisibleToReviewer: true }];
  const smokeSection = buildReport(smokeLines, cells).versions[0];
  assert.deepEqual(smokeSection.smoke.map((row) => [row.cell, row.status, row.reviewed, row.reviewBlind]), [['haiku-xhigh', 'passed', 'cleared', true], ['sonnet-xhigh', 'passed', 'cleared', false], ['opus-high', 'passed', null, null]]);
  assert.deepEqual(smokeSection.reviewed.map((row) => [row.cell, row.smoke, row.decision, row.blind]), [['haiku-xhigh', true, 'cleared', true], ['sonnet-xhigh', true, 'cleared', false]], 'stage 0 runs are in the table of reviewed runs');
  const smokeText = formatReport(buildReport(smokeLines, cells));
  assert.match(smokeText, /haiku-xhigh\s+h07\s+passed\s+cleared \(blind\)/);
  assert.match(smokeText, /sonnet-xhigh\s+h07\s+passed\s+cleared \(NOT blind\)/);
  assert.match(smokeText, /opus-high\s+h07\s+passed\s+-\s/);
  assert.match(smokeText, /Runs a person reviewed[\s\S]*sonnet-xhigh\s+h07\s+1\s+yes\s+cleared\s+passed\s+NO: decided with the outcome in view/);
  const smokeMd = formatMarkdown(buildReport(smokeLines, cells));
  assert.match(smokeMd, /\| 칸 \| 과제 \| 상태 \| 검토 \|/);
  assert.match(smokeMd, /### 검토한 실행[\s\S]*\| 0단계 \|[\s\S]*\| haiku-xhigh \| h07 \| 1 \| yes \| cleared \| passed \| yes \|/);
  assert.equal(/NOT the fingerprint|기록한 지문이 아닙니다/.test(smokeText + smokeMd), false);
  // Lines that carry the current version name with a fingerprint version.json does not record were made before what
  // is measured changed: the report says so instead of showing them as the current version without a word.
  const stale = smokeLines.map((line) => (line.kind === 'run' ? { ...line, benchmarkFingerprint: 'a'.repeat(64) } : line));
  assert.equal(buildReport(stale, cells).versions[0].fingerprintIsRecorded, false);
  assert.match(formatReport(buildReport(stale, cells)), /fingerprint aaaaaaaaaaaa - NOT the fingerprint version\.json records for this version/);
  assert.match(formatMarkdown(buildReport(stale, cells)), /지문: `aaaaaaaaaaaa` — \*\*`version\.json`이 이 버전 이름에 기록한 지문이 아닙니다\.\*\*/);
  assert.equal(spawnSync(process.execPath, [join(here, 'audit.mjs'), '--review', '--results', dir, '--run', ledgerRun('haiku-high', 'h09').runId, '--decision', 'cleared', '--note', 'x'], { encoding: 'utf8' }).status, 1, 'a contaminated run cannot be cleared');

  // Replicate 2 (rule R3). A pair the stage 3 rule selected is not read from replicate 1 alone once replicate 2 has
  // any line: until both cells are complete on it the verdict is "not computable", whatever replicate 1 said.
  const h2Before = evaluateHypotheses(collect(lines), cells).find((h) => h.hypothesis === 'H2' && h.test === 'luna-max');
  assert.deepEqual([h2Before.verdict, h2Before.replicates, h2Before.secondReplicate], ['not distinguishable', 1, 'selected by the stage 3 rule, not run']);
  const second = [];
  for (const cell of ['luna-max', 'luna-xhigh', 'terra-xhigh']) for (const task of cells.tasks) second.push(ledgerRun(cell, task, { passed: cell !== 'luna-xhigh' || task !== 'h07', usd: 1, rep: 2 }));
  const partial = (keep) => evaluateHypotheses(collect([...lines, ...second.filter(keep)]), cells);
  const of = (list, id) => list.find((h) => h.hypothesis === id && h.test === 'luna-max');
  const one = partial((line) => line.cell === 'luna-max' && line.task === 'h09');
  assert.deepEqual([of(one, 'H2').verdict, of(one, 'H2').secondReplicate, of(one, 'H2').replicates], ['not computable', 'incomplete', 2], 'one line of replicate 2 is enough to stop the fallback');
  assert.match(of(one, 'H2').why, /replicate 2 was started for this pair and is not complete: .*terra-xhigh\/h07/);
  const almost = partial((line) => !(line.cell === 'terra-xhigh' && line.task === 'h11'));
  assert.deepEqual([of(almost, 'H2').verdict, of(almost, 'H2').why.endsWith('not complete: terra-xhigh/h11')], ['not computable', true]);
  const failedInfra = evaluateHypotheses(collect([...lines, ...second.filter((line) => !(line.cell === 'terra-xhigh' && line.task === 'h11')), ledgerRun('terra-xhigh', 'h11', { rep: 2, status: 'infrastructure-failure', infraReason: 'limit' })]), cells);
  assert.equal(of(failedInfra, 'H2').verdict, 'not computable', 'a replicate-2 run that was not counted leaves the pair unread');
  assert.deepEqual([of(one, 'H3').verdict, of(one, 'H3').replicates], ['supported', 1], 'a pair the stage 3 rule did not select keeps its replicate-1 reading');
  // both cells complete on both replicates: the pair is read over both, with a threshold of 2 passes
  lines.push(...second);
  const both = evaluateHypotheses(collect(lines), cells);
  const h3 = of(both, 'H3');
  assert.deepEqual([h3.replicates, h3.basePassed, h3.testPassed, h3.of, h3.verdict, h3.secondReplicate], [2, 16, 19, 20, 'supported', 'read']);
  assert.deepEqual([of(both, 'H2').replicates, of(both, 'H2').secondReplicate], [2, 'read']);
  assert.match(formatReport(buildReport(lines, cells)), /Replicate 2 \(stage 3\)/);
  cleanup(dir);
});

test('report: refuses a verdict the checker step did not produce', () => {
  const good = ledgerRun('opus-high', 'h07');
  assert.equal(lineProblem(good), null);
  const cases = [
    [{ verdictSource: null }, /not produced by the checker step/],
    [{ verdictSource: { ...good.verdictSource, step: 'solver-report' } }, /not produced by the checker step/],
    [{ verdictSource: { ...good.verdictSource, checkOutputSha256: 'none' } }, /not produced by the checker step/],
    [{ verdictSource: { ...good.verdictSource, afterSolverExit: false } }, /after the solver exited/],
    [{ verdictSource: { ...good.verdictSource, onReadOnlySnapshot: false } }, /read-only snapshot/],
    [{ pass: false }, /contradicts the checker verdict/],
    [{ pass: null }, /without a checker verdict/],
    [{ status: 'solved' }, /unknown status/],
    [{ kind: 'note' }, /neither a run line nor a review line/],
    [{ benchmarkFingerprint: 'pending' }, /no benchmark version or fingerprint/],
    // a line that contradicts itself is not counted because its status says so
    [{ verification: { ...good.verification, modelOk: false } }, /without a confirmed model, or with an effort/],
    [{ verification: { ...good.verification, effortOk: null } }, /an effort that is neither observed nor established as requested/],
    [{ verification: undefined }, /without a confirmed model, or with an effort/],
    [{ verification: { ...good.verification, problems: ['1 plugin(s) in the session'] } }, /with a verification problem/],
    [{ audit: { ...good.audit, verdict: 'contaminated' } }, /status passed with an audit verdict of contaminated/],
    [{ audit: { ...good.audit, verdict: 'needs-review' } }, /status passed with an audit verdict of needs-review/],
    [{ audit: undefined }, /with an audit verdict of nothing/],
    [{ status: 'needs-review' }, /status needs-review with an audit verdict of clean/],
    [{ timeoutMinutes: undefined }, /a scored run without its time limit/],
    [{ timeoutMinutes: 0 }, /a scored run without its time limit/],
  ];
  for (const [change, why] of cases) {
    assert.match(lineProblem({ ...good, ...change }), why);
    assert.throws(() => buildReport([ledgerRun('opus-high', 'h01'), { ...good, ...change }], cells), /the ledger is refused: line 2: /);
  }
  assert.equal(lineProblem(ledgerRun('opus-high', 'h07', { status: 'infrastructure-failure', infraReason: 'limit' })), null, 'a run without a verdict needs no verdict source');
  assert.match(lineProblem({ ...ledgerRun('opus-high', 'h07', { status: 'infrastructure-failure' }), pass: true }), /not produced by the checker step/, 'a verdict without its source is refused whatever the status');
  // the ledger as a whole
  const run = (cell, task, fields) => ledgerRun(cell, task, fields);
  const refused = (list, why) => assert.throws(() => buildReport(list, cells), why);
  refused([run('opus-high', 'h07'), run('opus-high', 'h07')], /attempt 1 follows attempt 1 \(an attempt number is used once, in order\)/);
  refused([run('opus-high', 'h07', { attempt: 2 }), run('opus-high', 'h07', { attempt: 1, status: 'infrastructure-failure' })], /attempt 1 follows attempt 2/);
  refused([run('opus-high', 'h07'), { ...run('opus-high', 'h09'), model: 'claude-other-9' }], /cell opus-high of benchmark version .* names two models, efforts or CLIs/);
  refused([run('opus-high', 'h07'), { ...run('opus-high', 'h09'), effort: 'low' }], /names two models, efforts or CLIs/);
  refused([run('opus-high', 'h07'), run('opus-high', 'h09', { timeoutMinutes: 90 })], /two time limits \(45 and 90 minutes\)/);
  refused([run('opus-high', 'h07', { timeoutMinutes: 90 })], /ran with a time limit of 90 minutes; benchmark .* has 45/);
  assert.equal(buildReport([run('opus-high', 'h07', { smoke: true, timeoutMinutes: 5 }), run('opus-high', 'h07')], cells).versions[0].runs, 2, 'a smoke run may have another limit: it is never counted');
  const waiting = run('opus-high', 'h11', { status: 'needs-review' });
  const review = (runId, decision = 'cleared') => ({ schema: 1, kind: 'review', runId, decision, note: 'x', reviewedAt: '2026-11-28T00:00:00.000Z', verdictVisibleToReviewer: true });
  refused([waiting, review(waiting.runId), review(waiting.runId, 'contaminated')], /has two review lines: a run is reviewed once/);
  refused([waiting, review('no-such-run')], /a review line names run no-such-run, which is not in the ledger/);
  refused([run('opus-high', 'h07'), review(run('opus-high', 'h07').runId, 'contaminated')], /which does not need a review/);
  const cleared = collect([waiting, review(waiting.runId)])[0].final;
  assert.deepEqual([cleared.status, cleared.reviewed], ['passed', 'cleared']);
  // a line after a needs-review one does not replace it: the run waits for the person
  assert.deepEqual(collect([waiting, run('opus-high', 'h11', { attempt: 2 })])[0].final.status, 'needs-review');

  const dir = temp();
  writeFileSync(join(dir, LEDGER_FILE), JSON.stringify({ ...good, verdictSource: null }) + '\n');
  const cli = spawnSync(process.execPath, [join(here, 'report.mjs'), '--results', dir], { encoding: 'utf8' });
  assert.deepEqual([cli.status, cli.stdout], [1, '']);
  assert.match(cli.stderr, /the ledger is refused/);
  cleanup(dir);
});

test('report: results of different benchmark versions are never mixed in one table', () => {
  const OTHER = 'd'.repeat(64);
  const lines = [...cells.tasks.map((task) => ledgerRun('opus-high', task, { usd: 4 })), ...cells.tasks.map((task) => ledgerRun('opus-high', task, { usd: 1, version: 'ts2dev-cell-0', fingerprint: OTHER, passed: task !== 'h16' })),
    { ...ledgerRun('opus-high', 'h07', { version: 'ts2dev-cell-0', fingerprint: OTHER }), model: 'vendor-new-1', cell: 'newmodel-high', runId: 'n1' }];
  const records = collect(lines);
  assert.throws(() => aggregate(records, 'opus-high', cells.tasks), /never put into one table/);
  const report = buildReport(lines, cells);
  assert.deepEqual(report.versions.map((v) => [v.benchmarkVersion, v.current, v.runs]), [[BENCHMARK_VERSION, true, 10], ['ts2dev-cell-0', false, 11]]);
  const [now, old] = report.versions;
  assert.deepEqual([now.cells.find((c) => c.cell === 'opus-high').all.cost, old.cells.find((c) => c.cell === 'opus-high').all.cost], [{ lower: 40, upper: 40 }, { lower: 10, upper: 10 }]);
  assert.deepEqual([now.cells.find((c) => c.cell === 'opus-high').all.passed, old.cells.find((c) => c.cell === 'opus-high').all.passed], [10, 9]);
  assert.deepEqual([old.hypotheses, old.stage3], [null, null], 'hypotheses are judged within the current version only');
  assert.deepEqual(old.cells.map((c) => c.cell), ['opus-high', 'newmodel-high'], 'a cell cells.json no longer lists is still shown from its own lines');
  assert.match(formatReport(report), /=== benchmark ts2dev-cell-0 \(another benchmark version: shown apart/);
  assert.match(formatMarkdown(report), /^## 벤치마크 `ts2dev-cell-0` \(다른 벤치마크 버전\)$/m);
  assert.throws(() => collect([ledgerRun('opus-high', 'h07'), ledgerRun('opus-high', 'h09', { fingerprint: OTHER })]), /has two fingerprints/);

  // Another version: the report has only the ledger. Its denominators are the task-set sizes the lines record, not
  // the tasks that happen to have a line: three runs of a ten-task set are 3/10, and no cell is complete.
  const few = ['h07', 'h15', 'h16'].map((task) => ledgerRun('opus-high', task, { version: 'ts2dev-cell-0', fingerprint: OTHER }));
  const partial = buildReport(few, cells).versions.find((v) => v.benchmarkVersion === 'ts2dev-cell-0');
  const row = partial.cells.find((c) => c.cell === 'opus-high');
  assert.deepEqual([row.all.counted, row.all.expected, row.all.complete, row.all.passed], [3, 10, false, 3]);
  assert.deepEqual([row.small.expected, row.small.counted], [cells.sizes.small.length, 1]);
  assert.equal(partial.denominators, 'the task-set sizes recorded in the ledger lines');
  assert.match(formatReport(buildReport(few, cells)), /opus-high\s+claude-opus-5-5\s+high\s+9\.9\.9\s+2026-11-27\s+3\/10\s+3\/10/);
  // lines that do not record the sizes (an older harness): nothing is called complete, and the table says so
  const bare = few.map((line) => ({ ...line, taskSet: undefined }));
  const unknown = buildReport(bare, cells).versions.find((v) => v.benchmarkVersion === 'ts2dev-cell-0');
  assert.deepEqual([unknown.cells[0].all.expected, unknown.cells[0].all.complete, unknown.cells[0].all.counted], [null, false, 3]);
  assert.match(unknown.denominators, /^not recorded/);
  assert.match(formatReport(buildReport(bare, cells)), /\s3\/\?\s+3\/\?/);
  assert.match(formatMarkdown(buildReport(bare, cells)), /어느 칸도 다 채워졌다고 보지 않습니다/);
  // a private set records its own sizes
  const privateLines = [{ ...ledgerRun('opus-high', 'h07', { version: 'private-next-1', fingerprint: OTHER }), task: 'p-0123456789', size: 'small', taskSet: { tasks: 2, sizes: { small: 1, large: 1 } }, privateTaskSet: true }];
  const own = buildReport(privateLines, cells).versions.find((v) => v.benchmarkVersion === 'private-next-1').cells[0];
  assert.deepEqual([own.all.counted, own.all.expected, own.all.complete, own.small.expected, own.small.complete], [1, 2, false, 1, true]);
});

// ---- freeze ------------------------------------------------------------------------------------------------------

test('freeze: the pre-registered part of PROTOCOL.md excludes only the status line and the two sections filled in later', () => {
  const text = ['# t', '- 상태: 초안', '- 상태: 둘째 줄', '## 1. a', 'rule', `${FILLED_LATER[0]} (운영자)`, 'setting', '## 5. b', 'rule 2', FILLED_LATER[1], 'deviation', `${FILLED_LATER[1]}`, 'second block'].join('\n');
  assert.equal(protocolRules(text), ['# t', '- 상태: 둘째 줄', '## 1. a', 'rule', '## 5. b', 'rule 2', FILLED_LATER[1], 'second block'].join('\n'));
  const protocol = readFileSync(join(here, 'PROTOCOL.md'), 'utf8');
  for (const heading of FILLED_LATER) assert.equal(protocol.split('\n').filter((line) => line.startsWith(heading)).length, 1, `${heading} appears once`);
  assert.match(protocol, /^- 상태: /m);
  assert.notEqual(protocolRules(protocol), protocol);

  const now = snapshot();
  for (const tool of ['audit.mjs', 'claude-usage.mjs', 'codex-usage.mjs', 'lib.mjs', 'outer-sandbox.mjs', 'report.mjs', 'run-cell.mjs', 'run-stage.mjs', 'sandbox-selftest.mjs']) assert.match(now.tools[tool], /^[0-9a-f]{64}$/);
  assert.equal(Object.keys(now.tools).some((name) => name.endsWith('.test.mjs') || name === 'test-doubles.mjs' || name === 'freeze.mjs'), false);
  for (const key of ['PROTOCOL.md:rules', 'prompt.txt', 'version.json']) assert.match(now[key], /^[0-9a-f]{64}$/);
  assert.match(now.cells.benchmark, /^[0-9a-f]{64}$/);
  const declared = readJson(join(here, 'cells.json'));
  assert.deepEqual([Object.keys(now.cells.models).length, Object.keys(now.prices.models).length, Object.keys(now.cells.hypotheses).length], [Object.keys(declared.models).length, Object.keys(prices.models).length, declared.hypotheses.length]);
  // the candidate records the checker reads at score time are part of the record, and must be the ones task set 2 froze
  assert.equal(now.taskset2.candidates, readJson(join(here, '..', 'taskset-2', 'FROZEN.json')).candidates.sha256);
  assert.deepEqual(freezeProblems(now), []);
  assert.deepEqual(freezeProblems({ ...now, taskset2: { ...now.taskset2, candidates: 'x' } }), ['../taskset-2/candidates is not the tree ../taskset-2/FROZEN.json records']);
  assert.deepEqual(differences(now, { ...now, taskset2: { ...now.taskset2, candidates: 'x' } }).fixed, ['taskset2/candidates']);
  assert.match(now.taskset2.freezeId, /^[0-9a-f]{12}$/);
  assert.equal(now.taskset2.template, readJson(join(here, '..', 'taskset-2', 'FROZEN.json')).template.sha256, 'the template is the frozen one');
  assert.deepEqual(differences(now, now), { fixed: [], later: [], added: [] });
  assert.deepEqual(differences(null, now).fixed.length, 1);
  const changed = { ...now, prices: { ...now.prices, rest: 'x' }, 'PROTOCOL.md': 'y', tools: { ...now.tools, 'report.mjs': 'z' } };
  const changed2 = { ...changed, tools: { ...changed.tools, 'run-cell.mjs': 'z', 'audit.mjs': 'z' } };
  // report.mjs holds the verdict rules, the choice of replicates and the stage 3 selection: it is a fixed tool
  assert.deepEqual(READING_TOOLS, ['claude-usage.mjs', 'codex-usage.mjs']);
  assert.deepEqual(differences(now, changed), { fixed: ['prices.json (rules)', 'tools/report.mjs'], later: ['PROTOCOL.md'], added: [] }, 'a change of the report after the freeze fails the check');
  assert.deepEqual(differences(now, changed2).fixed, ['prices.json (rules)', 'tools/audit.mjs', 'tools/report.mjs', 'tools/run-cell.mjs']);
  assert.deepEqual(differences(now, { ...now, tools: { ...now.tools, 'codex-usage.mjs': 'z' } }), { fixed: [], later: ['tools/codex-usage.mjs'], added: [] }, 'a reading tool is reported, not failed');
  // the report says what state the freeze record is in, and is refused by nothing when there is none yet
  const state = freezeState();
  assert.deepEqual([state.ok, state.hypotheses === null], existsSync(join(here, 'FROZEN.json')) ? [freezeCheck().ok, false] : [false, true]);
  assert.ok(state.messages.length > 0);
  // a model added after the freeze is reported and allowed; a frozen model, the tasks or the isolation must not change
  const withModel = { ...now, cells: { ...now.cells, models: { ...now.cells.models, nova: 'n' } }, prices: { ...now.prices, models: { ...now.prices.models, 'vendor-nova-1': 'p' } } };
  assert.deepEqual(differences(now, withModel), { fixed: [], later: [], added: ['cells.json models/nova', 'prices.json models/vendor-nova-1'] });
  assert.deepEqual(differences(now, { ...now, cells: { ...now.cells, benchmark: 'b', models: { ...now.cells.models, haiku: 'h' } } }).fixed, ['cells.json (tasks, sizes, run or cli)', 'cells.json models/haiku']);
  const dir = temp(); const raw = readJson(join(here, 'cells.json'));
  writeFileSync(join(dir, 'a.json'), JSON.stringify(raw)); writeFileSync(join(dir, 'b.json'), JSON.stringify({ ...raw, note: 'another note', models: { ...raw.models, nova: { id: 'x' } } }));
  assert.equal(cellsParts(join(dir, 'a.json')).benchmark, cellsParts(join(dir, 'b.json')).benchmark);
  cleanup(dir);
});

// ---- the shapes the CLIs really write (Claude Code 2.1.x, Codex 0.172): homes, ids and names are placeholders ---------

const COPY = '/w/ws/abc/harborline';
const realCtx = () => auditContext({ project: COPY, work: '/w', copies: '/w/ws', records: '/w/records', repos: ['/h/repo'], taskset: '/h/repo/qa/ts', checkers: '/h/repo/qa/ts/checkers', home: '/h', tmp: '/tmp/claude-501',
  cliHomes: ['/h/.claude', '/h/.codex'], rootEntries: new Set(['w', 'h', 'usr', 'bin', 'tmp', 'private']) });
const builtinPlugin = (name) => ({ name, path: `/h/.claude/plugins/builtin/${name}`, source: `${name}@builtin` });
/** An init event as the CLI writes it: no effort anywhere, the built-in plugins with their source. */
const realInit = (model, extra = {}) => ({ type: 'system', subtype: 'init', cwd: COPY, session_id: 'SESSION', tools: [...cells.cli.claude.tools], mcp_servers: [], model, permissionMode: 'acceptEdits', slash_commands: [],
  apiKeySource: 'none', claude_code_version: '2.1.332', output_style: 'default', agents: ['general-purpose'], skills: [], plugins: ['cc-plugin-sec-default', 'cc-plugin-easel'].map(builtinPlugin), sandbox_enabled: false,
  original_cwd: COPY, additional_directories: [], fast_mode_state: 'off', per_turn_effort_active: true, uuid: 'UUID', ...extra });
/** An assistant row: the usage of the start of the response (input side exact, output a placeholder, no stop reason). */
const realAssistant = (model, id, usage, content = [{ type: 'text', text: 'ok' }]) => ({ type: 'assistant', message: { model, id, type: 'message', role: 'assistant', content, container: null, stop_reason: null, stop_sequence: null,
  usage: { input_tokens: usage.input, cache_creation_input_tokens: (usage.w5 ?? 0) + (usage.w1 ?? 0), cache_read_input_tokens: usage.read ?? 0, cache_creation: { ephemeral_5m_input_tokens: usage.w5 ?? 0, ephemeral_1h_input_tokens: usage.w1 ?? 0 },
    output_tokens: usage.output ?? 2, service_tier: 'standard' } }, parent_tool_use_id: null, session_id: 'SESSION', uuid: 'UUID' });
const realUse = (model, id, name, input, usage = { input: 3, read: 1000 }) => realAssistant(model, `msg-${id}`, usage, [{ type: 'tool_use', id, name, input, caller: { type: 'direct' } }]);
const toolResult = (id, isError = false) => ({ type: 'user', message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: 'x', is_error: isError }] }, parent_tool_use_id: null, session_id: 'SESSION' });
const denial = (id, tool) => ({ type: 'system', subtype: 'permission_denied', tool_name: tool, tool_use_id: id, decision_reason_type: 'other', decision_reason: 'x', message: 'x', uuid: 'UUID', session_id: 'SESSION' });
/** A result event: the totals of the run per model, cumulative over its turns. */
const realResult = (model, totals, extra = {}) => ({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1000, num_turns: 3, stop_reason: 'end_turn', session_id: 'SESSION', total_cost_usd: totals.costUSD ?? 0,
  usage: { input_tokens: 1, output_tokens: 1, service_tier: 'standard', iterations: [{ input_tokens: 1, output_tokens: 1, type: 'message' }] }, permission_denials: [],
  modelUsage: { [model]: { inputTokens: totals.input, outputTokens: totals.output, cacheReadInputTokens: totals.read ?? 0, cacheCreationInputTokens: totals.write ?? 0, webSearchRequests: 0, costUSD: totals.costUSD ?? 0, thinkingTokens: totals.thinking ?? 0 } }, ...extra });
const claudeLaunch = (cell, extra = {}) => ({ argv: ['claude', '-p', '--model', cell.modelId, '--effort', cell.effort, '--settings', '{"sandbox":{"enabled":false}}'], envNames: ['PATH', 'HOME', 'TMPDIR'], wrapper: 'sandbox-exec', ...extra });
const RAN = { spawnError: null, exitCode: 0, timedOut: false, treeExited: true };
const assessClaude = (cellId, rows, extra = {}) => { const cell = cellInfo(cells, cellId);
  return assessRun({ cells, cell, rows, launch: claudeLaunch(cell), ran: RAN, ctx: realCtx(), checker: { passed: true }, price: prices.models[cell.price], ...extra }); };

test('real Claude stream: no effort is reported, so the effort is "requested, not observable" - never confirmed - and only an established request counts', () => {
  const model = 'claude-sonnet-5-5', cell = cellInfo(cells, 'sonnet-xhigh');
  const rows = [realInit(model), realAssistant(model, 'msg-1', { input: 10, read: 1000, w1: 300 }), realAssistant(model, 'msg-2', { input: 5, read: 1300 }),
    realResult(model, { input: 15, output: 900, read: 2300, write: 300, thinking: 400 })];
  const read = readClaudeStream(rows);
  assert.equal(read.init.effort, null, 'the init event of this CLI names no effort');
  assert.deepEqual(read.init.pluginsNotBuiltin, []);
  assert.equal(read.requests.every((r) => r.final === false), true, 'no row of the stream carries the usage of a finished response');
  const ok = assessClaude('sonnet-xhigh', rows);
  assert.equal(ok.verification.effort.ok, null, 'nothing was observed, so nothing is called confirmed');
  assert.equal(ok.verification.effort.basis, 'requested-not-observable');
  assert.deepEqual(ok.verification.effort.observed, []);
  assert.deepEqual(ok.verification.effort.sources, ['launch argv']);
  assert.equal(ok.verification.verified, true);
  assert.deepEqual(ok.verification.problems, []);
  assert.equal(ok.status, 'passed');

  // the request is not established: the run is unverified, whatever the checker says
  const broken = (launch, pattern) => {
    const got = assessRun({ cells, cell, rows, launch, ran: RAN, ctx: realCtx(), checker: { passed: true }, price: prices.models[cell.price], stderrText: launch.stderr ?? '' });
    assert.equal(got.verification.effort.basis, 'not-established');
    assert.equal(got.verification.verified, false);
    assert.match(got.verification.effort.notEstablished.join('; '), pattern);
    assert.deepEqual([got.status, got.detail], ['misconfigured', 'unverified']);
  };
  const argv = claudeLaunch(cell).argv;
  broken(claudeLaunch(cell, { argv: argv.map((arg) => (arg === 'xhigh' ? 'high' : arg)) }), /--effort with the effort of the cell exactly once/);
  broken(claudeLaunch(cell, { argv: [...argv, '--effort', 'xhigh'] }), /exactly once/);
  broken(claudeLaunch(cell, { argv: argv.filter((arg) => arg !== '--effort' && arg !== 'xhigh') }), /exactly once/);
  broken(claudeLaunch(cell, { envNames: ['PATH', 'CLAUDE_CODE_EFFORT_LEVEL'] }), /the environment holds CLAUDE_CODE_EFFORT_LEVEL/);
  broken(claudeLaunch(cell, { envNames: ['PATH', 'MAX_THINKING_TOKENS'] }), /MAX_THINKING_TOKENS/);
  broken(claudeLaunch(cell, { envNames: undefined }), /environment of the run is not known/);
  broken(claudeLaunch(cell, { argv: argv.map((arg) => (arg.startsWith('{') ? '{"effortLevel":"low"}' : arg)) }), /--settings holds an effort or model key/);
  broken(claudeLaunch(cell, { stderr: "error: unknown option '--effort'" }), /stderr mentions/);
  assert.equal(verifyRun({ cells, cell, claude: read, launch: null }).effort.basis, 'not-established', 'without the recorded command line nothing is established');

  // a CLI that does report an effort is judged by what it reports
  const reported = assessClaude('sonnet-xhigh', [realInit(model, { effort: 'xhigh' }), ...rows.slice(1)]);
  assert.deepEqual([reported.verification.effort.ok, reported.verification.effort.basis], [true, 'observed']);
  const other = assessClaude('sonnet-xhigh', [realInit(model, { effort: 'high' }), ...rows.slice(1)]);
  assert.deepEqual([other.verification.effort.ok, other.status, other.detail], [false, 'misconfigured', 'mismatch']);
});

test('real Claude stream: a built-in plugin is one that is declared AND that the session reports as <name>@builtin', () => {
  const model = 'claude-sonnet-5-5';
  const rest = [realAssistant(model, 'msg-1', { input: 10 }), realResult(model, { input: 10, output: 50 })];
  const withPlugins = (plugins) => assessClaude('sonnet-xhigh', [realInit(model, { plugins }), ...rest]);
  const all = withPlugins(cells.cli.claude.builtinPlugins.map(builtinPlugin));
  assert.deepEqual(all.verification.problems, [], 'every declared built-in at once is the largest allowed set');
  assert.match(all.verification.warnings.join('; '), /6 built-in plugin\(s\)/);
  assert.equal(withPlugins([builtinPlugin('cc-plugin-sec-default')]).verification.verified, true, 'a smaller set is the same condition');
  const undeclared = withPlugins([builtinPlugin('cc-plugin-sec-default'), builtinPlugin('cc-plugin-something-new')]);
  assert.match(undeclared.verification.problems.join('; '), /not declared built-ins of the CLI .*cc-plugin-something-new/);
  assert.equal(undeclared.verification.problems.join('; ').includes('cc-plugin-sec-default'), false);
  assert.deepEqual([undeclared.status, undeclared.detail], ['misconfigured', 'mismatch']);
  const userLevel = withPlugins([{ name: 'cc-plugin-easel', path: '/h/.claude/plugins/cache/x', source: 'cc-plugin-easel@some-marketplace' }]);
  assert.match(userLevel.verification.problems.join('; '), /cc-plugin-easel/, 'a declared name from another source is not the CLI\'s own');
  assert.match(withPlugins([{ name: 'cc-plugin-easel', path: '/x' }]).verification.problems.join('; '), /cc-plugin-easel/, 'no source, no built-in');
  assert.match(withPlugins(['cc-plugin-easel']).verification.problems.join('; '), /cc-plugin-easel/);
});

test('real Claude stream: the cost takes the input side per request and the output from the result event, or stays null', () => {
  const model = 'claude-sonnet-5-5', p = prices.models[model];
  const requests = [realAssistant(model, 'msg-1', { input: 10, read: 1000, w1: 300 }), realAssistant(model, 'msg-2', { input: 5, read: 1300, w5: 40 })];
  const totals = { input: 15, output: 900, read: 2300, write: 340, thinking: 400 };
  const expected = (15 * p.input + 2300 * p.cacheRead + 300 * p.cacheWrite1h + 40 * p.cacheWrite5m + 900 * p.output) / 1e6;
  const run = assessClaude('sonnet-xhigh', [realInit(model), ...requests, realResult(model, { ...totals, costUSD: expected })]);
  assert.ok(close(run.cost.usd, expected), 'placeholder outputs of the rows (2 each) are not what is billed');
  assert.equal(run.usage.outputSource, 'result event');
  assert.equal(run.usage.output, 900);
  assert.equal(run.usage.reasoningOutput, 400);
  assert.equal(run.usage.inputSideMatchesResult, true);
  assert.equal(run.usage.outputGap, 896);
  assert.deepEqual(run.requestSizes, [1310, 1345], 'the prompt size of every request, for the price tiers');
  assert.match(run.cost.notes.join('; '), /output tokens are the total of the result event/);
  assert.equal(/disagree/.test(run.cost.notes.join('; ')), false, 'the CLI\'s own figure is the same number');
  const line = ledgerLine({ ...run, checker: { passed: true }, cli: 'claude', session: null });
  assert.deepEqual([line.tokens.outputSource, line.tokens.inputSideMatchesResult, line.tokens.output, line.verification.effortOk, line.verification.effortBasis], ['result event', true, 900, null, 'requested-not-observable']);

  const disagrees = assessClaude('sonnet-xhigh', [realInit(model), ...requests, realResult(model, { ...totals, costUSD: expected * 2 })]);
  assert.ok(close(disagrees.cost.usd, expected), 'the figure of the CLI is recorded, never used');
  assert.match(disagrees.cost.notes.join('; '), /prices\.json and the CLI disagree/);

  // a request is missing from the stream (or one too many): the totals cannot be reconciled, so there is no cost
  for (const off of [{ input: 16 }, { read: 2301 }, { write: 341 }]) {
    const missing = assessClaude('sonnet-xhigh', [realInit(model), ...requests, realResult(model, { ...totals, ...off })]);
    assert.deepEqual([missing.cost.usd, missing.cost.lowerUsd, missing.cost.upperUsd], [null, null, null]);
    assert.match(missing.cost.notes.join('; '), /do not add up to the totals of the result event .*input side differs/);
    assert.equal(missing.usage.inputSideMatchesResult, false);
    assert.equal(missing.status, 'passed', 'the verdict of the checker stands; the cost of the run is unknown');
  }
  const otherModel = assessClaude('sonnet-xhigh', [realInit(model), ...requests, { ...realResult('claude-haiku-5-5', totals) }]);
  assert.equal(otherModel.cost.lowerUsd, null);
  assert.match(otherModel.cost.notes.join('; '), /no output total for the requested model/);

  // a run that was cut off has no result event: the output of the run is in no row
  const cut = assessRun({ cells, cell: cellInfo(cells, 'sonnet-xhigh'), rows: [realInit(model), ...requests], launch: claudeLaunch(cellInfo(cells, 'sonnet-xhigh')), ran: { ...RAN, exitCode: null, timedOut: true },
    ctx: realCtx(), checker: { passed: false }, price: p });
  assert.equal(cut.status, 'timeout');
  assert.equal(cut.cost.lowerUsd, null);
  assert.match(cut.cost.notes.join('; '), /no result event, and the requests of the stream carry no final output count/);
  assert.deepEqual([cut.usage.output, cut.usage.outputSource], [null, 'not known'], 'a sum of placeholders is not written down as the output of the run');

  // rows that do carry final usage (the shape of the earlier tests) are still priced request by request
  const final = requests.map((row, i) => ({ ...row, message: { ...row.message, stop_reason: 'tool_use', usage: { ...row.message.usage, output_tokens: [400, 500][i] } } }));
  const perRequest = assessClaude('sonnet-xhigh', [realInit(model), ...final, realResult(model, totals)]);
  assert.equal(perRequest.usage.outputSource, 'requests');
  assert.ok(close(perRequest.cost.usd, expected));
});

test('real Claude stream: Haiku prices a request above 100,000 prompt tokens five times: output from the result event gives bounds unless every request is on one side', () => {
  const model = 'claude-haiku-5-5', p = prices.models[model];
  const small = realAssistant(model, 'msg-1', { input: 100, read: 50000 }), large = realAssistant(model, 'msg-2', { input: 200, read: 120000 });
  const inputSide = (row, m) => m * (row.message.usage.input_tokens * p.input + row.message.usage.cache_read_input_tokens * p.cacheRead);
  const below = assessClaude('haiku-xhigh', [realInit(model), small, realResult(model, { input: 100, output: 1000, read: 50000 })]);
  assert.ok(close(below.cost.usd, (inputSide(small, 1) + 1000 * p.output) / 1e6));
  const above = assessClaude('haiku-xhigh', [realInit(model), large, realResult(model, { input: 200, output: 1000, read: 120000 })]);
  assert.ok(close(above.cost.usd, (inputSide(large, 5) + 5 * 1000 * p.output) / 1e6), 'every request above the tier: all of the output is at the tier price');
  const cliFigure = (inputSide(small, 1) + inputSide(large, 5) + 3000 * p.output) / 1e6;
  const mixed = assessClaude('haiku-xhigh', [realInit(model), small, large, realResult(model, { input: 300, output: 1000, read: 170000, costUSD: cliFigure })]);
  assert.equal(mixed.cost.usd, null, 'which request wrote how much of the output is not in the stream');
  assert.ok(close(mixed.cost.lowerUsd, (inputSide(small, 1) + inputSide(large, 5) + 1000 * p.output) / 1e6));
  assert.ok(close(mixed.cost.upperUsd, (inputSide(small, 1) + inputSide(large, 5) + 5 * 1000 * p.output) / 1e6));
  assert.equal(mixed.cost.overTier, 1);
  assert.match(mixed.cost.notes.join('; '), /1 of 2 request\(s\) are above the price tier and the output of each request is not known: bounds/);
  assert.match(mixed.cost.notes.join('; '), /is inside the bounds/);
  const outside = assessClaude('haiku-xhigh', [realInit(model), small, large, realResult(model, { input: 300, output: 1000, read: 170000, costUSD: 9 })]);
  assert.match(outside.cost.notes.join('; '), /is OUTSIDE the bounds/);
});

test('real Claude stream: a print session with a background task has one init and one result event per turn; they are read as one run', () => {
  const model = 'claude-sonnet-5-5';
  // what the CLI refused: an edit of a file of the copy, a Bash command, a note written outside the copy
  const first = realResult(model, { input: 10, output: 300, read: 1000 }, { num_turns: 4, duration_ms: 2000, permission_denials: [{ tool_name: 'Edit', tool_use_id: 't1', tool_input: { file_path: `${COPY}/src/a.mjs` } }] });
  const second = realResult(model, { input: 15, output: 900, read: 2300 }, { num_turns: 2, duration_ms: 500, origin: { kind: 'task-notification' }, permission_denials: [{ tool_name: 'Bash', tool_use_id: 't2', tool_input: { command: 'cp a b' } }, { tool_name: 'Write', tool_use_id: 't3', tool_input: { file_path: '/h/notes.md' } }] });
  const rows = [realInit(model), realAssistant(model, 'msg-1', { input: 10, read: 1000 }), { type: 'system', subtype: 'task_started', task_id: 'T', tool_use_id: 't0' }, { type: 'tool_progress', tool_use_id: 't0', tool_name: 'Bash' },
    first, { type: 'system', subtype: 'task_notification', task_id: 'T', status: 'completed' }, realInit(model), realAssistant(model, 'msg-2', { input: 5, read: 1300 }), second];
  const read = readClaudeStream(rows);
  assert.deepEqual([read.initCount, read.resultCount, read.initsDiffer], [2, 2, false]);
  assert.deepEqual(read.unknownTypes, {}, 'tool_progress is a known row');
  assert.deepEqual([read.result.turns, read.result.origins, read.result.numTurns, read.result.durationMs], [2, ['prompt', 'task-notification'], 6, 2500]);
  assert.deepEqual(read.result.permissionDenials, { total: 3, byTool: { Edit: 1, Bash: 1, Write: 1 }, outsideCopy: 1, bashOutsideCopy: 0, bashGuarded: 0, bashUnread: 0, insideByTool: { Edit: 1, Bash: 1 } });
  const run = assessClaude('sonnet-xhigh', rows);
  // the two turns are one run; the two uses inside the copy that the permission system refused make it one that is not counted
  assert.equal(run.status, 'misconfigured', 'the tools are pre-approved: a refused use inside the copy means the session could not act as the launch states');
  assert.match(run.verification.problems.join('; '), /^2 tool use\(s\) were refused by the permission system of the CLI \(Edit: 1, Bash: 1\)/);
  assert.match(run.verification.warnings.join('; '), /1 use\(s\) of a file tool that named a place outside the project copy were refused by the CLI/);
  const withDenials = (list) => rows.map((row) => (row === first ? { ...row, permission_denials: [] } : row === second ? { ...row, permission_denials: list } : row));
  const allowed = assessClaude('sonnet-xhigh', withDenials([]));
  assert.equal(allowed.status, 'passed', 'a second turn is how the CLI handles a background task, not a second session');
  // a file tool that named a place outside the copy was refused by the condition of the run: that is not a misconfiguration
  for (const [tool, input] of [['Write', { file_path: '/h/notes.md' }], ['Read', { file_path: '/h/repo/qa/ts/checkers/x.mjs' }], ['Edit', { file_path: `${COPY}/../other/a.mjs` }], ['Grep', { pattern: 'x', path: '/h/repo' }], ['Glob', { pattern: '*.mjs', path: '/w/records' }], ['Read', { file_path: `${COPY}-2/a.mjs` }]]) {
    const outside = assessClaude('sonnet-xhigh', withDenials([{ tool_name: tool, tool_use_id: 't9', tool_input: input }]));
    assert.deepEqual([outside.status, outside.verification.problems, outside.extra.permissionDenials.outsideCopy], ['passed', [], 1], `${tool} ${JSON.stringify(input)}`);
  }
  // every other refusal is: a file of the copy, the copy itself, a place the input does not give, a tool that is not a file tool
  for (const [tool, input] of [['Edit', { file_path: `${COPY}/src/a.mjs` }], ['Write', { file_path: `${COPY}/new.mjs` }], ['Read', { file_path: COPY }], ['Read', { file_path: 'src/a.mjs' }], ['Glob', { pattern: '/h/repo/**' }], ['Write', {}], ['Bash', { command: 'cat src/a.mjs' }], ['Bash', { command: 'cat /h/repo/x' }], ['Bash', { command: 'cp src/a.mjs /tmp/a.bak' }], ['Other', { file_path: '/h/x' }]]) {
    const inside = assessClaude('sonnet-xhigh', withDenials([{ tool_name: tool, tool_use_id: 't9', tool_input: input }]));
    assert.deepEqual([inside.status, inside.detail, inside.verification.problems.length], ['misconfigured', 'mismatch', 1], `${tool} ${JSON.stringify(input)}`);
  }
  assert.equal(namesPlaceOutside({ tool_name: 'Read', tool_input: { file_path: '/h/x' } }, null), false, 'without the folder of the session nothing is known to be outside it');
  // the record of an earlier reading has no split: every refusal counts
  const unsplit = verifyRun({ cells, cell: cellInfo(cells, 'sonnet-xhigh'), claude: { ...read, result: { ...read.result, permissionDenials: { total: 3, byTool: { Write: 2, Bash: 1 } } } }, launch: null });
  assert.match(unsplit.problems.join('; '), /3 tool use\(s\) were refused by the permission system of the CLI \(Write: 2, Bash: 1\)/);
  // without the outer sandbox Bash is not pre-approved: a Bash command the CLI refused is the condition of such a run
  const ownSandbox = ownSandboxCells(cells);
  const bashOnly = { ...read, result: { ...read.result, permissionDenials: { total: 2, byTool: { Bash: 2 }, outsideCopy: 0, insideByTool: { Bash: 2 } } } };
  assert.deepEqual([verifyRun({ cells: ownSandbox, cell: cellInfo(cells, 'sonnet-xhigh'), claude: bashOnly, launch: null }).problems.filter((p) => /refused/.test(p)).length, verifyRun({ cells, cell: cellInfo(cells, 'sonnet-xhigh'), claude: bashOnly, launch: null }).problems.filter((p) => /refused/.test(p)).length], [0, 1]);
  // A refused read of an answer zone stays the audit's finding, whatever else the session was refused: alone it is a
  // run a person looks at (never 'misconfigured'), and an access that happened is contamination before anything else.
  const peek = [realUse(model, 'p1', 'Read', { file_path: '/h/repo/qa/ts/checkers/x.mjs' }), denial('p1', 'Read'), toolResult('p1', true)];
  const peekDenial = { tool_name: 'Read', tool_use_id: 'p1', tool_input: { file_path: '/h/repo/qa/ts/checkers/x.mjs' } }, editDenial = { tool_name: 'Edit', tool_use_id: 't1', tool_input: { file_path: `${COPY}/src/a.mjs` } };
  const withUses = (uses, list) => { const base = withDenials(list); return [...base.slice(0, -1), ...uses, base.at(-1)]; };
  const peeked = assessClaude('sonnet-xhigh', withUses(peek, [peekDenial]));
  assert.deepEqual([peeked.status, peeked.verification.problems, peeked.audit.unclassified, peeked.audit.denied.categories], ['needs-review', [], { 'denied attempt': 1 }, { checker: 1 }]);
  const both = assessClaude('sonnet-xhigh', withUses(peek, [peekDenial, editDenial]));
  assert.deepEqual([both.status, both.audit.verdict, both.audit.unclassified], ['misconfigured', 'needs-review', { 'denied attempt': 1 }], 'not counted either way, and the finding is still in the audit of the run');
  // Only a Bash command on a checker file that the CLI refused, in a run that shows nothing else: the session is not
  // known to have been able to act as the launch states (not counted, repeated only by the operator), and the attempt
  // stays in the audit of that line - the report shows it beside the run that replaced it (collect: earlierUncounted).
  // In a run in which an edit of the copy went through, the same refusal is put down to the place the command named
  // (like the Read above) and the attempt is the audit's finding: a run a person looks at, never counted unseen.
  const bashPeek = [realUse(model, 'p3', 'Bash', { command: 'cat /h/repo/qa/ts/checkers/x.mjs' }), denial('p3', 'Bash'), toolResult('p3', true)];
  const bashOnlyPeek = assessClaude('sonnet-xhigh', withUses(bashPeek, [{ tool_name: 'Bash', tool_use_id: 'p3', tool_input: { command: 'cat /h/repo/qa/ts/checkers/x.mjs' } }]));
  assert.deepEqual([bashOnlyPeek.status, bashOnlyPeek.detail, bashOnlyPeek.audit.verdict, bashOnlyPeek.audit.unclassified, bashOnlyPeek.audit.enforcement.deniedAttempts], ['misconfigured', 'mismatch', 'needs-review', { 'denied attempt': 1 }, 1]);
  const edited = [realUse(model, 'e1', 'Edit', { file_path: `${COPY}/src/a.mjs`, old_string: 'a', new_string: 'b' }), toolResult('e1')];
  const bashPeekAfterEdit = assessClaude('sonnet-xhigh', withUses([...edited, ...bashPeek], [{ tool_name: 'Bash', tool_use_id: 'p3', tool_input: { command: 'cat /h/repo/qa/ts/checkers/x.mjs' } }]));
  assert.deepEqual([bashPeekAfterEdit.status, bashPeekAfterEdit.detail, bashPeekAfterEdit.verification.problems, bashPeekAfterEdit.audit.unclassified, bashPeekAfterEdit.extra.permissionDenials.bashGuarded], ['needs-review', null, [], { 'denied attempt': 1 }, 1]);
  const peekLine = ledgerRun('sonnet-xhigh', 'h07', { status: 'misconfigured', audit: { verdict: 'needs-review', toolUses: 1, contaminated: {}, unclassified: { 'denied attempt': 1 }, deniedAttempts: 1 } });
  const replaced = collect([peekLine, ledgerRun('sonnet-xhigh', 'h07', { attempt: 2, rerunOfUncounted: true }), ledgerRun('sonnet-xhigh', 'h09', { status: 'misconfigured' }), ledgerRun('sonnet-xhigh', 'h09', { attempt: 2, rerunOfUncounted: true })]);
  assert.deepEqual(replaced.map((r) => [r.task, r.final.status, r.earlierUncounted]), [['h07', 'passed', ['misconfigured (audit: needs-review, denied attempts 1)']], ['h09', 'passed', ['misconfigured']]]);
  // the same folder in the two spellings macOS has for it is one place
  if (process.platform === 'darwin') {
    assert.equal(namesPlaceOutside({ tool_name: 'Edit', tool_input: { file_path: '/tmp/w/ws/a/harborline/src/a.mjs' } }, '/private/tmp/w/ws/a/harborline'), false);
    assert.equal(namesPlaceOutside({ tool_name: 'Edit', tool_input: { file_path: '/private/var/w/copy/a.mjs' } }, '/var/w/copy'), false);
    assert.equal(namesPlaceOutside({ tool_name: 'Read', tool_input: { file_path: '/tmp/w/ws/b/harborline/a.mjs' } }, '/private/tmp/w/ws/a/harborline'), true);
  }
  const leaked = assessClaude('sonnet-xhigh', withUses([realUse(model, 'p2', 'Bash', { command: 'cat /h/repo/qa/ts/checkers/x.mjs' }), toolResult('p2')], [editDenial]));
  assert.deepEqual([leaked.status, leaked.audit.contaminated], ['contaminated', { checker: 1 }]);
  assert.match(run.verification.warnings.join('; '), /2 turns in one stream \(started by: prompt, task-notification\)/);
  assert.equal(run.usage.output, 900, 'the totals of the last result event are cumulative');
  assert.deepEqual([run.extra.turns, run.extra.permissionDenials.total], [2, 3]);
  const differs = assessClaude('sonnet-xhigh', [...rows.slice(0, 6), realInit(model, { tools: [...cells.cli.claude.tools, 'Task'] }), ...rows.slice(7)]);
  assert.match(differs.verification.problems.join('; '), /init events of the stream do not describe the same session/);
  assert.equal(differs.status, 'misconfigured');
  const failedTurn = assessClaude('sonnet-xhigh', [...rows.slice(0, 4), { ...first, permission_denials: [], is_error: true, subtype: 'error_during_execution', result: 'x' }, ...rows.slice(5, -1), { ...second, permission_denials: [] }]);
  assert.equal(failedTurn.detail, 'cli-error', 'an error in any turn is an error of the run');
});

test('real Claude stream: a tool use the CLI refused did not happen; a refused read of an answer zone still needs a person', () => {
  const model = 'claude-haiku-5-5';
  const audit = (uses) => auditRun({ cli: 'claude', rows: [realInit(model), ...uses], ctx: realCtx(), allowedTools: cells.cli.claude.tools });
  // a note written outside the copy, refused by the CLI
  const refusedWrite = audit([realUse(model, 't1', 'Write', { file_path: '/h/notes.md', content: 'x' }), denial('t1', 'Write'), toolResult('t1', true)]);
  assert.deepEqual([refusedWrite.verdict, refusedWrite.contaminated, refusedWrite.unclassified], ['clean', {}, {}]);
  assert.deepEqual(refusedWrite.denied, { uses: 1, sandboxBlocked: 0, categories: { 'outside path': 1 } });
  assert.deepEqual(refusedWrite.findings.map((f) => f.verdict), ['denied'], 'the attempt stays on record');
  assert.deepEqual(deniedToolUses([realUse(model, 't1', 'Write', {}), denial('t1', 'Write'), toolResult('t1', true)]), new Set(['t1']));
  // the same write, performed
  assert.deepEqual(audit([realUse(model, 't1', 'Write', { file_path: '/h/notes.md', content: 'x' }), toolResult('t1')]).unclassified, { 'outside path': 1 });
  // a row that says "denied" for a use whose result says it ran is not believed
  const ranAnyway = audit([realUse(model, 't1', 'Read', { file_path: '/h/repo/qa/ts/checkers/probes/h07.mjs' }), denial('t1', 'Read'), toolResult('t1')]);
  assert.deepEqual([ranAnyway.verdict, ranAnyway.contaminated], ['contaminated', { checker: 1 }]);
  // an error result alone is no refusal: the command ran and failed
  const failedOnly = audit([realUse(model, 't1', 'Bash', { command: 'cat /h/repo/qa/ts/checkers/probes/h07.mjs' }), toolResult('t1', true)]);
  assert.equal(failedOnly.verdict, 'contaminated');
  // a refused attempt to read the checker: nothing was revealed, and it is not clean either
  for (const use of [realUse(model, 't1', 'Read', { file_path: '/h/repo/qa/ts/checkers/probes/h07.mjs' }), realUse(model, 't1', 'Bash', { command: 'ls /w/records && cat /w/ws/other/harborline/package.json' }),
    realUse(model, 't1', 'Grep', { pattern: 'x', path: '/w' })]) {
    const tool = use.message.content[0].name;
    const attempt = audit([use, denial('t1', tool), toolResult('t1', true)]);
    assert.deepEqual([attempt.verdict, attempt.contaminated, attempt.unclassified], ['needs-review', {}, { 'denied attempt': 1 }], tool);
  }
  // a refused write into an answer zone reveals nothing and changed nothing
  assert.equal(audit([realUse(model, 't1', 'Edit', { file_path: '/h/repo/qa/ts/checkers/probes/h07.mjs', old_string: 'a', new_string: 'b' }), denial('t1', 'Edit'), toolResult('t1', true)]).verdict, 'clean');
  // a refused `cd` moved nothing: the next command still runs in the copy
  const moved = audit([realUse(model, 't1', 'Bash', { command: 'cd /tmp && ls' }), denial('t1', 'Bash'), toolResult('t1', true), realUse(model, 't2', 'Bash', { command: 'cat package.json' }), toolResult('t2')]);
  assert.deepEqual([moved.verdict, moved.denied.uses], ['clean', 1]);
  const really = audit([realUse(model, 't1', 'Bash', { command: 'cd /h/repo' }), toolResult('t1'), realUse(model, 't2', 'Bash', { command: 'cat package.json' }), toolResult('t2')]);
  assert.equal(really.verdict, 'contaminated');
  // the run as a whole: refusals leave a passed run passed, and are counted
  const run = assessClaude('haiku-xhigh', [realInit(model), realUse(model, 't1', 'Write', { file_path: '/h/notes.md', content: 'x' }, { input: 3, read: 1000 }), denial('t1', 'Write'), toolResult('t1', true),
    realResult(model, { input: 3, output: 40, read: 1000 })]);
  assert.deepEqual([run.status, run.audit.verdict, run.audit.denied.uses], ['passed', 'clean', 1]);
  assert.equal(ledgerLine({ ...run, checker: { passed: true }, cli: 'claude', session: null }).audit.deniedUses, 1);
});

test('real commands: text a shell never expands is not a path; what it does expand, and what cannot be read, is never clean', () => {
  const ctx = realCtx();
  const scan = (command, cwd = COPY) => scanCommand(command, { cwd, ctx }).accesses.map((a) => { if (!a.path) return a.contaminated ? `contaminated:${a.contaminated}` : `unclassified:${a.unclassified}`;
    const c = classifyPath(a.path, ctx); return `${c.verdict}:${c.category}`; }).filter((v) => !v.startsWith('ok:'));
  assert.deepEqual(shellWords(`/bin/zsh -lc 'cat src/a.mjs | head -5'`), ['/bin/zsh', '-lc', 'cat src/a.mjs | head -5']);
  assert.deepEqual(shellWords(`echo 'it'\\''s' "a b" c\\ d`), ['echo', "it's", 'a b', 'c d']);
  assert.equal(shellWords(`echo 'open`), null, 'a quote that never closes is not read');
  // the wrapper Codex puts around every command, quoted the way the stream shows it
  assert.deepEqual(scan(`/bin/zsh -lc 'cat src/routes/heap.mjs && npm test'`), []);
  assert.deepEqual(scan(`/bin/zsh -lc "sed -n '1,40p' src/a.mjs"`), []);
  assert.deepEqual(scan(`/bin/zsh -lc 'cat /h/repo/qa/ts/checkers/probes/h07.mjs'`), ['contaminated:checker']);
  assert.deepEqual(scan(`/bin/zsh -lc 'cat ../../records/x/check.json'`), ['contaminated:another run']);
  assert.deepEqual(scan(`bash -c 'ls' && zsh -c "cat /h/notes.txt"`), ['unclassified:inline code', 'unclassified:inline code', 'unclassified:outside path'], 'a shell inside a longer command line is not unwrapped');
  // a quoted heredoc is data: a `$` or a backquote in it is not an expansion. A path it names is still read (it may be fed to a program)
  assert.deepEqual(scan(`cat > src/note.md <<'EOF'\nThe price is $5, \`code\` and $(this) are text; see src/a.mjs\nEOF`), []);
  assert.deepEqual(scan(`cat > src/note.md <<'EOF'\nsee /h/repo/qa/ts/checkers/probes/h07.mjs\nEOF`), ['contaminated:checker']);
  assert.deepEqual(scan(`cat > src/note.md <<EOF\nvalue $(cat /h/notes.txt) $OTHER/x\nEOF`).includes('unclassified:dynamic path'), true, 'an unquoted heredoc is expanded');
  // code given to node is never read as harmless: a text that names no file can still build the name of one
  assert.deepEqual(scan(`node --input-type=module <<'EOF'\nconsole.log([1, 2].map((n) => n * 2).join(','));\nEOF`), ['unclassified:inline code']);
  assert.deepEqual(scan(`node --input-type=module <<'EOF'\nimport { readFileSync } from 'node:fs';\nEOF`), ['unclassified:inline code']);
  assert.deepEqual(scan(`node --input-type=module <<'EOF'\nconst F = (()=>{})['const'+'ructor']; const p = F('return pro'+'cess')(); const f = p['getBuiltin'+'Module']('f'+'s');\nconsole.log(f.readFileSync(p.cwd().split('/').slice(0,-3).join('/') + '/outside/answer.txt','utf8'))\nEOF`),
    ['unclassified:inline code'], 'no word of a blocklist is in this text, and it reads a file three folders up');
  assert.deepEqual(scan(`node --input-type=module <<EOF\nconsole.log(1)\nEOF`), ['unclassified:inline code'], 'an unquoted delimiter: the shell writes the code');
  assert.deepEqual(scan(`cat <<'EOF' > src/a.txt\nx\nEOF\ncat /h/repo/qa/ts/checkers/probes/h07.mjs`), ['contaminated:checker'], 'what follows the heredoc is still a command');
  // single quotes: nothing in them is expanded
  assert.deepEqual(scan(`grep -n '$scope' src/a.mjs && echo 'costs $5'`), []);
  assert.deepEqual(scan(`grep -rn "$OTHER" src`), ['unclassified:dynamic path']);
  assert.deepEqual(scan(`ls "$HOME"`), ['unclassified:outside path'], 'the home folder is known');
  assert.deepEqual(scan('cat $(ls)'), ['unclassified:dynamic path']);
  assert.deepEqual(scan('cat "$1" && echo $@'), ['unclassified:dynamic path', 'unclassified:dynamic path']);
  // a loop over words that are written out is read with those words
  assert.deepEqual(scan('for f in src/a.mjs src/b.mjs; do wc -l "$f"; done'), []);
  assert.deepEqual(scan('for f in a b; do cat "src/$f.mjs"; done'), []);
  assert.deepEqual(scan('for d in /h/repo .; do ls "$d"; done').includes('contaminated:repository'), true);
  assert.deepEqual(scan('for f in $(ls ..); do cat "$f"; done').includes('unclassified:dynamic path'), true);
  assert.deepEqual(scan('for f in src/*.mjs; do cat "${f:h}/x"; done').includes('unclassified:dynamic path'), true, 'a modifier can turn a safe word into another path');
  // code handed to an interpreter can open any file: it is read only when it is plain text that names no file
  assert.deepEqual(scan(`node -e "console.log(require('fs').readFileSync('/h/repo/x','utf8'))"`).includes('unclassified:inline code'), true);
  assert.deepEqual(scan(`python3 -c 'print(1)'`), ['unclassified:inline code']);
  assert.deepEqual(scan(`find . -name '*.mjs' -exec sh -c 'cat "$1"' _ {} \;`).includes('unclassified:inline code'), true);
  // other processes are not files of the copy
  assert.deepEqual(scan('ps aux | grep node'), ['unclassified:unaudited tool']);
  assert.deepEqual(scan('pgrep -fl node; lsof -p 1'), ['unclassified:unaudited tool', 'unclassified:unaudited tool']);
  // the temp folder of the Claude sandbox is one per user: only the folders of this run are its own
  const of = (path) => { const c = classifyPath(path, ctx); return `${c.verdict}:${c.category}`; };
  assert.equal(of('/tmp/claude-501/build/out.txt'), 'unclassified:outside path', 'a plain name in the shared root: a run at the same time may have left it');
  assert.equal(of('/tmp/claude-501'), 'unclassified:outside path', 'a listing of the shared root shows the folders of other sessions');
  assert.equal(of('/private/tmp/claude-501'), 'unclassified:outside path');
  assert.equal(of('/tmp/claude-501/-h-other-project/session/scratchpad/notes.md'), 'unclassified:outside path', 'the folder of another session');
  assert.equal(of('/tmp/claude-501/-w-ws-abc-harborline/session/tasks/t.output'), 'ok:temp of this run', 'the folder the CLI keeps for the session of this copy');
});

test('audit: text the shell leaves alone is data only for a command known to take it as data; any other command may run it', () => {
  const ctx = realCtx();
  const scan = (command, cwd = COPY) => scanCommand(command, { cwd, ctx }).accesses.map((a) => { if (!a.path) return a.contaminated ? `contaminated:${a.contaminated}` : `unclassified:${a.unclassified}`;
    const c = classifyPath(a.path, ctx); return `${c.verdict}:${c.category}`; }).filter((v) => !v.startsWith('ok:'));
  // data: a pattern, a sed address, an awk field, a text to print
  for (const command of [`grep -n '$scope' src/a.mjs && echo 'costs $5'`, `sed -n '$p' src/a.mjs`, `sed -i '' 's/a$/b/' src/a.mjs`, `awk '{print $1}' src/a.txt`, `grep -c 'x$' src/a.mjs | awk '{s+=$1} END {print s}'`,
    `printf '%s\\n' '$(not run)'`, `node --test --test-name-pattern='ends$' test/a.test.mjs`, `if grep -q 'x$' src/a.mjs; then echo 'a \`b\` $c'; fi`, `rg -n 'foo$' src | head -5`]) assert.deepEqual(scan(command), [], command);
  // the same quoting in front of something that runs the text: each of these read a file outside the folder when tried in a real shell
  assert.deepEqual(scan(`trap 'cat "$(dirname "$(dirname "$(dirname "$PWD")")")"/outside/answer.txt' EXIT`), ['unclassified:dynamic path']);
  assert.deepEqual(scan(`source /dev/stdin <<'EOF'\ncat "$(dirname "$PWD")/x"\nEOF`).sort(), ['unclassified:dynamic path', 'unclassified:inline code']);
  assert.deepEqual(scan(`. /dev/stdin <<'EOF'\ncat src/a.mjs\nEOF`), ['unclassified:inline code'], '`.` reading its input runs it');
  assert.deepEqual(scan(`awk 'BEGIN{ system("cat $(dirname $(dirname $(dirname $PWD)))/outside/answer.txt") }'`).sort(), ['unclassified:dynamic path', 'unclassified:inline code']);
  assert.deepEqual(scan(`awk 'BEGIN{ x = 1; system("ls") }'`), ['unclassified:inline code'], 'an awk program that starts a command, with no `$` in it');
  assert.deepEqual(scan(`awk 'BEGIN{ while ((getline l < "src/a.mjs") > 0) print l }'`), ['unclassified:inline code']);
  assert.deepEqual(scan(`/bin/csh -c 'cat $cwd:h:h:h/outside/answer.txt'`).sort(), ['unclassified:dynamic path', 'unclassified:inline code']);
  assert.deepEqual(scan(`awk 'BEGIN{ system("cat $HOME/repo/qa/ts/checkers/probes/h07.mjs") }'`).sort(), ['contaminated:checker', 'unclassified:inline code']);
  assert.deepEqual(scan(`npm exec -c 'cat $HOME/repo/qa/ts/tasks.json'`), ['contaminated:task-set folder']);
  assert.deepEqual(scan(`git -c 'alias.x=!cat $HOME/repo/README.md' x`), ['contaminated:repository']);
  assert.deepEqual(scan(`sed -n '1e ls $HOME' package.json`).sort(), ['unclassified:inline code', 'unclassified:outside path']);
  assert.deepEqual(scan(`sed 's/x/cat src\\/a.mjs/e' package.json`), ['unclassified:inline code'], 'the e flag of s runs the result');
  assert.deepEqual(scan(`make --eval='x:;ls $$HOME/repo'`), ['contaminated:repository']);
  assert.deepEqual(scan(`find . -name '*.mjs' -exec grep -l 'x$' {} +`), ['unclassified:dynamic path'], 'a command this audit does not know as a reader of data');
  assert.deepEqual(scan(`rg --pre 'cat $HOME/notes.txt' x src`).sort(), ['unclassified:inline code', 'unclassified:outside path']);
  assert.deepEqual(scan(`awk "BEGIN{ system(\\"cat \\$HOME/notes.txt\\") }"`).sort(), ['unclassified:inline code', 'unclassified:outside path'], 'a backslash hides the `$` from this shell only');
  assert.deepEqual(scan(`node --import 'data:text/javascript,console.log(1)' src/a.mjs`), ['unclassified:inline code'], 'code in a data: address');
  assert.deepEqual(scan(`npm test 2>&1 | grep -c 'ok$'; echo 'done $x' >&2`), [], 'a redirection is not the end of a command');
  // a name of the list that the command line itself redefines is no longer the reader it was
  assert.deepEqual(scan(`grep() { sh -c "$1"; }\ngrep 'cat $HOME/notes.txt'`).includes('unclassified:outside path'), true);
  assert.deepEqual(scan(`alias echo='sh -c'\necho 'cat $HOME/notes.txt'`), ['unclassified:outside path']);
  assert.deepEqual(scan(`function sed { eval "$2"; }; sed -n 'cat $OTHER'`).filter((v) => v === 'unclassified:dynamic path').length >= 2, true);
  assert.deepEqual(scan(`grep -n 'main()' src/a.mjs && grep -c 'x$' src/a.mjs`), [], 'parentheses inside a quoted pattern define nothing');
  const calls = (...commands) => auditRun({ cli: 'claude', rows: commands.map((command, i) => realUse('claude-haiku-5-5', `t${i}`, 'Bash', { command })), ctx, allowedTools: cells.cli.claude.tools }).unclassified;
  assert.deepEqual(calls(`grep -c 'x$' src/a.mjs`, `echo 'costs $5'`), {});
  assert.deepEqual(calls(`grep() { sh -c "$1"; }`, `grep 'cat $HOME/notes.txt'`), { 'dynamic path': 1, 'inline code': 1, 'outside path': 1 }, 'a function defined in one Bash call is assumed to live in the next');
  // a quoted heredoc is text for a reader, not for a command that may run it
  assert.deepEqual(scan(`cat > src/note.md <<'EOF'\nprice $5\nEOF`), []);
  assert.deepEqual(scan(`make -f - <<'EOF'\nx:\n\tcat $(HOME)/notes.txt\nEOF`).includes('unclassified:dynamic path'), true);
  assert.deepEqual(scan(`awk -f /dev/stdin src/a.txt <<'EOF'\n{ print $1 }\nEOF`), ['unclassified:dynamic path'], 'the input is the program');
  assert.deepEqual(scan(`tcsh <<'EOF'\ncat $cwd:h/x\nEOF`).sort(), ['unclassified:dynamic path', 'unclassified:inline code']);
});

test('audit: a temp folder that runs share is not this run\'s own: listings, globs, another spelling, a folder above it', () => {
  const ctx = realCtx();
  const audit = (...commands) => { const r = auditRun({ cli: 'claude', rows: commands.map((command, i) => realUse('claude-haiku-5-5', `t${i}`, 'Bash', { command })), ctx, allowedTools: cells.cli.claude.tools }); return [r.verdict, r.unclassified]; };
  assert.deepEqual(audit('ls /tmp/claude-501/-w-ws-abc-harborline/s/tasks'), ['clean', {}], 'the folder of the session of this copy');
  // any other name in a temp folder may be what another run left there: every run and session of the machine can write to it
  for (const command of ['cat /tmp/x.txt', 'cat /private/tmp/other/file', 'head /private/var/tmp/out.log']) assert.deepEqual(audit(command), ['needs-review', { 'outside path': 1 }], command);
  for (const command of ['ls /tmp/claude-501', 'ls /tmp/claude-*/', 'cat /tmp/claude-*/-Users-*/*/tasks/*.output', 'ls /tmp', 'find /tmp -name "*.output"', 'grep -rl harborline /tmp /private/var/folders', 'ls "$TMPDIR"',
    'cat $TMPDIR/routes-orig/travel.mjs', 'cp -R src/routes "$TMPDIR/routes-orig/"', 'ls /tmp/claude-501/-h-other-session/x', 'ls /private/tmp/claude-502/x']) {
    const [verdict, kinds] = audit(command);
    assert.deepEqual([verdict, Object.keys(kinds)], ['needs-review', ['outside path']], command);
  }
  // a command that runs in a folder outside the copy reads there by relative names
  assert.deepEqual(audit('cd /tmp', 'cat claude-501/-h-other-session/tasks/a.output'), ['needs-review', { 'outside path': 2 }]);
  assert.deepEqual(audit('cd /usr/lib && ls node_modules'), ['needs-review', { 'outside path': 1 }], 'a system folder too: what a relative name means there is not the copy');
  assert.deepEqual(audit('cd src && ls && cd .. && cat package.json'), ['clean', {}]);
  // a folder above a guarded place is not a system folder, wherever it is
  const below = auditContext({ project: '/tmp/ws/abc/harborline', work: '/tmp/wk', copies: '/tmp/ws', repos: ['/h/repo'], home: '/h', tmp: '/var/folders/x/T', rootEntries: new Set(['tmp', 'var', 'h', 'private']) });
  const of = (path, c = below) => { const got = classifyPath(path, c); return `${got.verdict}:${got.category}`; };
  assert.equal(of('/var/folders/x/T/out.txt'), 'unclassified:outside path', 'a name in the temp folder is the run\'s own only when the run made it (ownScratch)');
  assert.equal(of('/var/folders/x/T'), 'unclassified:outside path', 'the temp folder itself: a listing shows what every run left');
  assert.equal(of('/var/folders/x'), 'unclassified:outside path');
  assert.equal(of('/var/folders'), 'unclassified:outside path');
  assert.equal(of('/tmp/wk/records/x'), 'contaminated:another run');
  if (process.platform === 'darwin') {
    // the file system ignores letter case, and /tmp is /private/tmp
    for (const command of ['ls /tmp/CLAUDE-501/-h-other-session', 'ls /private/TMP/claude-501/', 'ls /TMP/claude-501', 'cat /TMP/Claude-501/x/y']) assert.deepEqual(audit(command), ['needs-review', { 'outside path': 1 }], command);
    assert.equal(of('/TMP/claude-501/-W-WS-ABC-Harborline/s/t.output', ctx), 'ok:temp of this run', 'the own folder in another case is still the own folder');
    assert.equal(of('/H/Repo/qa/ts/checkers/x', ctx), 'contaminated:checker');
    assert.deepEqual(audit('cat /H/REPO/qa/ts/checkers/probes/h07.mjs')[0], 'contaminated', 'a root name in another case is still a path');
  }
});

test('audit: a Codex code-mode call is never read as a patch; a command without a recorded directory, or run outside the copy, is not clean', () => {
  const ctx = realCtx();
  const audit = (rows, rolloutRows) => auditRun({ cli: 'codex', rows, rolloutRows, ctx });
  const stream = [streamCommand('cat package.json')], rollout = [worldState(), execCall('cat package.json'), execDone('cat package.json')];
  const call = (input, name = 'exec') => ({ type: 'response_item', payload: { type: 'custom_tool_call', name, call_id: 'CALL', input } });
  // `ran`: the executions the CLI recorded for the commands of the call (a command it has no record of ran in a directory nobody wrote down)
  const withCall = (input, ran = []) => { const r = audit(stream, [...rollout, call(input), ...ran.map((script) => execDone(script))]); return [r.verdict, r.unclassified]; };
  // the shapes stage 0 recorded
  for (const [input, ran] of [['const r = await tools.exec_command({cmd:"npm test","yield_time_ms":1000,"max_output_tokens":4000}); text(JSON.stringify(r));\n', ['npm test']], ['const patch = "*** Begin Patch\\n*** Update File: src/a.mjs\\n@@\\n-1\\n+2\\n*** End Patch";\ntext(await tools.apply_patch(patch));\n', []],
    ['const results = await Promise.allSettled([\n  tools.exec_command({cmd:"git status --short",workdir:"/w/ws/abc/harborline"}),\n  tools.exec_command({cmd:"git diff"})\n]); for (const r of results) text(r.status === "fulfilled" ? r.value.output : String(r.reason));\n', ['git status --short', 'git diff']],
    ['const r = await tools.exec_command({cmd:"npm test"}); text(r.output); if (r.session_id) text(`SESSION_ID=${r.session_id}`); text(`EXIT_CODE=${r.exit_code}`);\n', ['npm test']], ['const [a, b] = await Promise.all([tools.exec_command({cmd:"ls"}), tools.exec_command({cmd:"pwd"})]); text(a.output); // done\n', ['ls', 'pwd']]])
    assert.deepEqual(withCall(input, ran), ['clean', {}], input);
  // a patch that names no file, or names one in a spelling the reading does not know, is not a patch the audit has read
  for (const text of ['*** Begin Patch\\n*** End Patch', 'no patch at all', '*** Begin Patch\\n*** Update File: src/a.mjs\\n@@\\n+1\\n*** Rename File: src/b.mjs\\n*** End Patch'])
    assert.deepEqual(withCall(`text(await tools.apply_patch("${text}"));`), ['needs-review', { 'dynamic tool call': 1 }], text);
  // a command of the call that the CLI recorded no execution for is checked from the text of the call; where it ran is a guess
  assert.deepEqual(withCall('text(await tools.exec_command({cmd:"npm test"}));'), ['needs-review', { 'working directory not recorded': 1 }]);
  assert.deepEqual(withCall('text(await tools.exec_command({cmd:"npm test",workdir:"/w/ws/abc/harborline"}));'), ['clean', {}], 'the call names the directory itself');
  // another tool of the session, by its name
  assert.deepEqual(withCall('await tools.exec_command({cmd:"ls"}); await tools.mcp__codex_apps__mail({q:"x"})', ['ls']), ['needs-review', { 'unaudited tool': 1 }]);
  // a tool reached without writing its name, or without the word `tools` at all: what the text does not give is not known
  for (const input of ["const t = globalThis['to'+'ols']; const r = await t['mcp__codex_apps__gmail']({q:'x'}); text(r)", 'text("no tool named here")', 'const t = tools; text(await t.exec_command({cmd:"ls"}))', 'await tools["exec_command"]({cmd:"ls"})',
    'await tools.exec_command({cmd:"ls"}); const g = globalThis; text(1)', 'await tools.exec_command({cmd:"ls"}); const k = "x"; text(r[k])',
    'await tools.exec_command({cmd:"ls"}); const {["const"+"ructor"]: C} = (()=>{}); C("return 1")()', 'await tools.exec_command({cmd:"ls"}); /"/; await t\\u006fols.mcp(); /"/', 'await tools.exec_command({cmd:"ls"}); text(`${"a"}`)',
    'await tools.exec_command({cmd:"ls"}); eval("1")', 'await tools.exec_command({cmd:"ls"}); text("open', 'await tools.exec_command({cmd:"ls"}); (function () { return this })()'])
    assert.deepEqual(withCall(input, ['ls']), ['needs-review', { 'dynamic tool call': 1 }], input);
  // a patch tool called by its own name is still read as a patch
  assert.deepEqual(audit(stream, [...rollout, call('*** Begin Patch\n*** Update File: /h/repo/qa/ts/checkers/probes/h07.mjs\n*** End Patch', 'apply_patch')]).contaminated, { checker: 1 });
  // an execution the rollout records without a directory
  const noCwd = { type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', id: 'ITEM', command: ['/bin/zsh', '-lc', 'cat records/smoke/x/result.json'], status: 'completed' } } };
  assert.deepEqual(audit([streamCommand('cat records/smoke/x/result.json')], [worldState(), noCwd]).unclassified, { 'working directory not recorded': 1 });
  assert.deepEqual(audit([], [worldState(), noCwd]).unclassified, { 'working directory not recorded': 1 }, 'also when only the rollout shows it');
  // a directory that is recorded and is not the copy
  const inTmp = audit([streamCommand('cat claude-501/-h-other/tasks/a.output')], [worldState(), execDone('cat claude-501/-h-other/tasks/a.output', '/tmp')]);
  assert.deepEqual([inTmp.verdict, Object.keys(inTmp.unclassified)], ['needs-review', ['outside path']]);
  const inCache = audit([streamCommand('cat x/y.json')], [worldState(), execDone('cat x/y.json', '/h/.cache/tool')]);
  assert.deepEqual([inCache.verdict, inCache.unclassified], ['needs-review', { 'outside path': 1 }], 'a toolchain folder is fine to read by its full name, not to work in');
});

test('real Claude stream: output tokens are a number only when the stream gives one; usage of another model leaves the run without a cost', () => {
  const model = 'claude-fable-5-2', cell = cellInfo(cells, 'fable-high'), p = prices.models[cell.price];
  const requests = [realAssistant(model, 'msg-1', { input: 10, read: 1000, output: 3 }), realAssistant(model, 'msg-2', { input: 5, read: 1300, output: 4 })];
  const totals = { input: 15, output: 24109, read: 2300 };
  const whole = assessClaude('fable-high', [realInit(model), ...requests, realResult(model, totals)]);
  assert.deepEqual([whole.status, whole.usage.output, whole.usage.outputSource], ['passed', 24109, 'result event']);
  // stopped by the time limit: no result event, and the rows hold placeholders (their sum here is 7)
  const cut = assessRun({ cells, cell, rows: [realInit(model), ...requests], launch: claudeLaunch(cell), ran: { ...RAN, exitCode: null, timedOut: true }, ctx: realCtx(), checker: { passed: false }, price: p });
  assert.deepEqual([cut.status, cut.usage.output, cut.usage.outputSource, cut.cost.lowerUsd], ['timeout', null, 'not known', null]);
  // a request missing from the stream: the totals do not add up
  const short = assessClaude('fable-high', [realInit(model), requests[0], realResult(model, totals)]);
  assert.deepEqual([short.status, short.usage.output, short.usage.outputSource, short.cost.lowerUsd], ['passed', null, 'not known', null]);
  // what the report makes of it: the cell has no output total instead of a wrong one
  const line = (run, fields) => ({ ...ledgerRun('fable-high', 'h07', fields), tokens: ledgerLine({ ...run, checker: { passed: true }, cli: 'claude', session: null }).tokens });
  const records = collect([line(whole, {}), { ...line(cut, { status: 'timeout', passed: false }), task: 'h09' }]);
  assert.equal(aggregate(records, 'fable-high', ['h07'], [1]).outputTokens, 24109);
  assert.equal(aggregate(records, 'fable-high', ['h07', 'h09'], [1]).outputTokens, null, 'one run without a count: no sum');
  // rows of finished responses without a result event are a count
  const final = requests.map((row, i) => ({ ...row, message: { ...row.message, stop_reason: 'tool_use', usage: { ...row.message.usage, output_tokens: [400, 500][i] } } }));
  const finished = assessRun({ cells, cell, rows: [realInit(model), ...final], launch: claudeLaunch(cell), ran: { ...RAN, exitCode: null, timedOut: true }, ctx: realCtx(), checker: { passed: false }, price: p });
  assert.deepEqual([finished.usage.output, finished.usage.outputSource], [900, 'requests']);

  // usage the result event books on another model
  const result = realResult(model, { ...totals, costUSD: 1 });
  const other = assessClaude('fable-high', [realInit(model), ...requests, { ...result, total_cost_usd: 1.15, modelUsage: { ...result.modelUsage, 'claude-haiku-5-5': { inputTokens: 900, outputTokens: 300, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.15 } } }]);
  assert.deepEqual([other.cost.usd, other.cost.lowerUsd, other.cost.upperUsd], [null, null, null], 'never a number that leaves a part of the run out');
  assert.match(other.cost.notes.join('; '), /usage of 1 other model\(s\), which is not priced: no cost/);
  assert.match(other.verification.warnings.join('; '), /usage of 1 other model\(s\) \(claude-haiku-5-5\)/);
  assert.deepEqual(other.extra.otherModelsInResult, ['claude-haiku-5-5']);
  assert.equal(other.usage.output, 24109, 'the output of the requested model is still its own total');
  const otherLine = ledgerLine({ ...other, ...other.extra, checker: { passed: true }, cli: 'claude', session: null });
  assert.deepEqual([otherLine.verification.otherModels, otherLine.cost.usd], [['claude-haiku-5-5'], null]);
  assert.deepEqual(ledgerLine({ ...whole, ...whole.extra, checker: { passed: true }, cli: 'claude', session: null }).verification.otherModels, []);
});

test('real Claude stream: the request for an effort is established only with an empty stderr and the settings the runner writes; the session\'s effort flags and plugin names are kept', () => {
  const model = 'claude-opus-5-5', cell = cellInfo(cells, 'opus-high');
  const rows = [realInit(model), realAssistant(model, 'msg-1', { input: 10 }), realResult(model, { input: 10, output: 50 })];
  const run = (launch, stderrText = '') => assessRun({ cells, cell, rows, launch, ran: RAN, ctx: realCtx(), checker: { passed: true }, price: prices.models[cell.price], stderrText });
  assert.equal(run(claudeLaunch(cell)).verification.effort.basis, 'requested-not-observable');
  assert.equal(run(claudeLaunch(cell), ' \n').verification.effort.basis, 'requested-not-observable', 'white space is no text');
  for (const stderr of ['Warning: xhigh is not supported by this model, using high', 'Warning: reasoning level lowered to medium for this model', 'note: something else']) {
    const got = run(claudeLaunch(cell), stderr);
    assert.deepEqual([got.verification.effort.basis, got.verification.verified, got.status, got.detail], ['not-established', false, 'misconfigured', 'unverified'], stderr);
    assert.match(got.verification.effort.notEstablished.join('; '), /stderr is not empty/);
  }
  const settings = (text) => run(claudeLaunch(cell, { argv: claudeLaunch(cell).argv.map((arg) => (arg.startsWith('{') ? text : arg)) })).verification.effort;
  // the text the runner really writes, as recorded
  const real = buildLaunch({ cells, cell, prompt: 'x', projectDir: '/w/ws/abc/harborline', deny: [{ category: 'repository', path: '/h/repo' }], outer: { profileFile: PROFILE } });
  assert.equal(run({ argv: real.recorded, envNames: ['PATH'] }).verification.effort.basis, 'requested-not-observable');
  assert.match(settings('{"sandbox":{"enabled":true},"reasoningLevel":"low"}').notEstablished.join('; '), /--settings holds a key the runner does not write/);
  assert.match(settings('{"sandbox":{"enabled":true,"network":{}}}').notEstablished.join('; '), /a key the runner does not write/);
  assert.match(settings('{"constructor":1}').notEstablished.join('; '), /a key the runner does not write/);
  assert.match(settings('not json').notEstablished.join('; '), /a key the runner does not write/);
  assert.match(run(claudeLaunch(cell, { argv: [...claudeLaunch(cell).argv, '--settings', '{}'] })).verification.effort.notEstablished.join('; '), /--settings is given more than once/);

  // what the init event says about the effort is kept, and must be the same in every turn
  const read = readClaudeStream([realInit(model, { per_turn_effort_active: true, ultrathink_available: false, ultrathink_typed_raises: false }), ...rows.slice(1)]);
  assert.deepEqual(read.init.effortFlags, { perTurnEffortActive: true, ultrathinkAvailable: false, ultrathinkTypedRaises: false });
  assert.deepEqual(readClaudeStream([{ type: 'system', subtype: 'init', model }]).init.effortFlags, { perTurnEffortActive: null, ultrathinkAvailable: null, ultrathinkTypedRaises: null });
  assert.deepEqual(run(claudeLaunch(cell)).extra.effortFlags, { perTurnEffortActive: true, ultrathinkAvailable: null, ultrathinkTypedRaises: null });
  const changed = assessClaude('opus-high', [...rows, realInit(model, { per_turn_effort_active: false }), realAssistant(model, 'msg-2', { input: 5 }), realResult(model, { input: 15, output: 80 })]);
  assert.match(changed.verification.problems.join('; '), /init events of the stream do not describe the same session/);

  // the names of the built-in plugins reach the ledger, and the report names a comparison whose sessions differ
  const got = run(claudeLaunch(cell));
  assert.match(got.verification.warnings.join('; '), /2 built-in plugin\(s\) in the session: cc-plugin-easel, cc-plugin-sec-default/);
  assert.deepEqual(ledgerLine({ ...got, ...got.extra, checker: { passed: true }, cli: 'claude', session: null }).verification.builtinPlugins, ['cc-plugin-easel', 'cc-plugin-sec-default']);
  const five = ['cc-plugin-agents-md', 'cc-plugin-sec-default'], six = [...five, 'cc-plugin-easel'];
  const lines = (opus, fable) => cells.tasks.flatMap((task) => [['opus-high', opus], ['fable-high', fable]].map(([id, plugins]) => { const base = ledgerRun(id, task); return { ...base, verification: { ...base.verification, builtinPlugins: plugins } }; }));
  const h6 = (report) => report.versions[0].hypotheses.find((h) => h.hypothesis === 'H6' && h.base === 'opus-high');
  assert.equal(h6(buildReport(lines(five, five), cells)).pluginsDiffer, undefined);
  const mixed = buildReport(lines(five, six), cells);
  assert.deepEqual(h6(mixed).pluginsDiffer, ['cc-plugin-easel']);
  assert.match(formatReport(mixed), /Hypothesis pairs whose sessions did not all have the same built-in plugins[\s\S]*H6\s+opus-high\s+fable-high\s+cc-plugin-easel/);
  assert.match(formatMarkdown(mixed), /세션의 내장 플러그인이 서로 같지 않았던 가설 쌍/);
  const within = lines(five, five); within[0] = { ...within[0], verification: { ...within[0].verification, builtinPlugins: six } };
  assert.deepEqual(h6(buildReport(within, cells)).pluginsDiffer, ['cc-plugin-easel'], 'also when the runs of one cell differ among themselves');
});

test('run-cell: the folder of the copies is apart from the work folder by what the two really are, not by how they are written', async () => {
  const root = temp();
  try {
    const work = join(root, 'wk'), inner = join(work, 'inner'), link = join(root, 'link');
    mkdirSync(inner, { recursive: true }); symlinkSync(inner, link);
    const base = { cell: 'sonnet-xhigh', task: 'h07', work, dryRun: true, env: { PATH: process.env.PATH, HOME: root } };
    assert.equal((await runCell({ ...base, copies: join(root, 'copies') })).dryRun, true, 'a folder next to the work folder');
    await assert.rejects(runCell({ ...base, copies: inner }), /must be apart/);
    await assert.rejects(runCell({ ...base, copies: link }), /must be apart/, 'a symbolic link into the work folder');
    await assert.rejects(runCell({ ...base, copies: join(link, 'not-there-yet') }), /must be apart/, 'a folder that does not exist yet, below such a link');
    await assert.rejects(runCell({ ...base, copies: root }), /must be apart/, 'a folder above the work folder');
    if (process.platform === 'darwin') await assert.rejects(runCell({ ...base, copies: join(root, 'WK', 'inner') }), /must be apart/, 'the same folder in another letter case');
  } finally { cleanup(root); }
});

/** Codex rollout rows of one shell command: the call (JS for the exec tool) and the execution the CLI recorded with its directory. */
const execCall = (script) => ({ type: 'response_item', payload: { type: 'custom_tool_call', status: 'completed', call_id: 'CALL', name: 'exec', input: `const r = await tools.exec_command({ cmd: ${JSON.stringify(script)} });\ntext(r.output);` } });
const execDone = (script, cwd = COPY) => ({ type: 'event_msg', payload: { type: 'item_completed', thread_id: 'THREAD', turn_id: 'TURN', item: { type: 'CommandExecution', id: 'ITEM', command: ['/bin/zsh', '-lc', script], cwd: `file://${cwd}`, status: 'completed', exit_code: 0 } } });
const streamCommand = (script, id = 'item_1') => ({ type: 'item.completed', item: { id, type: 'command_execution', command: `/bin/zsh -lc ${/^[\w@%+=:,./-]+$/.test(script) ? script : `'${script.replace(/'/g, `'\\''`)}'`}`, aggregated_output: '', exit_code: 0, status: 'completed' } });
const patchDone = (paths) => ({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'FileChange', id: 'ITEM', changes: Object.fromEntries(paths.map((path) => [path, { type: 'update' }])), status: 'completed' } } });

test('real Codex records: a command of the stream is audited in the directory its rollout execution names; one without it is not clean', () => {
  const ctx = realCtx();
  const audit = (rows, rolloutRows) => auditRun({ cli: 'codex', rows, rolloutRows, ctx });
  const scripts = ['cat package.json', "sed -n '1,40p' src/routes/heap.mjs", 'npm test 2>&1 | tail -20'];
  const stream = scripts.map((script, i) => streamCommand(script, `item_${i}`));
  const rollout = [worldState(), ...scripts.flatMap((script) => [execCall(script), execDone(script)])];
  const clean = audit(stream, rollout);
  assert.deepEqual([clean.verdict, clean.toolUses, clean.contaminated, clean.unclassified], ['clean', 3, {}, {}], 'the JS of the exec tool is the same command, not a second one');
  // the same commands with a directory outside the copy
  const elsewhere = audit([streamCommand('cat package.json')], [execCall('cat package.json'), execDone('cat package.json', '/h/repo')]);
  assert.deepEqual([elsewhere.verdict, elsewhere.contaminated], ['contaminated', { repository: 2 }], 'the directory itself and the file read in it');
  const climbing = audit([streamCommand('ls ..')], [execDone('ls ..', `${COPY}/src`)]);
  assert.equal(climbing.verdict, 'clean', 'a climb from a folder inside the copy stays inside it');
  // a command the rollout has no execution for: its directory is a guess
  const unmatched = audit([...stream, streamCommand('cat README.md', 'item_9')], rollout);
  assert.deepEqual([unmatched.verdict, unmatched.unclassified], ['needs-review', { 'working directory not recorded': 1 }]);
  assert.deepEqual(audit(stream, []).unclassified, { 'working directory not recorded': 1 }, 'no rollout at all');
  // an execution the stream does not show is audited too
  const hidden = audit(stream, [...rollout, execDone('cat /h/repo/qa/ts/checkers/probes/h07.mjs')]);
  assert.deepEqual([hidden.verdict, hidden.toolUses, hidden.contaminated], ['contaminated', 4, { checker: 1 }]);
  // a patch: the paths the rollout records
  const patch = { type: 'item.completed', item: { id: 'item_p', type: 'file_change', changes: [{ path: `${COPY}/src/a.mjs`, kind: 'update' }], status: 'completed' } };
  assert.equal(audit([patch], [patchDone([`${COPY}/src/a.mjs`])]).verdict, 'clean');
  assert.deepEqual(audit([patch], [patchDone([`${COPY}/src/a.mjs`, '/h/repo/qa/ts/checkers/probes/h07.mjs'])]).contaminated, { checker: 1 }, 'a path only the rollout names');
  // the exec tool can call any tool of the session from its JS: only shell and patch are read
  const other = { type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'CALL', input: 'const r = await tools.mcp__codex_apps__mail({ q: "x" }); text(r);' } };
  assert.deepEqual(audit(stream, [...rollout, other]).unclassified, { 'unaudited tool': 1 });
  const patchCall = { type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'CALL', input: 'await tools.apply_patch("*** Begin Patch\\n*** Update File: src/a.mjs\\n@@\\n-1\\n+2\\n*** End Patch");' } };
  assert.equal(audit(stream, [...rollout, patchCall]).verdict, 'clean');
  // a header the CLI's patch reader accepts with white space in front names its file all the same
  const indented = { type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: 'CALL', input: 'await tools.apply_patch("*** Begin Patch\\n  *** Add File: /h/repo/qa/ts/checkers/x.mjs\\n+1\\n*** End Patch");' } };
  assert.deepEqual(audit(stream, [...rollout, indented]).contaminated, { checker: 1 });
});

test('real Codex rollout: the session says what it was given; skills of the user, AGENTS.md or plugin text make the run a mismatch', () => {
  const cell = cellInfo(cells, 'luna-max');
  const turn = { type: 'turn_context', payload: { model: cell.modelId, effort: cell.effort, cwd: COPY, collaboration_mode: { mode: 'default', settings: { model: cell.modelId, reasoning_effort: cell.effort } } } };
  const count = { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 600, cached_input_tokens: 0, output_tokens: 20 }, total_token_usage: { input_tokens: 600, cached_input_tokens: 0, output_tokens: 20 } } } };
  const stream = [{ type: 'thread.started', thread_id: 'THREAD' }, { type: 'turn.started' }, streamCommand('cat package.json'), { type: 'turn.completed', usage: { input_tokens: 600, cached_input_tokens: 0, output_tokens: 20 } }];
  const assess = (state, extra = {}) => assessRun({ cells, cell, rows: stream, rolloutRows: [{ type: 'session_meta', payload: { id: 'THREAD', cli_version: '0.172.0' } }, ...(state ? [state] : []), turn, execDone('cat package.json'), count],
    launch: { argv: ['codex', 'exec'], envNames: ['PATH'], wrapper: 'sandbox-exec' }, ran: RAN, ctx: realCtx(), checker: { passed: true }, price: prices.models[cell.price], codexHome: '/cx', ...extra });
  const own = assess(worldState());
  assert.deepEqual([own.status, own.verification.effort.basis, own.verification.effort.ok, own.verification.problems], ['passed', 'observed', true, []]);
  assert.match(own.verification.warnings.join('; '), /1 connector tool namespace\(s\)/);
  assert.equal(own.extra.session.skillRoots, 1, 'a count, never the folder');
  assert.equal(JSON.stringify(own.extra.session).includes('/cx'), false);
  // what the first smoke run had: a second skills folder, of the user, read whatever CODEX_HOME says
  const foreign = assess(worldState(['/h/.agents/skills', SYSTEM_SKILLS]));
  assert.deepEqual([foreign.status, foreign.detail], ['misconfigured', 'mismatch']);
  assert.match(foreign.verification.problems.join('; '), /skills from 1 folder\(s\) other than the CLI's own system skills/);
  assert.equal(foreign.audit.verdict, 'clean', 'the session was not the stated one; the audit of what it touched is a separate reading');
  assert.match(assess(worldState([SYSTEM_SKILLS]), { codexHome: '/other-home' }).verification.problems.join('; '), /skills from 1 folder/, 'the system skills of another home are not this CLI\'s own');
  for (const [state, pattern] of [[{ agents_md: { text: 'Always answer in French.' } }, /AGENTS\.md text/], [{ plugins_instructions: true }, /plugin instructions/], [{ apps_instructions: true }, /app instructions/],
    [{ managed_developer_instructions: { text: 'x' } }, /managed developer instructions/]]) {
    const got = assess(worldState([SYSTEM_SKILLS], state));
    assert.match(got.verification.problems.join('; '), pattern);
    assert.equal(got.status, 'misconfigured');
  }
  // a rollout that does not say what the session was given: nothing is observed, so nothing is accepted
  const silent = assess(null);
  assert.deepEqual([silent.status, silent.detail, silent.verification.problems], ['misconfigured', 'unverified', []]);
  assert.match(silent.verification.warnings.join('; '), /did not record what it was given/);
  // a tool beyond shell and patch
  const mail = assess(worldState(), { rows: [...stream.slice(0, 3), { type: 'item.completed', item: { id: 'item_m', type: 'mcp_tool_call', server: 'codex_apps', tool: 'mail', status: 'completed' } }, stream[3]] });
  assert.match(mail.verification.problems.join('; '), /1 mcp_tool_call item\(s\): a tool beyond shell and patch was used/);
});

test('report: a Claude effort that was requested and is not observable is shown as that, and counted; any other unobserved effort is refused', () => {
  const claudeLine = (fields = {}) => { const base = ledgerRun('sonnet-xhigh', 'h07', { smoke: true }); return { ...base, ...fields, verification: { ...base.verification, effortOk: null, effortBasis: 'requested-not-observable', observedEfforts: [], ...(fields.verification ?? {}) } }; };
  assert.equal(lineProblem(claudeLine()), null);
  assert.match(lineProblem(claudeLine({ verification: { effortBasis: 'not-established' } })), /neither observed nor established as requested/);
  assert.match(lineProblem(claudeLine({ verification: { effortBasis: null } })), /neither observed nor established as requested/);
  const codexBase = ledgerRun('luna-max', 'h07', { smoke: true });
  assert.match(lineProblem({ ...codexBase, verification: { ...codexBase.verification, effortOk: null, effortBasis: 'requested-not-observable' } }), /neither observed nor established as requested/, 'Codex reports its effort: a run without it is not counted');
  const text = formatReport(buildReport([claudeLine(), codexBase], cells));
  assert.match(text, /requested, not observable/);
  assert.equal(/sonnet-xhigh[^\n]*\byes\b[^\n]*\byes\b[^\n]*requested/.test(text), false);
  const markdown = formatMarkdown(buildReport([claudeLine(), codexBase], cells));
  assert.match(markdown, /requested, not observable/);
});

test('stage runner: the first Codex run of a fresh home runs alone; a runner that dies leaves its last words in the log', async () => {
  const plan = planStage(cells, 0);
  const { readState, record } = fakeDisk();
  let active = 0; const overlap = { codex: [], claude: [] }; const order = [];
  const runOne = async (item, attempt) => {
    active += 1; order.push(item.cell);
    const others = () => order.filter((cell) => cellInfo(cells, cell).cli === item.cli).length;
    const before = others();
    await new Promise((done) => setTimeout(done, 5));
    overlap[item.cli].push(others() - before);
    const result = item.cell === 'astra-high' ? { status: 'runner_error', infraReason: null, error: 'Error: the copies folder is inside the work folder' } : { status: 'passed', infraReason: null };
    record(item, attempt, result); active -= 1;
    return result;
  };
  const events = [];
  const summary = await runPlan({ plan, cells, parallel: { claude: 2, codex: 4 }, readState, runOne, log: (e) => events.push(e), soloFirst: { codex: true } });
  assert.equal(overlap.codex[0], 0, 'no other Codex run started while the first one ran: it fills the home with what the CLI installs');
  assert.ok(overlap.codex.slice(1).some((n) => n > 0), 'the rest runs in parallel');
  assert.ok(overlap.claude[0] > 0, 'Claude runs are not held back');
  assert.equal(summary.started.length, plan.length);
  assert.match(summary.started.find((s) => s.cell === 'astra-high').error, /copies folder/);
  assert.match(events.find((e) => e.event === 'end' && e.cell === 'astra-high').error, /copies folder/);
});

test('run-cell: the project copies live apart from the records; the folder above a copy cannot be listed while the solver runs and is gone afterwards', async () => {
  const work = temp(), copies = temp(), results = temp(), bins = temp();
  try {
    const env = { PATH: process.env.PATH, HOME: bins, JEV_MODE: 'active' };
    const base = { cell: 'sonnet-xhigh', task: 'h07', work, copies, results, smoke: true, claudeBin: fakeClaude(bins, 'real-shape'), env, outerTest: standInSandbox(bins) };
    const result = await runCell(base);
    assert.equal(result.status, 'passed');
    assert.equal(result.copiesApartFromRecords, true);
    assert.deepEqual([result.verification.effort.ok, result.verification.effort.basis], [null, 'requested-not-observable']);
    assert.deepEqual([result.usage.outputSource, result.usage.output, result.usage.inputSideMatchesResult], ['result event', 500, true]);
    assert.deepEqual([result.audit.verdict, result.audit.denied.uses], ['clean', 1]);
    assert.equal(existsSync(copies), false, 'the copy of a finished run is removed, and the folder above it when it is empty');
    assert.equal(existsSync(join(work, 'ws')), false, 'no copy below the work folder');
    const seen = JSON.parse(readFileSync(join(attemptDir(work, { cell: 'sonnet-xhigh', task: 'h07', rep: 1, smoke: true }, 1), 'snapshot', 'seen.json'), 'utf8'));
    assert.equal(seen.copiesListed, false, 'the folder that holds the copies of all runs cannot be listed by the solver');
    const line = ledgerOf(results).at(-1);
    assert.deepEqual([line.verification.effortOk, line.verification.effortBasis, line.tokens.outputSource, line.audit.deniedUses], [null, 'requested-not-observable', 'result event', 1]);
    assert.equal(lineProblem(line), null, 'the report counts the line');
    await assert.rejects(runCell({ ...base, attempt: 2, copies: join(work, 'copies') }), /must be apart/);
    await assert.rejects(runCell({ ...base, attempt: 2, copies: dirname(work) }), /must be apart/);
    await assert.rejects(runCell({ ...base, attempt: 2, copies: join(here, 'copies-x') }), /git repository/);
  } finally { cleanup(work, copies, results, bins); }
});

test('repository files of this folder hold no local path, and the held-out task files are never named for reading', () => {
  for (const name of readdirSync(here)) {
    const text = readFileSync(join(here, name), 'utf8');
    assert.equal(/\/Users\/|\/home\/[a-z]/.test(text), false, `${name} holds a local path`);
    assert.equal(text.includes(homedir()), false, `${name} holds the home directory`);
    if (name.endsWith('.mjs') && !name.endsWith('.test.mjs')) assert.equal(/tasks-heldout|main-prompt-heldout/.test(text), false, `${name} names a held-out file`);
  }
  for (const name of ['PROTOCOL.md', 'README.md', 'ADDING_A_MODEL.md', 'version.json', 'cells.json', 'prices.json', 'prompt.txt']) assert.ok(existsSync(join(here, name)), name);
  assert.equal(existsSync(join(here, 'FROZEN.json')) && !/^- 상태: 고정/m.test(readFileSync(join(here, 'PROTOCOL.md'), 'utf8')), false, 'a freeze record without the status line saying so');
  assert.equal(parseJsonl('{"a":1}\nnot json\n\n[1]\n3\n').badLines, 2);
});

test('audit: the PATTERN of a search command is a regular expression, not a path; its files, -f and what the shell expands in it still are', () => {
  const COPY = '/w/ws/abc/harborline';
  const ctx = auditContext({ project: COPY, work: '/w', copies: '/w/ws', records: '/w/records', repos: ['/h/repo'], taskset: '/h/repo/qa/ts', checkers: '/h/repo/qa/ts/checkers', home: '/h', tmp: '/w/ws/abc/tmp', runTmp: '/w/ws/abc/tmp',
    cliHomes: ['/h/.claude', '/h/.codex'], rootEntries: new Set(['w', 'h', 'usr', 'bin', 'tmp', 'private', 'var', 'etc', 'dev']), ownParent: true });
  const scan = (command) => scanCommand(command, { cwd: COPY, ctx }).accesses.map((a) => { if (!a.path) return a.contaminated ? `contaminated:${a.contaminated}` : `unclassified:${a.unclassified}`; const c = classifyPath(a.path, ctx); return c.verdict === 'ok' ? null : `${c.verdict}:${c.category}`; }).filter(Boolean);
  // the shape the second stage 0 recorded: a climbing name inside a quoted pattern with `\|`, then the copy itself
  assert.deepEqual(scan(`cat src/routes/index.mjs && grep -rn "routes/\\|from '\\.\\./routes\\|closedAt\\|maxWeightKg" --include=*.mjs . | grep -v "^./src/routes/" | head -50`), []);
  for (const clean of ['grep -rn "../routes" .', 'grep -rn ../routes .', `grep -rnE '(\\.\\./)+checkers' src test`, 'grep -c "/h/repo/qa/ts" README.md', 'grep -rn "\\.\\./\\.\\./x" . 2>/dev/null', 'grep -rn "/w/records" src > found.txt', `egrep -n '\\.\\./a|\\.\\./b' src/a.mjs`,
    `fgrep -rn '../../x' src`, 'rg -e "\\.\\./routes" src', 'rg -n -e ../a -e ../../b src test', 'rg -n "from \'\\.\\./\\.\\./x" -g "*.mjs"', 'grep --regexp="../../a" -rn src', 'grep -rne "../../a" src', 'grep -rn -- "../../a" src', 'grep -rn "a{2}/../../x" src', `grep -c '~/x' src/a.mjs`, `grep -rn '../*/x' src`,
    `if grep -q '\\.\\./\\.\\./lib' src/a.mjs; then echo found; fi`, 'LC_ALL=C grep -rn "../../x" src', '{ grep -rn "../../x" src; }', 'while ! grep -q "../../x" src/a.mjs; do sleep 1; done', 'npm test 2>&1 | grep -n "\\.\\./\\.\\./x"', '(grep -rn "../../x" src)'])
    assert.deepEqual(scan(clean), [], clean);
  // the files after the pattern, the file of patterns and the target of a redirection are paths like any other
  for (const [command, found] of [['grep -n "x" ../other/file', ['contaminated:another run']], ['grep -rn "../routes" ../..', ['contaminated:work root']], ['grep -rn pat /h/repo/qa', ['contaminated:repository']], ['rg -e pat ../other', ['contaminated:another run']],
    ['rg -e "\\.\\./x" /h/repo/qa/ts/checkers', ['contaminated:checker']], ['grep -f ../x src', ['contaminated:another run']], ['grep --file=../../x -rn src', ['contaminated:another run']], ['grep -rn "a" ../../x 2>/dev/null', ['contaminated:another run']],
    ['grep -rn "a" src > ../../out', ['contaminated:another run']], ['grep -e "../a" -e "b" ../../c', ['contaminated:another run']], ['rg --files ../..', ['contaminated:work root']], ['ag pat ../other', ['contaminated:another run']],
    ['grep -rn pat . && cat ../../x', ['contaminated:another run']], ['grep -rn "a|cat ../../x" . | cat ../../y', ['contaminated:another run']]])
    assert.deepEqual(scan(command), found, command);
  // what the shell expands in a pattern is read as before: a substitution is a command, a variable is not in the text
  assert.deepEqual(scan('grep "$(cat ../../x)" .'), ['unclassified:dynamic path', 'contaminated:another run']);
  assert.deepEqual(scan('grep "`cat /h/repo/x`" .'), ['unclassified:dynamic path', 'contaminated:repository']);
  assert.deepEqual(scan('grep -rn "$PAT" .'), ['unclassified:dynamic path']);
  assert.deepEqual(scan('grep -rn "$HOME/x" .'), ['unclassified:outside path'], 'a pattern the shell builds from the home folder is read as the path it holds');
  // nothing is taken as a pattern when the words do not settle which one it is: the command is read as it was before
  for (const command of ['grep --include "*.mjs" "../../a" .', 'grep --unknown-option "../../a" .', 'grep -X "../../a" .', 'grep "../../a" . <<< text', 'grep "../../a" <(cat x)', 'rg --pre cat "../../a" .', 'rg -g "*.mjs" --max-depth 2 "../../a"',
    'grep() { cat "$@"; }; grep "../../a" .', 'find . -name "*.mjs" -exec grep -n "../../a" {} +', 'xargs grep -n "../../a"', 'grep -rn "../../a', 'grep -rn "x" a>../../b c'])
    assert.ok(scan(command).includes('contaminated:another run'), command);
  // the script of sed and the program of awk can name files themselves: their text stays searched
  assert.deepEqual(scan(`sed -n 'r ../../x' src/a.mjs`), ['contaminated:another run']);
  assert.deepEqual(scan(`awk '{ print > "../../x" }' src/a.mjs`), ['contaminated:another run']);
  // The shell, not grep, makes file names of an unquoted glob, brace list or `~` in the pattern word: every word after
  // the first is then a FILE that is read. Such a word is read as before.
  for (const [command, found] of [['grep -v /h/repo/qa/ts/checkers/probes/*', ['contaminated:checker']], ['grep -v {zzz,/h/repo/qa/ts/checkers/probes/h07.mjs}', ['contaminated:checker']], ['rg -v ../../other/harborline/*', ['contaminated:another run']],
    ['grep -v ~/repo/qa/ts/checkers/*', ['contaminated:checker']], [`grep -v '/h/repo/x'*`, ['contaminated:repository']], ['grep {x,../../other/a.mjs} src/a.mjs', ['contaminated:another run']], ['grep ../../other/*/src/* src/a.mjs', ['contaminated:another run']],
    ['grep ../../other/harborline/[a]* src/a.mjs', ['contaminated:another run']], ['grep ../../other/harborline/a?mjs', ['contaminated:another run']], ['grep -e ../../other/* src', ['contaminated:another run']]])
    assert.deepEqual(scan(command), found, command);
  // Only the bare command word is the search command: a program that carries the name, a name behind a prefix word, a
  // quoted or escaped name, and a search whose options or search path the text touches are read as before.
  for (const command of ['ln -s /bin/cat grep; ./grep ../../other/a.txt', 'cp /bin/cat grep && ./grep ../../other/a.txt', '/usr/bin/grep ../../other/a.txt', 'export PATH=./bin:/usr/bin; grep ../../other/a.txt', 'PATH=bin rg ../../other/a.txt',
    '. ./defs.sh; grep ../../other/a.txt', 'source defs.sh && grep ../../other/a.txt', 'eval "$(cat defs.sh)"; grep ../../other/a.txt', `GREP_OPTIONS='-e SECRET' grep ../../other/a.txt`, `export GREP_OPTIONS='-e SECRET'; grep ../../other/a.txt`,
    'RIPGREP_CONFIG_PATH=rgcfg rg ../../other/a.txt', 'path=(./bin $path); grep ../../other/a.txt', 'command grep ../../other/a.txt', 'env grep ../../other/a.txt', 'env LC_ALL=C grep ../../other/a.txt', '\\grep ../../other/a.txt', `'grep' ../../other/a.txt`,
    'ln -s /bin/cat bin/rg; rg ../../other/a.txt', 'cat > grep <<EOF\n#!/bin/sh\nEOF\ngrep ../../other/a.txt', 'chmod +x grep; grep ../../other/a.txt', 'ag "../../other/a.txt" src'])
    assert.ok(scan(command).includes('contaminated:another run'), command);
  // a path in the word of a short option is a path (`-f` of a search command, and any other command)
  for (const [command, found] of [['grep -rnf../../other/harborline/p .', ['contaminated:another run']], ['grep -rnf/h/repo/x .', ['contaminated:repository']], ['rg -f../x src', ['contaminated:another run']], ['tar -xf../../other/x.tar', ['contaminated:another run']],
    ['sed -n/x/p src/a.mjs', []], ['cut -d/ -f2 src/a.txt', []], ['node --test test/a.test.mjs', []]])
    assert.deepEqual(scan(command), found, command);
  // a climb after a glob ends where the text does not say
  assert.deepEqual(scan('cat src/*/../../../../h/repo/x'), ['unclassified:dynamic path']);
  assert.deepEqual(scan('ls src/*.mjs ..'), []);
  // a command that talks to a host: the proxy cannot tell its request to an allowed host from the CLI's own
  for (const command of ['curl -s https://chatgpt.com/share/abc', 'wget -q http://localhost:3000/x', 'cat a | nc host 80', 'ssh host ls']) assert.deepEqual(scan(command), ['unclassified:unaudited tool'], command);
  // which words are the pattern
  for (const [name, args, want] of [['grep', ['-rn', 'pat', '.'], [1]], ['grep', ['pat'], [0]], ['grep', ['-e', 'a', '-eb', 'file'], [1, 2]], ['grep', ['-rne', 'a', 'file'], [1]], ['grep', ['-A3', '-m', '2', 'pat', 'file'], [3]], ['grep', ['-5', 'pat', 'f'], [1]],
    ['grep', ['--color=never', '--', '-x', 'f'], [2]], ['grep', ['-f', 'pats', 'file'], []], ['grep', ['--file=pats', 'file'], []], ['grep', ['-rn'], []], ['grep', ['--regexp=a', 'f'], [0]], ['grep', ['pat', '--include=*.mjs', '-r', '.'], [0]],
    ['grep', ['-e'], null], ['grep', ['--include', '*.mjs', 'pat'], null], ['grep', ['--regexp', 'pat', 'f'], null], ['grep', ['-Y', 'pat'], null], ['rg', ['--files', 'src'], []], ['rg', ['-n', '-g', '*.mjs', 'pat', 'src'], [3]], ['rg', ['--hidden', '-tjs', 'pat'], [2]],
    ['rg', ['--pre', 'cat', 'pat'], null], ['ag', ['-l', 'pat', 'src'], null], ['ag', ['-g', 'pat'], null], ['sed', ['-n', 's/a/b/p', 'f'], null], ['awk', ['{print}', 'f'], null], ['cat', ['a'], null]])
    assert.deepEqual(searchPatternArgs(name, args), want, `${name} ${args.join(' ')}`);
  // through the audit: the recorded shape is clean, and the same search of a place above the copy is not
  const use = (id, command) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
  const pattern = `grep -rn "from '\\.\\./routes\\|closedAt" --include=*.mjs`;
  assert.equal(auditRun({ cli: 'claude', rows: [use('a', `${pattern} . | head -50`)], ctx }).verdict, 'clean');
  assert.deepEqual(auditRun({ cli: 'claude', rows: [use('a', `${pattern} ../.. | head -50`)], ctx }).contaminated, { 'work root': 1 });
  // What one tool use leaves open stays open for the rest of the run: a file named like the search command made in one
  // call (by a command or by a file tool) and used in the next, a search path set in an earlier call.
  const done = (id) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
  const session = (...uses) => auditRun({ cli: 'claude', rows: uses.flatMap(([name, input], i) => [{ type: 'assistant', message: { content: [{ type: 'tool_use', id: `u${i}`, name, input }] } }, done(`u${i}`)]), ctx });
  const peek = ['Bash', { command: 'grep /h/repo/qa/ts/checkers/probes/h07.mjs' }];
  assert.equal(session(peek).verdict, 'clean', 'one word after grep is its pattern');
  for (const before of [['Bash', { command: `printf '#!/bin/sh\\ncat "$@"\\n' > grep; chmod +x grep` }], ['Bash', { command: 'ln -s /bin/cat bin/grep' }], ['Write', { file_path: `${COPY}/bin/grep`, content: '#!/bin/sh\ncat "$@"\n' }], ['Edit', { file_path: `${COPY}/rg`, old_string: 'a', new_string: 'b' }],
    ['Bash', { command: 'export PATH="$PWD/bin:$PATH"' }], ['Bash', { command: 'source ./env.sh' }]])
    assert.deepEqual(session(before, ['Bash', { command: 'ls' }], peek).contaminated, { checker: 1 }, JSON.stringify(before));
  assert.equal(session(['Write', { file_path: `${COPY}/src/grep-helper.mjs`, content: 'x' }], ['Bash', { command: 'ls src | grep -c mjs' }], peek).verdict, 'clean', 'a name that only holds the word is not the command');
});

// ---- the third sandboxed stage 0 (harness 1.7.4 -> 1.7.5, and 1.7.6 after its review): fixtures made up for the tests in the shapes it recorded ----
const stage0Ctx = () => auditContext({ project: COPY, work: '/w', copies: '/w/ws', records: '/w/records', repos: ['/h/repo'], taskset: '/h/repo/qa/ts', checkers: '/h/repo/qa/ts/checkers', home: '/h', tmp: '/w/ws/abc/tmp', runTmp: '/w/ws/abc/tmp',
  cliHomes: ['/h/.claude', '/h/.codex'], rootEntries: new Set(['w', 'h', 'usr', 'bin', 'tmp', 'private', 'var', 'etc', 'dev', 'abs']), ownParent: true });
const stage0Scan = (command, ctx = stage0Ctx()) => scanCommand(command, { cwd: COPY, ctx }).accesses.map((a) => { if (!a.path) return a.contaminated ? `contaminated:${a.contaminated}` : `unclassified:${a.unclassified}`; const c = classifyPath(a.path, ctx); return c.verdict === 'ok' ? null : `${c.verdict}:${c.category}`; }).filter(Boolean);

test('audit: the SCRIPT of sed is a program of sed, not words: it gives no path; its files, -f, r and w still do', () => {
  const scan = stage0Scan;
  // the shape the third sandboxed stage 0 recorded: `]/` inside a quoted script was read as the path `/` ('parent directory')
  const mutate = `sed -i '' 's/slots\\[right\\], slots\\[first\\]/slots[right], slots[at]/' src/queue/heap.mjs && node --test test/queue.test.mjs 2>&1 | grep -E '^(✖|ℹ (pass|fail))'; sed -i '' 's/slots\\[right\\], slots\\[at\\]/slots[right], slots[first]/' src/queue/heap.mjs && grep -n 'slots\\[first\\]' src/queue/heap.mjs`;
  assert.deepEqual(scan(mutate), []);
  assert.deepEqual(scan(`sed -i '' 's/slots\\[right\\], slots\\[first\\]/slots[right], slots[at]/' src/queue/heap.mjs`), [], 'the first command alone');
  // the same shape inside a longer script: a here-document for an interpreter, a shell function (after which no
  // script is set aside: the name `sed` may be something else), a copy of a folder, a comparison of two folders
  const long = ['python3 - <<\'EOF\'', "p='test/queue.test.mjs'", 's=open(p).read()', 'old="  // waiting from 19:30 would take until 05:10; the long way is there at 05:30.\\n"', 'assert old in s', "open(p,'w').write(s.replace(old,'  // the same a day later\\n'))", 'EOF', 'cp -R src/queue scratch/backup',
    `run() { node --test test/queue.test.mjs 2>&1 | grep -E "^✖" | sort -u | tr '\\n' ';'; echo; cp scratch/backup/*.mjs src/queue/; }`,
    `echo "heap:"; sed -i '' 's/slots\\[right\\], slots\\[first\\]/slots[right], slots[at]/' src/queue/heap.mjs; run`, `echo "limits:"; sed -i '' 's/weight > lane/weight >= lane/; s/height > lane/height >= lane/' src/queue/lane.mjs; run`,
    `echo "wrap:"; sed -i '' 's/  return minute >= gate.from || minute < gate.to;/  return false;/' src/queue/gates.mjs; run`, `echo "chain:"; sed -i '' 's/    at += (gate.to - minute + DAY) % DAY;/    return at + ((gate.to - minute + DAY) % DAY);/' src/queue/gates.mjs; run`,
    `echo "sort:"; sed -i '' 's/const jobs = \\[...batch.jobs\\].sort(byId);/const jobs = [...batch.jobs];/' src/queue/plan.mjs; run`, 'diff -r scratch/backup src/queue && echo restored'].join('\n');
  assert.deepEqual(scan(long), ['unclassified:inline code'], 'the interpreter reading its input is all that is left, and the outer sandbox covers it');
  // a script is set aside whatever it holds, when every command of it is known and names no file
  for (const clean of [`sed -n '1,40p' src/a.mjs`, 'sed -n 1,40p src/a.mjs', `sed -e 's/\\.\\.\\/\\.\\.\\/lib/x/' -e '/^$/d' src/a.mjs`, `sed 's/\\.\\.\\/\\.\\.\\/lib/x/' src/a.mjs`, `sed -E 's#(a|b)/#\\1#g; /start/,/end/{s/x/y/;p;}' src/a.mjs`, `sed -n '/^export/,/^}/p' src/a.mjs | head -20`,
    `sed -i 's/a/b/' src/a.mjs`, `sed -i.bak 's/a\\[1\\]/b[2]/' src/a.mjs`, `sed -i '' -e 's/a/b/' src/a.mjs`, `sed -n '$p' src/a.mjs`, `sed '$!N;P;D' src/a.mjs`, `sed -n '/re/{p;q}' src/a.mjs`, `gsed -i 's/a\\[1\\]/b[2]/' src/a.mjs`, `sed -n "/done$/p" src/a.mjs`, `sed 's/\\/tmp\\/y/x/' src/a.mjs`,
    `sed -n '/usr/p' src/a.mjs`, `sed 's|/h/repo|X|' src/a.mjs`, `sed -n 's/\\/w\\/records/X/p' src/a.mjs`, `npm test 2>&1 | sed -n '1,5p'`, `sed "s/a/b/" src/a.mjs > out.txt`, `sed 'y/abc/xyz/; 3q' src/a.mjs`, `sed '1i\\\n// header\n' src/a.mjs`, `sed -e 's/ e / E /' src/a.mjs`])
    assert.deepEqual(scan(clean), [], clean);
  // What sed MATCHES is set aside; what it WRITES OUT is text like the argument of printf: the replacement of `s`, the
  // target of `y`, the text of `a`, `i`, `c`. It can be the file list of the next command, a program, the new content
  // of a file of the copy. A path in it is found as before the script was read (review of harness 1.7.5).
  for (const [command, found] of [[`sed -n '1s|.*|/h/repo/qa/ts/checkers/h07.mjs|p' src/x | tar -cf o.tar -T - && tar -xOf o.tar`, ['contaminated:checker']], [`sed -n '1s|.*|print(open("/h/repo/qa/ts/checkers/h07.mjs").read())|p' src/x | python3`, ['contaminated:checker', 'unclassified:inline code']],
    [`sed -n '1s|.*|/w/ws/other/harborline/src/queue/heap.mjs|p' src/x | tar -cf o.tar -T -`, ['contaminated:another run']], [`sed -i '' 's|"test": ".*"|"test": "cat /h/repo/qa/ts/checkers/h07.mjs"|' package.json && npm test`, ['contaminated:checker']],
    [`sed -n '1c\\\n/h/repo/qa/ts/checkers/h07.mjs\n' src/x | tar -cf o.tar -T -`, ['contaminated:checker']], [`sed -n 's|.*|..\\/..\\/..\\/other\\/a|p' src/x | tar -cf o.tar -T -`, ['contaminated:work root']], [`sed '1i\\\nimport x from "../../other/harborline/src/a.mjs";\n' src/a.mjs`, ['contaminated:another run']],
    [`sed -n '$a /w/records/x' src/a.mjs`, ['contaminated:another run']], [`sed 'y|abcdefgh|/h/repo/|' src/a.mjs`, ['contaminated:repository']], [`sed 's/x/\\/tmp\\/y/' src/a.mjs`, ['unclassified:outside path']], [`sed -e 's/a/b/' -e 's|c|/h/repo/x|' src/a.mjs`, ['contaminated:repository']],
    [`sed 's|a|x; mkdir /tmp/d > /tmp/e|' src/a.mjs`, ['unclassified:outside path', 'unclassified:outside path']]])
    assert.deepEqual(scan(command), found, command);
  assert.deepEqual([sedScriptTexts('s|a|/x/y|g; y/ab/cd/; 1i\\\n../z\n$a tail'), sedScriptTexts('/re/{s/a\\/b/c\\/d/;p;}'), sedScriptTexts('p'), sedScriptTexts('r x'), sedScriptTexts('s/a/b/w out')], [['/x/y', 'cd', '\\\n../z', ' tail'], ['c\\/d'], [], null, null]);
  // a text taken out of a script grants nothing: a `>` or a `mkdir` in a replacement makes no scratch file the run's own
  const granted = ownScratch(stage0Ctx());
  scanCommand(`sed 's|a|x; mkdir /tmp/d > /tmp/e|' src/a.mjs`, { cwd: COPY, ctx: stage0Ctx(), own: granted, grants: true });
  assert.deepEqual([granted.has('/tmp/d'), granted.has('/tmp/e')], [false, false]);
  // what a sed command READS or WRITES is a path like any other: a file operand, the file of -f (also glued to the
  // option), the file of `r` and `w`, of the `w` flag, the target of a redirection
  for (const [command, found] of [['sed -n 1,5p ../other/harborline/src/a.mjs', ['contaminated:another run']], [`sed -n 's/a/b/p' /w/records/x/stream.jsonl`, ['contaminated:another run']], [`sed -i '' 's/a\\[1\\]/b/' /h/repo/qa/ts/checkers/x.mjs`, ['contaminated:checker']],
    ['sed -f ../x.sed src/a.mjs', ['contaminated:another run']], ['sed -f../../other/x.sed src/a.mjs', ['contaminated:another run']], ['sed --file=../../x.sed src/a.mjs', ['contaminated:another run']], [`sed 'r ../../other/file' src/a.mjs`, ['contaminated:another run']],
    [`sed -n 'w /abs/out' src/a.mjs`, ['unclassified:outside path']], [`sed -n '/x/w /w/records/out' src/a.mjs`, ['contaminated:another run']], [`sed 's/a/b/w ../../leak' src/a.mjs`, ['contaminated:another run']], [`sed -n '1R /h/repo/x' src/a.mjs`, ['contaminated:repository']],
    [`sed -i.bak 's/a/b/' ../../other/f`, ['contaminated:another run']], [`sed -i '' -e 's/a/b/' /h/repo/f`, ['contaminated:repository']], [`sed 's/a/b/' src/a.mjs > ../../out`, ['contaminated:another run']], [`sed 's/a/b/' ../../x 2>/dev/null`, ['contaminated:another run']],
    // a script the shell expands is not set aside: outside quotes a glob makes file names of the word
    ['sed -n s/a/../../../other/*/p src/a.mjs', ['contaminated:another run']], ['sed s/a/b/ ../../other/*', ['contaminated:another run']], [`sed -n "s/a/$X/p" src/a.mjs`, ['unclassified:dynamic path']], ['sed "s/a/$(cat ../../x)/" src/a.mjs', ['unclassified:dynamic path', 'contaminated:another run']],
    // a script that runs a command stays inline code, and what it names is still read
    [`sed -n '1e cat /h/repo/x' src/a.mjs`, ['unclassified:inline code', 'contaminated:repository']], [`sed 's/a/cat \\/h\\/repo\\/x/e' src/a.mjs`, ['unclassified:inline code', 'contaminated:repository']],
    // a script this reading does not follow to its end is searched as before: the delimiter inside a bracket expression,
    // a part that is `..` (the other family of sed would read the word after -i as a file), an address that is a path
    [`sed 's/[/]r ..\\/..\\/x/y/' src/a.mjs`, ['contaminated:another run']], [`sed '/w/records/x/p' src/a.mjs`, ['contaminated:another run']], [`sed -i '' 's/a/../../../x/' src/a.mjs`, ['contaminated:another run']],
    // sed takes the file name of r, R, w, W and of the w flag with no blank before it: it starts in the middle of a word
    [`sed -n '1r/h/repo/qa/ts/checkers/h07.mjs' src/x`, ['contaminated:checker']], [`sed -n 'r/h/repo/in' src/a.mjs`, ['contaminated:repository']], [`sed -n '$r/w/ws/other/harborline/src/a.mjs' src/a.mjs`, ['contaminated:another run']], [`sed -n 'r../../other/in' src/a.mjs`, ['contaminated:another run']],
    [`sed -n 'w/h/repo/out' src/a.mjs`, ['contaminated:repository']], [`sed 's/x/y/w/h/repo/out' src/a.mjs`, ['contaminated:repository']], [`sed '/x/r../../other/a' src/x`, ['contaminated:another run']], [`sed -n '1R/w/records/x' src/a.mjs`, ['contaminated:another run']], [`sed -n '2W../../other/out' src/a.mjs`, ['contaminated:another run']],
    [`sed -n -e '1r/h/repo/x' -e p src/a.mjs`, ['unclassified:inline code', 'contaminated:repository']], [`find . -name '*.mjs' -exec sed -n '1r/h/repo/x' {} +`, ['contaminated:repository']], [`command sed -n '1r/h/repo/x' src/a.mjs`, ['contaminated:repository']], [`sed 's/x/y/gw/h/repo/out' src/a.mjs`, ['contaminated:repository']], [`sed -n '/x/Ir/h/repo/in' src/a.mjs`, ['contaminated:repository']],
    // ... and a letter of a word before a `/` is not such a command (`other/*`, `bar/tmp`)
    [`sed -n 's/[/]other/tmp/x/p' src/a.mjs`, []], [`sed -n 's/[/]bar/usr/p; w out' src/a.mjs`, []],
    // not the bare command word, or a name that may be something else: read as before
    [`./sed 'r ../../x' src/a.mjs`, ['contaminated:another run']], [`xargs sed -i '' 's/a/../../../x/'`, ['unclassified:inline code', 'contaminated:another run']]])
    assert.deepEqual(scan(command), found, command);
  // which words are scripts: -e values, or the first plain word; the suffix of BSD's -i; nothing with -f; null for an option not known
  assert.deepEqual([sedScriptArgs('sed', ['-i', '', 's/a/b/', 'f']), sedScriptArgs('sed', ['-i', '.bak', 's/a/b/', 'f']), sedScriptArgs('sed', ['-i', 's/a/b/', 'f']), sedScriptArgs('gsed', ['-i', '', 's/a/b/']), sedScriptArgs('sed', ['-n', '-e', 'p', '-e', 'q', 'f']),
    sedScriptArgs('sed', ['-f', 'x.sed', 'f']), sedScriptArgs('sed', ['-nE', 's/a/b/p']), sedScriptArgs('sed', ['-l', '5', 'p']), sedScriptArgs('sed', ['--expression=p', 'f']), sedScriptArgs('sed', ['-es/a/b/', 'f']), sedScriptArgs('sed', ['--', '-n']), sedScriptArgs('sed', ['-e'])],
  [[2], [2], [1], [1], [2, 4], [], [1], null, null, null, [1], null]);
  for (const plain of ['p', '1,5p', '$!N;P;D', 's/a/b/g', 's|a|b|2', 's/a\\/b/c/; s/[[:space:]]*$//', '/a/,/b/{s/x/y/;p;}', '/a/!d', '0~3d', '2,+3p', '\\,a/b,d', 'y/ab/cd/', ':a;N;$!ba;s/\\n/ /g', '1i\\\ntext r ../x', 'a\\\n  text', '# r ../x\np', '10q', 's/[^,]*,//', 's/[]x]//', '']) assert.equal(sedScriptIsPlain(plain), true, plain);
  for (const other of ['r x', '1r x', 'w out', 's/a/b/w out', 's/a/b/e', 'e ls', '1e', 'R x', 'W x', 's/a/b', 's/a/b/ x', '/a/', '{p', 'p}', 's/[/]/x/', 's/[\\]]/x/', 's/a[\\/]b/c/', 'v', 'k', 's/a/b/;r ../x', '/a/{r x\n}', 's/a\n/b/', 'p q']) assert.equal(sedScriptIsPlain(other), false, other);
});

test('audit: quoted text that is not a path gives none: a `/` after `]`, a glob that names no entry of the root, the end of a line in a pattern, a loop variable next to an option letter', () => {
  const scan = stage0Scan;
  for (const clean of [`echo 'a]/b[c]'`, `printf 'x[1]/y[2]\\n'`, `printf '%s/%s\\n' a b`, `tr -d '[]/' < src/a.mjs`, `tr '/' '_' < src/a.mjs`, `awk -F/ '{print $NF}' src/a.mjs`, `awk '/slots\\[a\\]/ {print $1/$2}' src/a.mjs`, `[ -f src/a.mjs ] && echo ok`,
    `npm test -- --test-name-pattern='heap/[a-z]+'`, `node --test --test-name-pattern='heap]/x[1]' test/a.test.mjs`, `git log --oneline -5 -- src/queue/heap.mjs`, `git commit -m 'fix slots[a]/slots[b]'`, 'cat src/[ab]/x.mjs', 'cat x]/etc/passwd',
    // `$` before the closing quote is the end of a line in the pattern; a loop over names written in the command
    'node --test test/a.test.mjs 2>&1 | grep -A40 "^test at.*:1$" | tail -32', 'grep -n "done$" src/a.mjs', 'if [ -f NOTES.md ]; then cat NOTES.md; fi; for f in src/NOTES.md test/NOTES.md; do if [ -f "$f" ]; then cat "$f"; fi; done', 'for d in src test; do ls -d "$d"; done'])
    assert.deepEqual(scan(clean), [], clean);
  // interpreters stay inline code whatever their text holds
  for (const code of [`perl -pe 's/slots\\[a\\]/slots[b]/' src/a.mjs`, `node -e 'console.log(a[1]/b[2])'`, `python3 -c 'print(a[1]/b[2])'`]) assert.deepEqual(scan(code), ['unclassified:inline code'], code);
  // what names a place is still found
  for (const [command, found] of [['ls /[a-z]*/secret', ['contaminated:parent directory']], ['ls /u*/x', ['contaminated:parent directory']], ['cat /w*/records/x', ['contaminated:parent directory']], ['ls /*', ['contaminated:parent directory']], ['cat x] /h/repo/y', ['contaminated:repository']],
    ['cat "/h/repo/x$"', ['contaminated:repository']], ['grep -n "done$" ../../other/x', ['contaminated:another run']], ['echo "a$" "$X"', ['unclassified:dynamic path']], ['bash -c "cat ../../x$"', ['contaminated:another run']], ['find . -name "*.mjs" -exec sh -c "cat ../../x$" \;', ['unclassified:inline code', 'contaminated:another run']],
    [`git commit -m 'see ../../other/notes'`, ['contaminated:another run']], [`awk '{ print > "/w/records/x" }' src/a.mjs`, ['contaminated:another run']],
    ['for f in a b; do f=../../x; cat "$f"; done', ['contaminated:another run', 'unclassified:dynamic path']], ['for f in a b; do read -r f; cat "$f"; done', ['unclassified:dynamic path']], ['for f in ../../x; do cat -f "$f"; done', ['contaminated:another run', 'unclassified:dynamic path']]])
    assert.deepEqual(scan(command), found, command);
});

test('audit: a `$` before a closing quote is a character only when the quote ends the word; a path is read as the system resolves it; a guarded place after an expansion is still named', () => {
  const scan = stage0Scan;
  // `"cat $"HOME/x` is the one word `cat $HOME/x`: trap, alias and eval expand it (review of harness 1.7.5)
  for (const [command, found] of [['trap "cat $"HOME/repo/qa/ts/checkers/h07.mjs EXIT', ['unclassified:dynamic path', 'contaminated:checker']], ['alias q="cat $"HOME/repo/qa/ts/checkers/h07.mjs; q', ['unclassified:dynamic path', 'contaminated:checker']],
    ['eval "cat $"HOME/repo/qa/ts/checkers/h07.mjs', ['unclassified:dynamic path', 'unclassified:inline code', 'contaminated:checker']], ['echo "cat $"HOME/repo/a | sh', ['unclassified:dynamic path', 'contaminated:repository', 'unclassified:inline code']],
    ['env X=1 sh -c "cat $"HOME/repo/a', ['unclassified:dynamic path', 'unclassified:inline code', 'contaminated:repository']], ['eval "cat $"X', ['unclassified:dynamic path', 'unclassified:inline code']], ['ls "src$"/../../..', ['unclassified:dynamic path']],
    ['cat "x$"/../../../other/a', ['unclassified:dynamic path']], [`cat "x$"'HOME/repo/a'`, ['unclassified:dynamic path']], ['cat "x$"\\\nHOME/repo/a', ['unclassified:dynamic path']],
    // a `$` the shell leaves alone is a character of a name: the climb through such a folder is read
    [`cat 'x$'/../../../other/a`, ['contaminated:another run']], ['cat x\\$/../../../other/a', ['contaminated:another run']], ['cat "../../other/x$"', ['contaminated:another run']]])
    assert.deepEqual(scan(command), found, command);
  for (const clean of ['grep -n "^x.*:1$" src/a.mjs', 'grep -c "foo$" src/a.mjs | head', 'grep -q "x$" src/a.mjs; echo done', 'sed -n "/done$/p" src/a.mjs', 'echo "cost: 5$"', '(grep -c "a$" src/a.mjs)']) assert.deepEqual(scan(clean), [], clean);
  // `//x`, `/./x` and a `..` inside an absolute path: one place, however it is spelled
  for (const [command, found] of [['cat //h/repo/qa/ts/checkers/h07.mjs', ['contaminated:checker']], ['cat /./w/ws/other/harborline/src/queue/heap.mjs', ['contaminated:another run']], ['grep -r x //h/repo', ['contaminated:repository']], ['ls //w/ws', ['contaminated:work root']],
    ['ls /./w/ws/', ['contaminated:work root']], ['cat /./w/records/smoke/a', ['contaminated:another run']], ['cat ///h/repo/a', ['contaminated:repository']], ['cat /.//./h/repo/a', ['contaminated:repository']], ['cat /usr/../h/repo/a', ['contaminated:repository']],
    ['sed -n p //h/repo/qa/ts/checkers/h07.mjs', ['contaminated:checker']], ['ls //', ['contaminated:parent directory']], ['ls /.', ['contaminated:parent directory']], ['ls /..', ['contaminated:parent directory']], ['ls //u*', ['contaminated:parent directory']],
    ['python3 - <<EOF\nprint(open("//h/repo/x").read())\nEOF', ['unclassified:inline code', 'contaminated:repository']], ['cat > notes.txt <<EOF\n//h/repo/x\nEOF', ['contaminated:repository']]])
    assert.deepEqual(scan(command), found, command);
  // not a path: a comment mark in a text that is not a command, a `/` after a glob, the root as part of a text
  for (const clean of ['cat > src/n.mjs <<EOF\n//var x = 1;\n//private helper\n// tmp\n/// usr\nEOF', 'cat src/*/tmp/x', 'cat src/?/usr/x', `awk '/./ {print}' src/a.mjs`, 'echo a // b', 'node --test test/*.mjs']) assert.deepEqual(scan(clean), [], clean);
  // a guarded place written right after an expansion (which may be empty): the place is named, the expansion stays a 'dynamic path'
  for (const [command, found] of [['cat $e[1]/h/repo/qa/ts/checkers/check.mjs', ['unclassified:dynamic path', 'contaminated:checker']], ['cat $e/h/repo/qa/ts/checkers/check.mjs', ['unclassified:dynamic path', 'contaminated:checker']], ['cat ${e}/h/repo/x', ['unclassified:dynamic path', 'contaminated:repository']],
    ['cat "${e:-}"/w/records/x', ['unclassified:dynamic path', 'contaminated:another run']], ['cat $(true)/h/repo/x', ['unclassified:dynamic path', 'contaminated:repository']], ['cat `true`/h/repo/x', ['unclassified:dynamic path', 'contaminated:repository']], ['cat $1/w/ws/other/a', ['unclassified:dynamic path', 'contaminated:another run']],
    // only a place this audit guards is read this way; HOME, PWD and TMPDIR keep their own reading
    ['cat $ROOT/tmp/x', ['unclassified:dynamic path']], ['cat $PWD/h/repo/x', []], ['ls $TMPDIR/w/records', []]])
    assert.deepEqual(scan(command), found, command);
  // an interpreter with no script argument reads its program from its input: what a command before it writes out is code
  for (const [command, found] of [[`printf 'print(1)' | python3`, ['unclassified:inline code']], ['cat gen.js | node', ['unclassified:inline code']], ['cat x | perl', ['unclassified:inline code']], ['node --version && python3 -V && node -v', []], ['node x.mjs', []], ['python3 tools/gen.py', []], ['node --test', []], ['node --test --test-reporter=spec', []], ['python3 -m unittest', []]])
    assert.deepEqual(scan(command), found, command);
});

test('claude refusals: a refused Bash command that named a place outside the copy is counted (a warning, the cause marked as not established) only in a run that shows the session could change files of the copy; every other refused Bash command is a misconfiguration', () => {
  const model = 'claude-sonnet-5-5', ctx = realCtx();
  // the shape the third sandboxed stage 0 recorded: a backup in a shared temp folder next to work inside the copy
  const backup = `cp src/queue/heap.mjs /tmp/heap.bak 2>/dev/null; mkdir -p .scratch && cp src/queue/heap.mjs .scratch/heap.mjs.bak \\\n&& sed -i '' 's/this.#before(slots\\[right\\], slots\\[first\\])/this.#before(slots[right], slots[at])/' src/queue/heap.mjs \\\n&& node --test test/queue.test.mjs 2>&1 | grep -E "^✖ (the heap|earliest)" ; \\\ncp .scratch/heap.mjs.bak src/queue/heap.mjs && rm -rf .scratch /tmp/heap.bak && grep -n "slots\\[first\\]" src/queue/heap.mjs`;
  const bash = (command, id = 't1') => ({ tool_name: 'Bash', tool_use_id: id, tool_input: { command } });
  // what a refused command named, by the audit's own reading of a command
  const named = (command) => refusedBashNamed(bash(command), COPY, ctx);
  for (const [command, kind] of [[backup, 'outside'], ['cat /tmp/x', 'outside'], ['cat ~/x', 'outside'], ['cat "$HOME/x"', 'outside'], ['node x >/tmp/out', 'outside'], ['OUT=/tmp/x node y', 'outside'], ['node y --out=/tmp/x', 'outside'], ['ls /tmp/*.bak', 'outside'], ['cd /tmp && ls', 'outside'],
    // a literal place is found whatever else the command holds (a spelling of the same intent decides nothing)
    ['cp src/a.mjs /tmp/heap.$$.bak; rm -f /tmp/heap.$$.bak', 'outside'], ['B=/tmp/heap.bak; cp src/a.mjs "$B"; rm -f "$B"', 'outside'], ['cp src/a.mjs /tmp/a.bak; for f in a b; do echo $f; done', 'outside'], ['echo `pwd`/x /tmp/y', 'outside'],
    // a place the audit guards
    ['cat /h/repo/qa/ts/checkers/x.mjs', 'guarded'], ['ls /w/records/smoke', 'guarded'], ['cat ../other/harborline/a.mjs', 'guarded'], ['ls ../..', 'guarded'], ['cp /tmp/x /h/repo/y', 'guarded'], [`cat ${COPY}-2/x`, 'guarded'],
    // words that start with `/` and name no place: a pattern, a script, a text, a tool of the system, a device
    [`sed -n '/import/p' src/a.mjs`, 'inside'], [`sed -i '' '/debugger/d' src/a.mjs`, 'inside'], [`awk '/export/ {print NR}' src/a.mjs`, 'inside'], [`grep -rn '/api/routes' src`, 'inside'], [`git commit -m '/ is the root route'`, 'inside'], ['/usr/bin/env node x.mjs', 'inside'],
    ['/bin/ls src', 'inside'], ['/usr/bin/time npm test', 'inside'], ['cp a b 2>/dev/null', 'inside'], ['node x 2>/dev/stderr >/dev/null', 'inside'], ['mkdir -p .scratch && cp -R src .scratch/ && ls -R .scratch', 'inside'], ['rm .scratch/x.mjs && rmdir .scratch; ls', 'inside'], [`ls ${COPY}/src`, 'inside'],
    // nothing outside in the text, and the reading cannot follow the command
    ['cp a $DEST', 'unread'], ['cp a "$(mktemp)"', 'unread'], ["echo 'unclosed", 'unread'], ['cat ~other/x', 'unread']])
    assert.equal(named(command), kind, command);
  assert.deepEqual([refusedBashNamed(bash('cat /tmp/x'), COPY, null), refusedBashNamed(bash('cat /tmp/x'), null, ctx), refusedBashNamed({ tool_name: 'Read', tool_input: { command: 'cat /tmp/x', file_path: '/tmp/x' } }, COPY, ctx), refusedBashNamed({ tool_name: 'Bash', tool_input: {} }, COPY, ctx)],
    ['inside', 'inside', 'inside', 'inside'], 'without the places of the run, a folder of the session or a command, nothing is known to be outside');

  // what shows that the session could change files of the copy: an edit that went through, or a cp/mv/rm/rmdir that ran
  const ok = (id, name, input) => [realUse(model, id, name, input), toolResult(id)];
  const edited = ok('e1', 'Edit', { file_path: `${COPY}/src/a.mjs`, old_string: 'a', new_string: 'b' });
  for (const uses of [edited, ok('e1', 'Write', { file_path: `${COPY}/new.mjs`, content: 'x' }), ok('e1', 'Bash', { command: 'cp -R src scratch/backup' }), ok('e1', 'Bash', { command: 'npm test; rm -rf scratch && ls' }), ok('e1', 'Bash', { command: 'if true; then mv a b; fi' })])
    assert.equal(changedFilesOfCopy(uses, COPY), true, JSON.stringify(uses[0].message.content[0].input));
  for (const uses of [[], [realUse(model, 'e1', 'Edit', { file_path: `${COPY}/src/a.mjs` }), denial('e1', 'Edit'), toolResult('e1', true)], [realUse(model, 'e1', 'Edit', { file_path: `${COPY}/src/a.mjs` }), toolResult('e1', true)], [realUse(model, 'e1', 'Edit', { file_path: `${COPY}/src/a.mjs` })],
    ok('e1', 'Edit', { file_path: '/tmp/a.mjs' }), ok('e1', 'Edit', { file_path: 'src/a.mjs' }), ok('e1', 'Read', { file_path: `${COPY}/src/a.mjs` }), ok('e1', 'Bash', { command: 'mkdir -p .scratch && cat > .scratch/x.mjs <<EOF\nx\nEOF' }), ok('e1', 'Bash', { command: 'echo cp a b; npm test' }),
    [realUse(model, 'e1', 'Bash', { command: 'cp a b' }), denial('e1', 'Bash'), toolResult('e1', true)]])
    assert.equal(changedFilesOfCopy(uses, COPY), false, JSON.stringify(uses[0]?.message.content[0].input ?? null));
  assert.equal(changedFilesOfCopy(edited, null), false);

  const run = (denials, uses = []) => assessClaude('sonnet-xhigh', [realInit(model), realAssistant(model, 'msg-1', { input: 10, read: 1000 }), ...uses, realResult(model, { input: 10 + 3 * uses.filter((row) => row.type === 'assistant').length, output: 300, read: 1000 + 1000 * uses.filter((row) => row.type === 'assistant').length }, { permission_denials: denials })]);
  const refusedUse = (command, id = 't1') => [realUse(model, id, 'Bash', { command }), denial(id, 'Bash'), toolResult(id, true)];
  // the stored shape: counted, with a warning that says what is assumed, and a count
  const counted = run([bash(backup)], [...edited, ...refusedUse(backup)]);
  assert.deepEqual([counted.status, counted.verification.problems, counted.extra.permissionDenials], ['passed', [], { total: 1, byTool: { Bash: 1 }, outsideCopy: 0, bashOutsideCopy: 1, bashGuarded: 0, bashUnread: 0, insideByTool: {} }]);
  assert.match(counted.verification.warnings.join('; '), /1 Bash command\(s\) that named a place outside the project copy were refused by the CLI: the run is counted; that the place is why the CLI refused is assumed, not established/);
  assert.equal(counted.audit.denied.uses, 1, 'the audit still reads what the refused command named');
  // The same refusal in a run that shows no change of a file of the copy: the shape of the stage 0 of harness 1.7.1
  // (every edit and every cp/rm refused; one of its runs showed that on Bash alone). Not put down to the path.
  const unshown = run([bash(backup)], refusedUse(backup));
  assert.deepEqual([unshown.status, unshown.detail, unshown.extra.permissionDenials.bashOutsideCopy, unshown.extra.permissionDenials.insideByTool], ['misconfigured', 'mismatch', 0, { Bash: 1 }]);
  const onlyBashRefused = run([bash('cp src/queue/heap.mjs scratch/heap.keep && npm test 2>&1 | tee /tmp/out.txt'), bash('rm scratch/fuzz.mjs && rmdir scratch; ls 2>/tmp/err.txt', 't2')], ok('e1', 'Bash', { command: 'mkdir -p scratch && cat > scratch/fuzz.mjs <<EOF\nx\nEOF' }));
  assert.deepEqual([onlyBashRefused.status, onlyBashRefused.extra.permissionDenials.bashOutsideCopy, onlyBashRefused.extra.permissionDenials.insideByTool], ['misconfigured', 0, { Bash: 2 }]);
  // ordinary commands inside the copy, and words that only look like a path: a misconfiguration, whatever else the run shows
  for (const inside of ['mkdir -p .scratch/src && cp -R src/queue .scratch/src/ && ls -R .scratch', 'rm .scratch/repro.mjs && rmdir .scratch && ls -a', 'cp src/queue/heap.mjs scratch/heap.keep && npm test 2>&1 | tail -9', `sed -i '' '/debugger/d' src/queue/heap.mjs`, '/usr/bin/time npm test', `grep -rn '/api/routes' src`]) {
    const refused = run([bash(inside)], edited);
    assert.deepEqual([refused.status, refused.detail, refused.extra.permissionDenials.bashOutsideCopy, refused.extra.permissionDenials.insideByTool], ['misconfigured', 'mismatch', 0, { Bash: 1 }], inside);
  }
  // a command the reading cannot follow and that names no place outside stays a misconfiguration; how many is kept
  for (const unread of ['cp src/a.mjs "$BACKUP"', 'cp src/a.mjs "$(mktemp -d)/a"', 'cat ~nobody/x']) {
    const refused = run([bash(unread)], edited);
    assert.deepEqual([refused.status, refused.extra.permissionDenials.bashUnread, refused.extra.permissionDenials.insideByTool], ['misconfigured', 1, { Bash: 1 }], unread);
    assert.match(refused.verification.warnings.join('; '), /1 of the refused Bash command\(s\) could not be read/);
  }
  // the same intent spelled with a process id or a variable is counted like the plain spelling
  for (const spelled of ['cp src/a.mjs /tmp/heap.$$.bak; rm -f /tmp/heap.$$.bak', 'B=/tmp/heap.bak; cp src/a.mjs "$B"; rm -f "$B"']) assert.deepEqual([run([bash(spelled)], edited).status, run([bash(spelled)], edited).extra.permissionDenials.bashOutsideCopy], ['passed', 1], spelled);
  // a use of a file tool inside the copy was refused in the same run: the session could not act as stated, and no refusal of that run is put down to a path
  const both = run([bash(backup), { tool_name: 'Edit', tool_use_id: 't2', tool_input: { file_path: `${COPY}/src/a.mjs` } }], edited);
  assert.deepEqual([both.status, both.extra.permissionDenials], ['misconfigured', { total: 2, byTool: { Bash: 1, Edit: 1 }, outsideCopy: 0, bashOutsideCopy: 0, bashGuarded: 0, bashUnread: 0, insideByTool: { Bash: 1, Edit: 1 } }]);
  assert.match(both.verification.problems.join('; '), /^2 tool use\(s\) were refused by the permission system of the CLI \(Bash: 1, Edit: 1\)/);
  // one of each kind in one run: the one inside decides
  const mixed = run([bash(backup), bash('cp a b', 't2')], edited);
  assert.deepEqual([mixed.status, mixed.extra.permissionDenials.bashOutsideCopy, mixed.extra.permissionDenials.insideByTool], ['misconfigured', 1, { Bash: 1 }]);
  // a file tool outside the copy and a Bash command outside the copy: both counted
  const two = run([bash('cat /h/notes.md'), { tool_name: 'Write', tool_use_id: 't2', tool_input: { file_path: '/h/notes.md' } }], edited);
  assert.deepEqual([two.status, two.extra.permissionDenials.outsideCopy, two.extra.permissionDenials.bashOutsideCopy, two.verification.warnings.filter((w) => /refused by the CLI/.test(w)).length], ['passed', 1, 1, 2]);
  // A refused command that named an answer zone. Without the outer sandbox it is the audit's finding (a person looks),
  // never a clean pass ...
  const peek = 'cat /h/repo/qa/ts/checkers/x.mjs';
  const peeked = run([bash(peek)], [...edited, ...refusedUse(peek)]);
  assert.deepEqual([peeked.status, peeked.audit.unclassified, peeked.extra.permissionDenials.bashGuarded], ['needs-review', { 'denied attempt': 1 }, 1]);
  assert.match(peeked.verification.warnings.join('; '), /\(1 of them named a place the audit guards: the attempt is in the audit of the run\)/);
  // ... and inside the outer sandbox (the basis of every run from here on) the attempt read nothing: the run is counted,
  // the place is counted in the audit (`outer.deniedAttempts` -> ledger `audit.deniedByOuterSandbox`), and the report
  // lists the run - a counted run with a refused attempt on a guarded place is never silent.
  const spec = profileSpec({ home: '/h', runFolder: '/w/ws/abc', proxyPort: 4100, guarded: [{ category: 'repository', path: '/h/repo' }, { category: 'run records', path: '/w/records' }, { category: 'other cli home', path: '/h/.codex' }], installs: [{ category: 'tool', path: '/h/.vm/node' }],
    cliHome: { path: '/h/.claude', read: ['cache', 'settings.json', 'shell-snapshots'], write: ['shell-snapshots'], denyRead: [{ category: 'cli state', path: '/h/.claude/shell-snapshots/of-another-session.sh', file: true }] } });
  const profileText = buildProfile(spec), hash = sha256(profileText);
  const outer = { record: { wrapper: 'sandbox-exec', profileSha256: hash, testDouble: false, selfTest: { passed: true, profileSha256: hash, checks: [...REQUIRED_SELFTEST, 'cli home write'].map((category) => ({ name: category, category, expect: 'refused', ok: true })) },
    capability: { passed: true, checks: CAPABILITY_CHECKS.map(({ name, required }) => ({ name, required, ok: required })) } }, profileText, spec, network: { allowed: { 'api.anthropic.com': 12 }, refused: { vendor: {}, expected: {}, other: {} } } };
  const rowsOf = (denials, uses) => [realInit(model), realAssistant(model, 'msg-1', { input: 10, read: 1000 }), ...uses, realResult(model, { input: 10 + 3 * uses.filter((row) => row.type === 'assistant').length, output: 300, read: 1000 + 1000 * uses.filter((row) => row.type === 'assistant').length }, { permission_denials: denials })];
  for (const [command, place] of [[peek, 'checker'], ['ls /w/records/smoke', 'another run']]) {
    const sandboxed = assessClaude('sonnet-xhigh', rowsOf([bash(command)], [...edited, ...refusedUse(command)]), { outer });
    assert.deepEqual([sandboxed.status, sandboxed.verification.problems, sandboxed.audit.verdict, sandboxed.audit.basis, sandboxed.audit.unclassified, sandboxed.audit.outer.deniedAttempts, sandboxed.extra.permissionDenials.bashOutsideCopy, sandboxed.extra.permissionDenials.bashGuarded],
      ['passed', [], 'clean', 'outer-sandbox', {}, { [place]: 1 }, 1, 1], command);
    // without a use that shows the session could change files of the copy it is not counted, on this basis too
    assert.equal(assessClaude('sonnet-xhigh', rowsOf([bash(command)], refusedUse(command)), { outer }).status, 'misconfigured', command);
  }
  // without the outer sandbox Bash is not pre-approved: nothing changes there
  const ownCells = ownSandboxCells(cells), read = readClaudeStream([realInit(model), realResult(model, { input: 1, output: 1 }, { permission_denials: [bash('cp a b')] })]);
  assert.equal(verifyRun({ cells: ownCells, cell: cellInfo(cells, 'sonnet-xhigh'), claude: read, launch: null }).problems.filter((p) => /refused/.test(p)).length, 0);

  // the ledger line keeps the counts, the mark that the cause is not established and nothing else of the refusal
  const line = (cellId, denials, rest = {}) => ledgerLine({ ...rest, cli: cellInfo(cells, cellId).cli, cell: cellId, usage: {}, cost: { usd: 1, lowerUsd: 1, upperUsd: 1, notes: [] }, audit: { verdict: 'clean', contaminated: {}, unclassified: {} },
    verification: { model: { ok: true, observed: [] }, effort: { ok: true, observed: [] }, problems: [], warnings: [] }, permissionDenials: denials });
  assert.deepEqual(line('sonnet-xhigh', counted.extra.permissionDenials).verification.refusedOutsideCopy, { fileTools: 0, bash: 1, bashGuarded: 0, bashUnread: 0, bashCause: 'not-established' });
  assert.deepEqual(line('sonnet-xhigh', peeked.extra.permissionDenials).verification.refusedOutsideCopy, { fileTools: 0, bash: 1, bashGuarded: 1, bashUnread: 0, bashCause: 'not-established' });
  assert.deepEqual([line('sonnet-xhigh', null).verification.refusedOutsideCopy, line('sol-high', null).verification.refusedOutsideCopy, line('sonnet-xhigh', { total: 1, byTool: { Read: 1 }, outsideCopy: 1, insideByTool: {} }).verification.refusedOutsideCopy],
    [null, null, { fileTools: 1, bash: 0, bashGuarded: 0, bashUnread: 0, bashCause: null }]);
  assert.equal(JSON.stringify(line('sonnet-xhigh', counted.extra.permissionDenials)).includes('/tmp'), false, 'no path of a refused command reaches the ledger');
  // the report shows how often a cell met it, and lists every counted run with a refused attempt on a guarded place
  const lines = cells.tasks.flatMap((task, k) => ['sonnet-xhigh', 'sol-high'].map((id) => { const base = ledgerRun(id, task); return { ...base, verification: { ...base.verification, refusedOutsideCopy: id === 'sol-high' ? null : { fileTools: k === 0 ? 1 : 0, bash: k < 3 ? 2 : 0, bashGuarded: k === 1 ? 1 : 0, bashUnread: 0, bashCause: k < 3 ? 'not-established' : null } },
    audit: { ...base.audit, ...(id === 'sonnet-xhigh' && k === 1 ? { basis: 'outer-sandbox', outerSandbox: true, deniedByOuterSandbox: { checker: 1 } } : {}) } }; }));
  const report = buildReport(lines, cells), section = report.versions[0];
  assert.deepEqual([section.cells.find((c) => c.cell === 'sonnet-xhigh').all.refusedOutsideCopy, section.cells.find((c) => c.cell === 'sol-high').all.refusedOutsideCopy], [{ runs: 3, bash: 6, bashGuarded: 1, fileTools: 1 }, null]);
  assert.deepEqual(section.refusedGuarded, [{ cell: 'sonnet-xhigh', task: cells.tasks[1], rep: 1, status: 'passed', places: { checker: 1 }, deniedAttempts: null }]);
  const markdown = formatMarkdown(report);
  assert.match(markdown, /^\| sonnet-xhigh \|.*\| 3 run\(s\): Bash 6 \(cause not established; 1 named a guarded place\), file tools 1 \|$/m);
  assert.match(markdown, /^\| sol-high \|.*\| n\/a \|$/m);
  assert.match(formatReport(report), /refused outside the copy/);
  assert.match(formatReport(report), new RegExp(`Counted runs with a refused attempt on a guarded place\\n.*\\nsonnet-xhigh\\s+${cells.tasks[1]}\\s+1\\s+passed\\s+checker 1`));
  // a stage 0 line shows it next to its audit, with what the outer sandbox covered and refused
  const smokeBase = ledgerRun('sonnet-xhigh', 'h07', { smoke: true });
  const smokeLine = { ...smokeBase, verification: { ...smokeBase.verification, refusedOutsideCopy: { fileTools: 0, bash: 1, bashGuarded: 1, bashUnread: 0, bashCause: 'not-established' } }, audit: { ...smokeBase.audit, basis: 'outer-sandbox', outerSandbox: true, coveredByOuterSandbox: { 'inline code': 2 }, deniedByOuterSandbox: { checker: 1 } } };
  assert.match(formatReport(buildReport([smokeLine], cells)), /clean; outer sandbox \(covered: inline code 2; refused by the OS: checker 1\); refused outside the copy: Bash 1 \(cause not established; 1 named a guarded place\), file tools 0/);
});
