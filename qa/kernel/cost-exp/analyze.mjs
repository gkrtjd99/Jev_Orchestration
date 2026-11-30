#!/usr/bin/env node
// Offline analysis of ONE arm of the cost experiment (PROTOCOL.md). Reads only; no network, no session is started.
//   node analyze.mjs --arm N|R|L --project <dir> --transcripts <dir> [--state-dir <hook state dir>] [--registry <file>] --out <file>
//     --project      the arm's project copy (a copy of ../taskset-2/template the session worked in). A folder that
//                    does not exist or holds none of the template's files is refused (exit 1, nothing written): a
//                    mistyped path must not read as an arm that failed every task
//     --transcripts  folder with the session's Main transcript (*.jsonl directly inside) and subagents/
//                    (agent-<id>.jsonl, agent-<id>.meta.json, agent-<id>.prefix.json: three files per subagent)
//     --state-dir    the arm's hook state (sessions/<scope>/events/*.json, decisions-log/*.jsonl); arms R and L only
//     --registry     the arm's registry.json (<work>/cost-exp-arm-<R|L>/registry.json): the model ids declared for
//                    each backend (resolvesTo). Without it the pre-registered declarations of
//                    ../routing-exp/make-arm-config.mjs are used. They say which recorded model a route's backend is
// The output names no path, no session / agent / tool-use id and no prompt text.
// Anything that is not in the expected shape becomes null plus a warning. Nothing is guessed.
//
// Adapted from ../routing-exp/analyze.mjs (same file shapes, same rules: a task Main did not delegate is not
// passed, only the first subagent run of a task is analysed, the others go to unlinkedSubagents, arm N is checked
// for hook traces). What is different here:
//  - the tasks are the 10 dev tasks of ../taskset-2/tasks-dev.json, checked by ../taskset-2/checkers/check.mjs;
//    there are no difficulty tiers;
//  - tokens are split into input / output / cacheRead / cacheWrite5m / cacheWrite1h / cacheWriteUnsplit and turned
//    into list-price USD with ./usage.mjs and ./prices.json. Cache writes whose lifetime the transcript does not
//    state are priced as 5-minute writes and their token count is reported (PROTOCOL.md section 5). A model
//    without a price gets USD null, and so does every sum that contains it;
//  - a delegation is linked to a task by its text: exactly, else after collapsing whitespace, else after Unicode
//    NFKC (full-width / ASCII variants) plus whitespace. Every task that needed a normalisation gets a warning;
//  - arm L records per task whether the delegation really ran as a light-slot profile (rule 15): the route names
//    a light profile, the subagent ran as that agent type AND its rows record the model of the route's backend;
//  - a cost is a number only when every API turn behind it carries usage. A subagent or a Main session with turns
//    without usage has cost null (the measured part is kept as usdLowerBound), and so has every sum it is part of;
//  - one subagent is counted once. When one Agent call carries the text of several tasks, its subagent is in the
//    arm sums once and its cost is attributed to no single task (per-task cost null);
//  - arm N is checked on every Agent call and every subagent transcript, not only on each task's first launch.
//
// USD rounding: ./usage.mjs rounds every cost it returns to 4 decimals. A per-task cost is the rounded cost of
// that task; an arm sum is the rounded cost of the summed tokens, so it can differ from the sum of the per-task
// numbers in the last digit.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkProject } from '../taskset-2/checkers/check.mjs';
import { parseJsonl, parseMain, parseSubagent } from '../../../orchestration/src/collector.mjs';
import { usageOfRows, costOf } from './usage.mjs';
import { DECLARED_IDS } from '../routing-exp/make-arm-config.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const TASKSET = join(here, '..', 'taskset-2');
export const ARMS = { N: 'no routing', R: 'product as is', L: 'light forced (patched install)' };
export const TOKEN_KEYS = ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h', 'cacheWriteUnsplit'];
const USAGE_NUMBERS = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'];
const SPLIT_NUMBERS = ['ephemeral_5m_input_tokens', 'ephemeral_1h_input_tokens'];
const SYNTHETIC = '<synthetic>';
const EXPECTED_TYPE = 'general-purpose';
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value) => (typeof value === 'string' && value !== '' ? value : null);
const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : undefined);
const sha = (data) => createHash('sha256').update(data).digest('hex');
const round4 = (usd) => Math.round(usd * 10000) / 10000;
const listDir = (dir) => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return null; } };
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } };
const readText = (file) => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
const stampOf = (row) => { const ms = Date.parse(str(row?.timestamp) ?? ''); return Number.isFinite(ms) ? ms : null; };
const roleOf = (row) => {
  if (row?.type === 'user' || row?.type === 'assistant') return row.type;
  if (row?.type === undefined && (row?.message?.role === 'user' || row?.message?.role === 'assistant')) return row.message.role;
  return null;
};

export const loadDevTasks = () => JSON.parse(readFileSync(join(TASKSET, 'tasks-dev.json'), 'utf8')).tasks;
export const loadPrices = () => JSON.parse(readFileSync(join(here, 'prices.json'), 'utf8'));
/** backend -> model ids declared for it: the pre-registered declarations, or the resolvesTo lists of a registry. */
export function declaredModelIds(registry = null) {
  if (registry === null) return { source: 'pre-registered declarations (../routing-exp/make-arm-config.mjs)', byBackend: Object.fromEntries(Object.entries(DECLARED_IDS).sort().map(([backend, id]) => [backend, [id]])) };
  if (!isObject(registry) || !Array.isArray(registry.models)) throw new Error('--registry is not a registry file (no models list)');
  const byBackend = {};
  for (const entry of registry.models) {
    if (!isObject(entry) || entry.runtime !== 'claude' || !str(entry.backend)) continue;
    const ids = (byBackend[entry.backend] ??= []);
    for (const id of Array.isArray(entry.resolvesTo) ? entry.resolvesTo : []) if (str(id) && !ids.includes(id)) ids.push(id);
  }
  return { source: 'registry file (--registry)', byBackend: Object.fromEntries(Object.entries(byBackend).sort()) };
}
/** Why `project` cannot be an arm's project copy, or null. Names no path. */
export function projectProblem(project) {
  let stat = null;
  try { stat = statSync(project); } catch { return 'the project folder does not exist'; }
  if (!stat.isDirectory()) return 'the project path is not a folder';
  const walk = (dir, prefix = '') => (listDir(join(dir, prefix)) ?? []).flatMap((entry) => (entry.isDirectory() ? walk(dir, join(prefix, entry.name)) : [join(prefix, entry.name)]));
  const files = walk(join(TASKSET, 'template'));
  if (!files.some((file) => existsSync(join(project, file)))) return `the project folder holds none of the ${files.length} files of ../taskset-2/template: it is not the project copy an arm worked in`;
  return null;
}

// ---------------------------------------------------------------- text comparison
/** Whitespace runs become one space. */
export const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
/** NFKC (full-width and other compatibility variants become their plain form), then whitespace. */
export const fold = (text) => squash(String(text ?? '').normalize('NFKC'));
/** How `text` is contained in `whole`: 'exact', 'whitespace', 'nfkc' or null. */
export function containment(whole, text) {
  if (typeof whole !== 'string' || typeof text !== 'string' || text === '') return null;
  if (whole.includes(text)) return 'exact';
  if (squash(whole).includes(squash(text))) return 'whitespace';
  if (fold(whole).includes(fold(text))) return 'nfkc';
  return null;
}

// ---------------------------------------------------------------- tokens and cost
const emptyBucket = () => ({ turns: 0, ...Object.fromEntries(TOKEN_KEYS.map((key) => [key, 0])) });
const nullTokens = () => Object.fromEntries(TOKEN_KEYS.map((key) => [key, null]));
const tokensOf = (bucket) => Object.fromEntries(TOKEN_KEYS.map((key) => [key, bucket[key]]));
/** Adds the per-model buckets of `models` to `into` (model by model: tokens of different models never mix). */
export function mergeModels(into, models) {
  for (const [model, bucket] of Object.entries(models ?? {})) {
    const sum = (into[model] ??= emptyBucket());
    sum.turns += bucket.turns;
    for (const key of TOKEN_KEYS) sum[key] += bucket[key];
  }
  return into;
}
const sortModels = (models) => Object.fromEntries(Object.entries(models).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** List-price cost of per-model buckets. USD is null when there is nothing to price or a model has no price. */
export function priced(models, prices) {
  const names = Object.keys(models ?? {});
  const unsplit = names.reduce((n, model) => n + models[model].cacheWriteUnsplit, 0);
  if (names.length === 0) return { usd: null, missingPrices: [], unsplitCacheWriteTokens: null };
  const missing = names.filter((model) => !isObject(prices.models?.[model])).sort();
  return { usd: missing.length ? null : costOf(models, prices).usd, missingPrices: missing, unsplitCacheWriteTokens: unsplit };
}
const withUsd = (models, prices) => Object.fromEntries(Object.entries(sortModels(models)).map(([model, bucket]) => [model, { ...bucket, usd: priced({ [model]: bucket }, prices).usd }]));

// Only non-negative integers are counted; a field in another shape is dropped (and then simply not counted).
function cleanUsage(usage) {
  const out = {};
  for (const field of USAGE_NUMBERS) if (count(usage[field]) !== undefined) out[field] = usage[field];
  if (isObject(usage.cache_creation)) {
    const split = {};
    for (const field of SPLIT_NUMBERS) if (count(usage.cache_creation[field]) !== undefined) split[field] = usage.cache_creation[field];
    if (Object.keys(split).length) out.cache_creation = split;
  }
  return out;
}

/**
 * Usage of the conversation rows of one transcript: per-model token buckets (./usage.mjs, once per message id),
 * API turns (message ids, with or without usage) and how many of them carry no usage.
 * Request-log rows ("api-request", ...) repeat the conversation under the same ids and are not read.
 */
export function conversationUsage(rows) {
  const conversation = [];
  const turns = new Map();
  let anonymous = 0;
  for (const row of rows) {
    const role = roleOf(row);
    if (role === null) continue;
    if (role !== 'assistant' || !isObject(row.message)) { conversation.push({ type: role, timestamp: row.timestamp }); continue; }
    if (row.message.model === SYNTHETIC) continue;
    const id = str(row.message.id) ?? `anonymous-${anonymous += 1}`;
    const usage = isObject(row.message.usage) ? cleanUsage(row.message.usage) : null;
    turns.set(id, (turns.get(id) ?? false) || usage !== null);
    conversation.push({ type: 'assistant', timestamp: row.timestamp, message: { id, model: str(row.message.model) ?? undefined, content: row.message.content, ...(usage ? { usage } : {}) } });
  }
  const { models } = usageOfRows(conversation);
  return { models: sortModels(models), apiTurns: turns.size, turnsWithoutUsage: [...turns.values()].filter((has) => !has).length, anonymous };
}

// ---------------------------------------------------------------- Main transcript
/** Main-session usage: tokens per model, API turns, efforts, wall time, tools other than Agent. */
export function mainUsage(rows, warnings) {
  const efforts = new Set();
  const stamps = [];
  const toolIds = new Set();
  const otherTools = {};
  const own = [];
  let sidechain = 0;
  for (const row of rows) {
    const role = roleOf(row);
    if (role === null) continue;
    if (row.isSidechain === true) { sidechain += 1; continue; }
    own.push(row);
    const stamp = stampOf(row);
    if (stamp !== null) stamps.push(stamp);
    if (role !== 'assistant' || !isObject(row.message)) continue;
    if (str(row.effort)) efforts.add(row.effort);
    // What Main did besides delegating: it is told to do nothing itself, so anything here is a protocol deviation.
    for (const item of Array.isArray(row.message.content) ? row.message.content : []) {
      if (!isObject(item) || item.type !== 'tool_use' || typeof item.name !== 'string' || item.name === 'Agent' || item.name === 'Task') continue;
      const key = typeof item.id === 'string' ? item.id : `anonymous-${toolIds.size}`;
      if (toolIds.has(key)) continue;
      toolIds.add(key);
      otherTools[item.name] = (otherTools[item.name] ?? 0) + 1;
    }
  }
  const usage = conversationUsage(own);
  if (usage.anonymous) warnings.push(`${usage.anonymous} Main assistant row(s) without a message id: each was counted as its own API turn`);
  if (sidechain) warnings.push(`${sidechain} sidechain row(s) in the Main transcript were ignored`);
  if (Object.hasOwn(usage.models, 'unknown')) warnings.push('Main API turn(s) carry no model id: their tokens are listed under "unknown" and are not priced');
  if (usage.turnsWithoutUsage) warnings.push(`${usage.turnsWithoutUsage} Main API turn(s) carry no usage: the Main tokens are a lower bound, so the Main cost and the arm total are null, not a number`);
  if (usage.apiTurns === 0) warnings.push('no assistant rows in the Main transcript: Main tokens are unmeasured');
  return {
    models: Object.keys(usage.models).filter((model) => model !== 'unknown'), efforts: [...efforts].sort(), apiTurns: usage.apiTurns || null,
    turnsWithoutUsage: usage.turnsWithoutUsage, tokensByModel: usage.models,
    wallMs: stamps.length >= 2 ? Math.max(...stamps) - Math.min(...stamps) : null,
    otherToolCalls: Object.fromEntries(Object.entries(otherTools).sort()),
  };
}

function firstUserText(rows) {
  for (const row of rows) {
    if (roleOf(row) !== 'user' || row.isMeta === true) continue;
    const content = row.message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content) && !content.some((item) => isObject(item) && item.type === 'tool_result')) {
      const parts = content.filter((item) => isObject(item) && item.type === 'text' && typeof item.text === 'string').map((item) => item.text);
      if (parts.length) return parts.join('\n');
    }
  }
  return null;
}

function readMain(transcriptsDir, warnings) {
  const entries = listDir(transcriptsDir);
  if (!entries) { warnings.push('the transcripts folder cannot be read'); return null; }
  const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.jsonl')).map((entry) => entry.name).sort();
  if (files.length === 0) { warnings.push('no Main transcript (*.jsonl) directly under the transcripts folder'); return null; }
  if (files.length > 1) warnings.push(`${files.length} Main transcript files were read as one session`);
  const rows = [];
  for (const name of files) {
    const text = readText(join(transcriptsDir, name));
    if (text === null) { warnings.push('a Main transcript file cannot be read'); continue; }
    const parsed = parseJsonl(text);
    if (parsed.bad) warnings.push(`${parsed.bad} unparsable line(s) skipped in the Main transcript`);
    rows.push(...parsed.rows);
  }
  const parsed = parseMain(rows);
  return { rows, calls: parsed.calls, results: parsed.results, host: parsed.host, firstPrompt: firstUserText(rows) };
}

/**
 * What the session was started with (PROTOCOL.md section 4): session-prefix + Main prompt, plus what the host adds.
 * `extraCharacters` is the length of the first message beyond the text it is compared with.
 */
export function promptCheck(firstPrompt, { mainPrompt, sessionPrompt = null, sessionPrefix = null }, warnings) {
  const one = (expected, what) => {
    if (firstPrompt === null || expected === null) return { how: null, extra: null };
    const text = expected.trim();
    const how = containment(firstPrompt, text);
    if (how === null) warnings.push(`the session's first message does not contain ${what}, even after normalising whitespace and full-width / ASCII variants`);
    else if (how !== 'exact') warnings.push(`the session's first message contains ${what} only after normalising ${how === 'nfkc' ? 'whitespace and full-width / ASCII variants (NFKC)' : 'whitespace'}`);
    return { how, extra: how === 'exact' ? firstPrompt.trim().length - text.length : how === null ? null : fold(firstPrompt).length - fold(text).length };
  };
  if (firstPrompt === null) warnings.push('the session\'s first message was not found in the Main transcript: what the session was started with is unknown');
  const main = one(mainPrompt, 'the Main prompt (../taskset-2/main-prompt-dev.txt)');
  const whole = one(sessionPrompt, 'the pre-registered session prompt (session-prompt.txt)');
  const prefix = firstPrompt !== null && sessionPrefix !== null ? containment(firstPrompt, sessionPrefix.trim()) : null;
  if (firstPrompt !== null && sessionPrefix !== null && prefix === null) warnings.push('the session\'s first message does not contain the pre-registered prefix (session-prefix.txt)');
  return {
    containsMainPrompt: main.how === null ? (firstPrompt !== null && mainPrompt !== null ? false : null) : true, mainPromptMatch: main.how, extraCharactersBeyondMainPrompt: main.extra,
    sessionPromptOnFile: sessionPrompt !== null, containsSessionPrompt: sessionPrompt === null || firstPrompt === null ? null : whole.how !== null, sessionPromptMatch: whole.how,
    extraCharactersBeyondSessionPrompt: whole.extra,
    sessionPrefixOnFile: sessionPrefix !== null, containsSessionPrefix: sessionPrefix === null || firstPrompt === null ? null : prefix !== null,
  };
}

// ---------------------------------------------------------------- subagent transcripts
function readSubagents(transcriptsDir, warnings) {
  const dir = join(transcriptsDir, 'subagents');
  const entries = listDir(dir);
  const agents = new Map();
  if (!entries) { warnings.push('no subagents folder under the transcripts folder'); return agents; }
  for (const entry of entries) {
    const match = /^agent-([A-Za-z0-9_-]{1,80})\.jsonl$/.exec(entry.name);
    if (!match || !entry.isFile()) continue;
    const id = match[1];
    const local = [];
    let parsed = null, usage = null;
    try {
      const lines = parseJsonl(readFileSync(join(dir, entry.name), 'utf8'));
      if (lines.bad) local.push(`${lines.bad} unparsable line(s) skipped in a subagent transcript`);
      const collected = { counts: {}, add(kind, n = 1) { this.counts[kind] = (this.counts[kind] ?? 0) + n; } };
      parsed = parseSubagent(lines.rows, {}, collected);
      usage = conversationUsage(lines.rows);
      for (const [kind, n] of Object.entries(collected.counts)) {
        if (!['subagent_tool_call_without_result'].includes(kind)) local.push(`subagent transcript: ${kind} (${n})`);
      }
    } catch { parsed = null; usage = null; local.push('a subagent transcript cannot be read'); }
    const rawMeta = readJson(join(dir, `agent-${id}.meta.json`));
    let meta = null;
    if (rawMeta === undefined) local.push('a subagent has no readable agent-<id>.meta.json: its agent type is unknown');
    else if (!isObject(rawMeta)) local.push('agent-<id>.meta.json is not an object');
    else meta = { agentType: str(rawMeta.agentType), model: str(rawMeta.model), toolUseId: str(rawMeta.toolUseId), finished: typeof rawMeta.finished === 'boolean' ? rawMeta.finished : null };
    const files = 1 + (rawMeta === undefined ? 0 : 1) + (existsSync(join(dir, `agent-${id}.prefix.json`)) ? 1 : 0);
    agents.set(id, { parsed, usage, meta, files, warnings: local });
  }
  return agents;
}

// ---------------------------------------------------------------- hook state
function readState(stateDir, warnings) {
  const events = [];
  const sessions = listDir(join(stateDir, 'sessions'));
  if (!sessions) { warnings.push('no sessions folder under the state dir: routes are unknown'); return { events, decisions: new Map(), decisionRows: [], found: false }; }
  let bad = 0;
  for (const session of sessions.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()) {
    for (const file of (listDir(join(stateDir, 'sessions', session, 'events')) ?? []).filter((entry) => entry.isFile() && entry.name.endsWith('.json')).map((entry) => entry.name).sort()) {
      const event = readJson(join(stateDir, 'sessions', session, 'events', file));
      if (isObject(event) && typeof event.type === 'string') events.push(event); else bad += 1;
    }
  }
  if (bad) warnings.push(`${bad} hook event file(s) could not be read as an event`);
  const decisions = new Map();
  const decisionRows = [];
  for (const file of (listDir(join(stateDir, 'decisions-log')) ?? []).filter((entry) => entry.isFile() && /^decisions-.*\.jsonl$/.test(entry.name)).map((entry) => entry.name).sort()) {
    const text = readText(join(stateDir, 'decisions-log', file));
    if (text === null) continue;
    const parsed = parseJsonl(text);
    if (parsed.bad) warnings.push(`${parsed.bad} unparsable line(s) skipped in the decision log`);
    for (const row of parsed.rows) { decisionRows.push(row); if (str(row.decisionId)) decisions.set(row.decisionId, row); }
  }
  if (decisionRows.length === 0) warnings.push('no decision log rows under the state dir: judge requests, tokens and latency are unmeasured');
  return { events, decisions, decisionRows, found: true };
}

/** Judge cost of a set of decision-log rows (not priced). Tokens are null when no row carries a `usage` object. */
export function judgeCost(rows) {
  const live = rows.filter((row) => row.cached !== true);
  const usages = live.map((row) => row.usage).filter(isObject);
  const sum = (field) => { const known = usages.map((u) => u[field]).filter((n) => Number.isSafeInteger(n)); return known.length ? known.reduce((a, b) => a + b, 0) : null; };
  const latencies = live.map((row) => finite(row.latencyMs)).filter((ms) => ms !== null);
  return { decisions: rows.length, requests: live.length, cached: rows.length - live.length, requestsWithUsage: usages.length,
    inputTokens: sum('input_tokens'), outputTokens: sum('output_tokens'), latencyMs: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0)) : null };
}

// ---------------------------------------------------------------- the arm
export function analyzeArm({ arm, project, transcriptsDir, stateDir = null, tasks = loadDevTasks(), check = null, prices = loadPrices(),
  sessionPromptFile = join(here, 'session-prompt.txt'), sessionPrefixFile = join(here, 'session-prefix.txt'), declared = declaredModelIds() }) {
  if (!Object.hasOwn(ARMS, arm)) throw new Error('arm must be N, R or L');
  // A wrong path must not read as "this arm passed nothing": nothing is analysed without the arm's project copy.
  const noProject = projectProblem(project);
  if (noProject) throw Object.assign(new Error(noProject), { code: 'NO_PROJECT' });
  const warnings = [];
  const hooked = arm !== 'N';
  const checked = check ?? checkProject({ project, tasks });
  const deletedFiles = checked.unattributedChanges.filter((entry) => entry.change === 'deleted').length;
  if (deletedFiles) warnings.push(`${deletedFiles} file(s) of the template are missing from the project folder (listed under unattributedChanges): check that --project is the folder the session worked in`);
  // Whether a recorded model id is the model of a route: the backend (or model) string itself, or an id declared for it.
  const isRouteModel = (r, model) => [str(r.backend), str(r.model)].filter(Boolean).some((name) => name === model || (declared.byBackend[name] ?? []).includes(model));
  const main = readMain(transcriptsDir, warnings);
  const subagents = readSubagents(transcriptsDir, warnings);
  if (hooked && !stateDir) warnings.push('no --state-dir for a hooked arm: routes and judge cost are unmeasured');
  if (!hooked && stateDir) warnings.push('a --state-dir was given for arm N, which must run without hooks');
  const state = stateDir ? readState(stateDir, warnings) : null;
  const eventsOf = (type) => { const map = new Map(); for (const event of state?.events ?? []) if (event.type === type && typeof event.taskId === 'string') map.set(event.taskId, event); return map; };
  const routes = eventsOf('route'), deferred = eventsOf('route_deferred'), reissued = eventsOf('delegation_reissued'), repeated = eventsOf('delegation_repeated');
  if (!hooked && state?.events.some((event) => event.type === 'route' || event.type === 'route_deferred')) warnings.push('arm N has routing events in its state dir: it did not run without hooks');

  const calls = main ? [...main.calls.values()].sort((a, b) => (a.time ?? 0) - (b.time ?? 0)) : [];
  const claimed = new Set();
  const linkedAgents = new Set();
  const agentOfTask = new Map();
  const taskRows = tasks.map((task) => {
    const notes = [];
    const result = checked.tasks.find((entry) => entry.id === task.id) ?? null;
    if (!result) notes.push('the checker returned nothing for this task');
    // A delegation belongs to this task when its prompt contains the task text: exactly, or after normalising.
    const mine = [];
    const levels = new Set();
    for (const call of calls) {
      const how = call.prompt === null ? null : containment(call.prompt, task.text);
      if (how === null) continue;
      mine.push(call); claimed.add(call.id); levels.add(how);
    }
    const linkedBy = levels.has('nfkc') ? 'nfkc' : levels.has('whitespace') ? 'whitespace' : levels.has('exact') ? 'exact' : null;
    if (linkedBy === 'whitespace' || linkedBy === 'nfkc') {
      const text = `the delegated text matched the task text only after normalising ${linkedBy === 'nfkc' ? 'whitespace and full-width / ASCII variants (NFKC)' : 'whitespace'}`;
      notes.push(text);
      warnings.push(`${task.id}: ${text}`);
    }
    const outcome = (call) => main.results.get(call.id) ?? null;
    const launched = mine.filter((call) => outcome(call)?.agentId);
    const refused = mine.filter((call) => { const r = outcome(call); return r && !r.agentId && (r.rejected || r.isError); });
    const unanswered = mine.filter((call) => !outcome(call));
    if (unanswered.length) notes.push(`${unanswered.length} Agent call(s) for this task have no tool result in the transcript`);
    if (launched.length > 1) notes.push(`${launched.length} subagents were launched for this task (the first is analysed; the others are listed under unlinkedSubagents)`);
    const first = mine[0] ?? null;
    const run = launched[0] ?? null;
    const delegation = {
      delegated: main ? mine.length > 0 : null, agentCalls: main ? mine.length : null, refusedCalls: main ? refused.length : null, launchedCalls: main ? launched.length : null,
      linkedBy, firstPromptVerbatim: first ? first.prompt === task.text : null, firstRequestedType: first ? first.subagentType : null,
      launchedRequestedType: run ? run.subagentType : null,
    };

    // The subagent, from the host's own records.
    let subagent = null;
    if (run) {
      const agentId = outcome(run).agentId;
      const found = subagents.get(agentId) ?? null;
      if (!found) notes.push('the launched subagent has no transcript file under subagents/');
      else {
        linkedAgents.add(agentId);
        agentOfTask.set(task.id, agentId);
        notes.push(...found.warnings);
        const p = found.parsed, u = found.usage;
        if (found.files !== 3) notes.push(`${found.files} of the 3 expected files exist for this subagent`);
        if (found.meta?.toolUseId && found.meta.toolUseId !== run.id) notes.push('agent-<id>.meta.json names another Agent call than the one that launched this subagent');
        if (p?.model && found.meta?.model && p.model !== found.meta.model) notes.push('the subagent rows and its meta file name different models: the rows are reported');
        if (found.meta?.finished === false) notes.push('the host recorded this subagent as not finished: its totals may be partial');
        const names = Object.keys(u?.models ?? {});
        const cost = priced(u?.models ?? {}, prices);
        // Turns without usage: what was measured is a lower bound, never the cost (inherited rule 9: null, not a guess).
        const partial = names.length > 0 && Boolean(u?.turnsWithoutUsage);
        const startTime = first?.time ?? null;
        subagent = {
          agentType: found.meta?.agentType ?? null, model: p?.model ?? null, modelInMeta: found.meta?.model ?? null, effort: p?.effort ?? null,
          finished: found.meta?.finished ?? null, files: found.files,
          // One bucket when the rows name one model. Tokens of several models are never added: see tokensByModel.
          tokens: names.length === 1 ? tokensOf(u.models[names[0]]) : nullTokens(), tokensByModel: u?.models ?? {},
          apiTurns: u?.apiTurns || null, turnsWithoutUsage: u ? u.turnsWithoutUsage : null, toolCalls: p ? p.toolCalls : null, wallMs: p?.wallMs ?? null,
          endToEndMs: startTime !== null && p?.lastTime != null && p.lastTime >= startTime ? p.lastTime - startTime : null,
          usd: partial ? null : cost.usd, usdLowerBound: partial ? cost.usd : null, missingPrices: cost.missingPrices, unsplitCacheWriteTokens: cost.unsplitCacheWriteTokens,
          // Other tasks whose text the same Agent call carried (filled in below): one subagent, counted once.
          sharedWithTasks: [],
        };
        if (u && !u.apiTurns) notes.push('the subagent transcript has no assistant rows');
        if (u && u.apiTurns && names.length === 0) notes.push('no API turn of the subagent carries usage: its tokens and cost are unmeasured');
        else if (u?.turnsWithoutUsage) notes.push(`${u.turnsWithoutUsage} API turn(s) of the subagent carry no usage: its tokens are a lower bound and its cost is null (usdLowerBound is the cost of the measured turns)`);
        if (names.length > 1) notes.push('the subagent ran on several models: tokens are listed per model only');
        if (cost.missingPrices.length) notes.push(`no list price for ${cost.missingPrices.join(', ')}: the cost of this task is null`);
        if (u && u.apiTurns && p?.model == null) notes.push('the subagent rows name no single model');
        if (u && u.apiTurns && p?.effort == null) notes.push('the subagent rows carry no single effort');
      }
    } else if (main && mine.length) notes.push('no Agent call for this task launched a subagent');
    else if (main) notes.push('Main did not delegate this task (counts as not passed)');

    // The route (hooked arms): recorded for the first call; the launched call is linked to it by delegation_reissued.
    let route = null, judge = null;
    if (hooked && state?.found) {
      const ids = mine.map((call) => call.id);
      const routeEvents = ids.map((id) => routes.get(id)).filter(Boolean);
      const event = routeEvents[0] ?? null;
      const deferral = ids.map((id) => deferred.get(id)).find(Boolean) ?? null;
      const link = run ? reissued.get(run.id) ?? null : null;
      const repeat = run ? repeated.get(run.id) ?? null : null;
      if (routeEvents.length > 1) notes.push(`${routeEvents.length} route events for this task: the launched call was judged again (not recognised as a re-issue)`);
      if (event && run && refused.length && !link) notes.push('the launched call is not linked to the refused call by a delegation_reissued event');
      if (repeat) notes.push('the launched call was recorded as a repeat of an earlier call');
      const r = isObject(event?.route) ? event.route : null;
      const applied = r && subagent?.agentType ? subagent.agentType === str(r.profile) : null;
      // The models the host recorded for this subagent, against the route's backend. null: nothing to compare, or
      // rows without a model id and no row that contradicts the route.
      const ranOn = subagent ? [...new Set([...Object.keys(subagent.tokensByModel), ...(subagent.model ? [subagent.model] : [])])] : [];
      const namedModels = ranOn.filter((model) => model !== 'unknown');
      const modelAsRouted = !r || !subagent || !(str(r.backend) ?? str(r.model)) ? null
        : namedModels.some((model) => !isRouteModel(r, model)) ? false : namedModels.length === 0 || namedModels.length !== ranOn.length ? null : true;
      route = {
        recorded: Boolean(r), deferred: !r && Boolean(deferral), deferReason: !r ? str(deferral?.reason) : null,
        profile: str(r?.profile), tier: str(r?.tier), role: str(r?.role), model: str(r?.model), backend: str(r?.backend), effort: r ? r.effort ?? null : null,
        taskClass: str(r?.taskClass), evaluationContext: str(r?.evaluationContext), mode: str(event?.mode), basis: str(r?.optimizationBasis),
        reissued: run ? Boolean(link) : null, reissueAgeMs: finite(link?.ageMs),
        // Whether the host ran the profile the route named, and with what setting: compared as recorded strings.
        // modelEqualsBackend compares the two strings as recorded (false whenever the backend is an alias such as
        // "sonnet"); modelAsRouted also accepts a model id declared for that backend, and is what rule 15 uses.
        applied, modelEqualsBackend: r && subagent?.model ? subagent.model === (str(r.backend) ?? str(r.model)) : null, modelAsRouted,
        recordedModels: r && subagent ? ranOn.sort() : null,
        effortEqualsRoute: r && subagent && subagent.effort !== null ? subagent.effort === (r.effort ?? null) : null,
        hookMs: routeEvents.length && routeEvents.every((e) => finite(e.hookMs) !== null) ? Math.round(routeEvents.reduce((n, e) => n + e.hookMs, 0)) : null,
      };
      if (!r && !deferral && mine.length) notes.push('no route and no route_deferred event for this task: the hook did not see the call or recorded nothing');
      if (r && route.mode !== 'active') notes.push(`the route was recorded in mode ${route.mode}: it was not applied`);
      if (applied === false) notes.push('the subagent did not run as the routed profile');
      if (applied === true && modelAsRouted === false) notes.push(`the subagent ran under the routed profile's agent type, but its rows record ${namedModels.join(', ')}, which is not the model of the route's backend (${str(r.backend) ?? str(r.model)})`);
      const decisionIds = new Set();
      for (const e of routeEvents) for (const id of Object.values(isObject(e.judgeDecisionIds) ? e.judgeDecisionIds : {})) if (str(id)) decisionIds.add(id);
      const rows = [...decisionIds].map((id) => state.decisions.get(id)).filter(Boolean);
      if (decisionIds.size !== rows.length) notes.push(`${decisionIds.size - rows.length} judge decision(s) of this task are not in the decision log`);
      judge = event || deferral ? { ...judgeCost(rows), decisionIdsOnRoute: decisionIds.size } : null;
      if (deferral && decisionIds.size === 0) notes.push('a deferred route records no judge decision ids: its judge cost is in the arm total only');
    }

    // Rule 15 (arm L): did this delegation run as a light-slot profile? Anything else ran as the default model.
    let light = null;
    if (arm === 'L') {
      const no = (reason) => ({ ran: false, reason });
      if (!main || !state?.found) light = { ran: null, reason: 'the records needed to tell are missing' };
      else if (!delegation.delegated) light = no('not delegated');
      else if (!run) light = no('no subagent was launched');
      else if (!route.recorded) light = no(route.deferred ? `route deferred: ${route.deferReason ?? 'no reason recorded'}` : 'no route recorded');
      else if (route.mode !== 'active') light = no(`route recorded in mode ${route.mode}`);
      else if (route.tier !== 'light') light = no(`routed to the ${route.tier ?? 'unknown'} slot`);
      else if (route.applied === null) light = { ran: null, reason: 'the agent type the subagent ran as is unknown' };
      else if (!route.applied) light = no('the subagent did not run as the routed profile');
      // The agent type alone is not enough: a subagent whose rows record another model did not run on the light backend.
      else if (route.modelAsRouted === false) light = no(`the subagent's rows record ${route.recordedModels.filter((model) => model !== 'unknown').join(', ')}, not the model of the light backend (${route.backend ?? route.model})`);
      else if (route.modelAsRouted === null) light = { ran: null, reason: 'the model the subagent ran on is not on record' };
      else light = { ran: true, reason: null };
      if (light.ran === null) notes.push(`whether this task ran as a light profile is unknown (${light.reason}): it is left out of the light-only comparison`);
    }
    return {
      id: task.id, lang: task.lang ?? null, kind: task.kind ?? null,
      check: result ? { done: result.done, passed: result.passed, failed: result.details.filter((d) => !d.ok).map((d) => d.name) } : { done: null, passed: null, failed: null },
      // A task Main did not delegate counts as not passed, whatever the project looks like.
      counted: { done: Boolean(result?.done) && delegation.delegated !== false, passed: Boolean(result?.passed) && delegation.delegated !== false },
      delegation, subagent, route, judge,
      ranAsLightProfile: light ? light.ran : null, notLightReason: light ? light.reason : null,
      notes,
    };
  });

  // What Main was told: one general-purpose call per task. In every arm a first call of another type is a deviation.
  const idsWhere = (test) => taskRows.filter(test).map((row) => row.id);
  // One Agent call that carries the text of several tasks links them all to one subagent. That subagent ran once:
  // it is counted once in every sum (under the first of its tasks), and its cost belongs to no single task.
  const sharedRuns = new Map();
  for (const row of taskRows) { const agentId = agentOfTask.get(row.id); if (agentId) sharedRuns.set(agentId, [...(sharedRuns.get(agentId) ?? []), row]); }
  const countedTwice = new Set();
  for (const rows of sharedRuns.values()) {
    if (rows.length < 2) continue;
    const ids = rows.map((row) => row.id);
    for (const [index, row] of rows.entries()) {
      row.subagent.sharedWithTasks = ids.filter((id) => id !== row.id);
      row.subagent.usdLowerBound = null;
      row.subagent.usd = null;
      row.notes.push(`the Agent call of this task also carried the text of ${row.subagent.sharedWithTasks.join(', ')}: one subagent did them together, so no cost is attributed to this task alone (null); the subagent is counted once in the arm total`);
      if (index > 0) countedTwice.add(row.id);
    }
    warnings.push(`one Agent call carried the text of ${ids.length} tasks (${ids.join(', ')}): Main was told to delegate one task per call. Their subagent is counted once in the arm total and its cost is attributed to no single task`);
  }
  const countedRows = taskRows.filter((row) => !countedTwice.has(row.id));
  const modelNotAsRouted = hooked ? idsWhere((row) => row.route?.applied === true && row.route.modelAsRouted === false) : [];
  if (modelNotAsRouted.length) warnings.push(`the subagent of ${modelNotAsRouted.join(', ')} ran under the routed profile's agent type but its rows record another model than the route's backend${arm === 'L' ? ': it is not counted as a light run (rule 15)' : ''}`);
  const firstAsOther = idsWhere((row) => row.delegation.firstRequestedType !== null && row.delegation.firstRequestedType !== EXPECTED_TYPE);
  if (firstAsOther.length) warnings.push(`Main's first Agent call asked for an agent type other than ${EXPECTED_TYPE} for ${firstAsOther.join(', ')}`);
  const notVerbatim = idsWhere((row) => row.delegation.firstPromptVerbatim === false);
  if (notVerbatim.length) warnings.push(`Main's first Agent call did not carry the task text character for character for ${notVerbatim.join(', ')}`);
  // Arm N must run without hooks. A refused call, a re-issue under another type or a subagent that ran as another
  // agent type means a hook (or a visible profile Main picked) reached the session: the arm is not "no routing".
  let noRoutingCheck = null;
  if (!hooked) {
    // Every Agent call of the session and every subagent transcript are looked at, with or without a task text and
    // whether or not it is the run analysed for a task: a hook that reached the session leaves its trace anywhere.
    const refusedTotal = main ? calls.filter((call) => { const r = main.results.get(call.id); return r && !r.agentId && (r.rejected || r.isError); }).length : null;
    const callsAsOther = main ? calls.filter((call) => call.subagentType !== null && call.subagentType !== EXPECTED_TYPE).length : null;
    const launchedAsOther = idsWhere((row) => row.delegation.launchedRequestedType !== null && row.delegation.launchedRequestedType !== EXPECTED_TYPE);
    const ranAsOther = idsWhere((row) => row.subagent?.agentType != null && row.subagent.agentType !== EXPECTED_TYPE);
    // A launched subagent without a meta file, or without a transcript, has no agent type on record.
    const typeUnknown = idsWhere((row) => (row.delegation.launchedCalls ?? 0) > 0 && (!row.subagent || row.subagent.agentType == null));
    const others = [...subagents].filter(([id]) => !linkedAgents.has(id)).map(([, agent]) => agent.meta?.agentType ?? null);
    const othersAsOther = others.filter((type) => type !== null && type !== EXPECTED_TYPE).length;
    const othersUnknown = others.filter((type) => type === null).length;
    const routingEvents = state ? state.events.filter((event) => ['route', 'route_deferred', 'delegation_reissued'].includes(event.type)).length : null;
    if (refusedTotal) warnings.push(`arm N: ${refusedTotal} Agent call(s) were refused. Without hooks no call is rewritten and refused: a hook reached this session, so this is not a no-routing arm`);
    if (callsAsOther) warnings.push(`arm N: ${callsAsOther} Agent call(s) of the session asked for another agent type than ${EXPECTED_TYPE} (counted over every call, with or without a task text)`);
    if (launchedAsOther.length) warnings.push(`arm N: the launched Agent call asked for another agent type than ${EXPECTED_TYPE} for ${launchedAsOther.join(', ')}: these delegations were routed or redirected`);
    if (ranAsOther.length) warnings.push(`arm N: the subagent ran as another agent type than ${EXPECTED_TYPE} for ${ranAsOther.join(', ')} (host record): this is not a no-routing arm`);
    if (othersAsOther) warnings.push(`arm N: ${othersAsOther} subagent run(s) that are not a task's analysed run ran as another agent type than ${EXPECTED_TYPE} (host record): this is not a no-routing arm`);
    if (typeUnknown.length + othersUnknown) warnings.push(`arm N: the agent type of ${typeUnknown.length + othersUnknown} launched subagent run(s) is not on record (no meta file or no transcript): whether they ran without a hook cannot be checked`);
    const dirty = Boolean(refusedTotal || callsAsOther || routingEvents) || firstAsOther.length > 0 || launchedAsOther.length > 0 || ranAsOther.length > 0 || othersAsOther > 0;
    // false: a trace was found. null: nothing was found but something could not be looked at. true: everything was looked at.
    noRoutingCheck = { clean: dirty ? false : !main || typeUnknown.length > 0 || othersUnknown > 0 ? null : true,
      refusedCalls: refusedTotal, firstCallAsOtherType: firstAsOther, launchedAsOtherType: launchedAsOther, ranAsOtherType: ranAsOther, agentTypeUnknown: typeUnknown,
      agentCallsAsOtherType: callsAsOther, otherSubagentRunsAsOtherType: othersAsOther, otherSubagentRunsTypeUnknown: othersUnknown, routingEventsInStateDir: routingEvents };
  }
  // Hooked arms: which delegations really ran as the routed profile, and on which recorded models.
  let byApplication = null;
  if (hooked) {
    const delegated = taskRows.filter((row) => row.delegation.delegated);
    const applied = delegated.filter((row) => row.route?.recorded && row.route.applied === true);
    const other = delegated.filter((row) => !applied.includes(row));
    const modelsOf = (rows) => [...new Set(rows.map((row) => row.subagent?.model ?? 'unknown'))].sort();
    byApplication = {
      asRoutedProfile: { tasks: applied.length, passed: applied.filter((row) => row.counted.passed).length, models: modelsOf(applied) },
      notAsRoutedProfile: { tasks: other.map((row) => row.id), passed: other.filter((row) => row.counted.passed).map((row) => row.id), models: modelsOf(other.filter((row) => row.subagent)) },
    };
  }

  // Agent calls that carry no task text, and subagent transcripts no task launched: counted, never attributed.
  const strayCalls = calls.filter((call) => !claimed.has(call.id)).length;
  if (strayCalls) warnings.push(`${strayCalls} Agent call(s) carry no task text of this experiment`);
  const unlinkedModels = {};
  let unlinkedFiles = 0, unlinkedTurnsWithoutUsage = 0;
  for (const [id, agent] of subagents) {
    if (linkedAgents.has(id)) continue;
    unlinkedFiles += 1;
    unlinkedTurnsWithoutUsage += agent.usage?.turnsWithoutUsage ?? 0;
    mergeModels(unlinkedModels, agent.usage?.models);
  }
  if (unlinkedFiles) warnings.push(`${unlinkedFiles} subagent transcript(s) belong to no analysed task launch: their tokens and cost are listed under unlinkedSubagents and are part of the arm total`);

  const usage = main ? mainUsage(main.rows, warnings) : null;
  if (usage && Object.keys(usage.otherToolCalls).length) warnings.push(`Main used tools other than Agent (${Object.entries(usage.otherToolCalls).map(([name, n]) => `${name} x${n}`).join(', ')}): it was told to do no work itself`);
  const prompt = promptCheck(main ? main.firstPrompt : null, { mainPrompt: readText(join(TASKSET, 'main-prompt-dev.txt')), sessionPrompt: readText(sessionPromptFile), sessionPrefix: readText(sessionPrefixFile) }, main ? warnings : []);

  // Sums. Tokens stay per model; money is the only number that crosses models.
  const subagentModels = {};
  const byModel = {};
  for (const row of taskRows) {
    if (!row.subagent) continue;
    // A subagent that several tasks share is added once (tokens, tool calls, time); each of its tasks is a task.
    const once = !countedTwice.has(row.id);
    if (once) mergeModels(subagentModels, row.subagent.tokensByModel);
    const key = row.subagent.model ?? 'unknown';
    const bucket = byModel[key] ?? { tasks: 0, done: 0, passed: 0, toolCalls: null, wallMs: null };
    bucket.tasks += 1; bucket.done += row.counted.done ? 1 : 0; bucket.passed += row.counted.passed ? 1 : 0;
    if (once) for (const field of ['toolCalls', 'wallMs']) if (row.subagent[field] !== null) bucket[field] = (bucket[field] ?? 0) + row.subagent[field];
    byModel[key] = bucket;
  }
  const subagentCost = priced(subagentModels, prices);
  const unlinkedCost = priced(unlinkedModels, prices);
  const mainCost = priced(usage?.tokensByModel ?? {}, prices);
  for (const [where, cost] of [['the task subagents', subagentCost], ['the unlinked subagents', unlinkedCost], ['Main', mainCost]]) {
    if (cost.missingPrices.length) warnings.push(`no list price for ${cost.missingPrices.join(', ')} (${where}): that cost and the arm total are null, not guessed`);
    if (cost.unsplitCacheWriteTokens) warnings.push(`${cost.unsplitCacheWriteTokens} cache-write token(s) of ${where} carry no lifetime: they were priced as 5-minute writes`);
  }
  const launchedSubagents = taskRows.filter((row) => row.delegation.launchedCalls).length;
  const measured = taskRows.filter((row) => row.subagent && Object.keys(row.subagent.tokensByModel).length).length;
  if (main && measured !== launchedSubagents) warnings.push(`${launchedSubagents - measured} launched task subagent(s) have no measured tokens: the subagent cost and the arm total are null`);
  // Turns without usage: the measured tokens are a lower bound. A sum that contains them is null, with a warning.
  const partialTasks = idsWhere((row) => Boolean(row.subagent?.turnsWithoutUsage) && Object.keys(row.subagent.tokensByModel).length > 0);
  const subagentTurnsWithoutUsage = countedRows.reduce((n, row) => n + (row.subagent?.turnsWithoutUsage ?? 0), 0);
  if (partialTasks.length) warnings.push(`${subagentTurnsWithoutUsage} API turn(s) of the subagent(s) of ${partialTasks.join(', ')} carry no usage: the measured tokens are a lower bound, so the subagent cost and the arm total are null, not a number`);
  if (unlinkedTurnsWithoutUsage) warnings.push(`${unlinkedTurnsWithoutUsage} API turn(s) of the unlinked subagents carry no usage: the measured tokens are a lower bound, so that cost and the arm total are null, not a number`);
  const mainPartial = Boolean(usage?.turnsWithoutUsage);
  // An arm total exists only when every part of it is known. Subagents that never ran cost nothing.
  const subagentsUsd = !main || measured !== launchedSubagents || subagentTurnsWithoutUsage > 0 ? null : launchedSubagents === 0 ? 0 : subagentCost.usd;
  const unlinkedUsd = unlinkedFiles === 0 ? 0 : unlinkedTurnsWithoutUsage > 0 ? null : unlinkedCost.usd;
  const mainUsd = mainPartial ? null : mainCost.usd;
  const known = [subagentsUsd, unlinkedUsd, mainUsd].every((usd) => usd !== null);
  const profiles = {}, slots = {};
  for (const row of taskRows) if (row.route?.recorded) {
    profiles[row.route.profile ?? 'unknown'] = (profiles[row.route.profile ?? 'unknown'] ?? 0) + 1;
    slots[row.route.tier ?? 'unknown'] = (slots[row.route.tier ?? 'unknown'] ?? 0) + 1;
  }
  const pointCost = {};
  for (const row of state?.decisionRows ?? []) { const point = str(row.pointId) ?? 'unknown'; (pointCost[point] ??= []).push(row); }
  const sumOf = (pick) => { const values = countedRows.map(pick).filter((n) => n !== null && n !== undefined); return values.length ? values.reduce((a, b) => a + b, 0) : null; };
  // Arm wall time (PROTOCOL.md 2nd outcome 2): first Agent call to the last row of any subagent transcript.
  const callTimes = calls.map((call) => call.time).filter((time) => time !== null && time !== undefined);
  const lastRows = [...subagents.values()].map((agent) => agent.parsed?.lastTime).filter((time) => time !== null && time !== undefined);
  const armWallMs = callTimes.length && lastRows.length && Math.max(...lastRows) >= Math.min(...callTimes) ? Math.max(...lastRows) - Math.min(...callTimes) : null;

  return {
    schema: 1, generatedBy: 'qa/kernel/cost-exp/analyze.mjs', experiment: 'cost-exp', arm, armName: ARMS[arm],
    checker: { name: 'taskset-2-checker', version: sha(readFileSync(join(TASKSET, 'checkers', 'check.mjs'))), tasksFile: sha(readFileSync(join(TASKSET, 'tasks-dev.json'))), taskIds: tasks.map((task) => task.id),
      tasksetFrozen: existsSync(join(TASKSET, 'FROZEN.json')) ? sha(readFileSync(join(TASKSET, 'FROZEN.json'))) : null },
    routeModelIds: declared,
    prices: { currency: str(prices.currency), source: str(prices.source), checked: str(prices.checked), sha256: sha(JSON.stringify(prices.models ?? null)), judgeRequestsPriced: false },
    host: main ? { versions: [...main.host.versions].sort(), entrypoints: [...main.host.entrypoints].sort(), permissionModes: [...main.host.permissionModes].sort() } : null,
    main: main ? {
      models: usage.models, efforts: usage.efforts, apiTurns: usage.apiTurns, turnsWithoutUsage: usage.turnsWithoutUsage, tokensByModel: withUsd(usage.tokensByModel, prices),
      usd: mainUsd, usdLowerBound: mainPartial ? mainCost.usd : null, missingPrices: mainCost.missingPrices, unsplitCacheWriteTokens: mainCost.unsplitCacheWriteTokens, wallMs: usage.wallMs, otherToolCalls: usage.otherToolCalls,
      agentCalls: calls.length, refusedCalls: calls.filter((call) => { const r = main.results.get(call.id); return r && !r.agentId && (r.rejected || r.isError); }).length,
      launchedCalls: calls.filter((call) => main.results.get(call.id)?.agentId).length, strayAgentCalls: strayCalls,
      prompt,
    } : null,
    tasks: taskRows,
    totals: {
      tasks: taskRows.length, delegated: taskRows.filter((row) => row.delegation.delegated).length,
      done: taskRows.filter((row) => row.counted.done).length, passed: taskRows.filter((row) => row.counted.passed).length,
      notPassed: taskRows.filter((row) => !row.counted.passed).map((row) => ({ id: row.id, delegated: row.delegation.delegated, failed: row.check.failed })),
      usd: { subagents: subagentsUsd, main: mainUsd, unlinkedSubagents: unlinkedUsd, total: known ? round4(subagentsUsd + unlinkedUsd + mainUsd) : null,
        totalIs: 'subagents + unlinkedSubagents + main',
        missingPrices: [...new Set([...subagentCost.missingPrices, ...unlinkedCost.missingPrices, ...mainCost.missingPrices])].sort(),
        unsplitCacheWriteTokens: { subagents: subagentCost.unsplitCacheWriteTokens, main: mainCost.unsplitCacheWriteTokens, unlinkedSubagents: unlinkedCost.unsplitCacheWriteTokens } },
      // API turns without usage per part. Any number above 0 makes that part's cost, and the total, null.
      turnsWithoutUsage: { subagents: subagentTurnsWithoutUsage, main: usage ? usage.turnsWithoutUsage : null, unlinkedSubagents: unlinkedTurnsWithoutUsage },
      sharedSubagentRuns: [...sharedRuns.values()].filter((rows) => rows.length > 1).map((rows) => rows.map((row) => row.id)),
      subagentTokensByModel: withUsd(subagentModels, prices),
      subagentsByEffectiveModel: Object.fromEntries(Object.entries(byModel).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
      subagentApiTurns: sumOf((row) => row.subagent?.apiTurns), subagentToolCalls: sumOf((row) => row.subagent?.toolCalls),
      subagentWallMs: sumOf((row) => row.subagent?.wallMs), subagentEndToEndMs: sumOf((row) => row.subagent?.endToEndMs), armWallMs,
      linkedAfterNormalising: idsWhere((row) => row.delegation.linkedBy === 'whitespace' || row.delegation.linkedBy === 'nfkc'),
      routing: hooked ? {
        routed: taskRows.filter((row) => row.route?.recorded).length,
        deferred: taskRows.filter((row) => row.route?.deferred).map((row) => ({ id: row.id, reason: row.route.deferReason })),
        applied: taskRows.filter((row) => row.route?.applied === true).length, notApplied: idsWhere((row) => row.route?.applied === false),
        modelNotAsRouted,
        reissued: taskRows.filter((row) => row.route?.reissued === true).length, profiles: Object.fromEntries(Object.entries(profiles).sort()), slots: Object.fromEntries(Object.entries(slots).sort()),
        evaluationContexts: [...new Set(taskRows.map((row) => row.route?.evaluationContext).filter(Boolean))].sort(),
        byApplication,
      } : null,
      light: arm === 'L' ? { ranAsLight: idsWhere((row) => row.ranAsLightProfile === true),
        notAsLight: taskRows.filter((row) => row.ranAsLightProfile === false).map((row) => ({ id: row.id, reason: row.notLightReason })),
        unknown: idsWhere((row) => row.ranAsLightProfile === null) } : null,
      noRoutingCheck,
      // Judge cost of the whole state dir (every logged decision, by decision point) and of the task routes alone. Not priced.
      judge: hooked && state?.found ? { all: judgeCost(state.decisionRows), byPoint: Object.fromEntries(Object.entries(pointCost).sort().map(([point, rows]) => [point, judgeCost(rows)])),
        onTaskRoutes: { requests: sumOf((row) => row.judge?.requests), inputTokens: sumOf((row) => row.judge?.inputTokens), outputTokens: sumOf((row) => row.judge?.outputTokens), latencyMs: sumOf((row) => row.judge?.latencyMs) } } : null,
      unlinkedSubagents: { files: unlinkedFiles, tokensByModel: withUsd(unlinkedModels, prices), usd: unlinkedUsd },
    },
    unattributedChanges: checked.unattributedChanges,
    warnings,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = {};
  for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
  if (!Object.hasOwn(ARMS, args.arm ?? '') || !args.project || !args.transcripts || !args.out) {
    console.error('usage: analyze.mjs --arm N|R|L --project <dir> --transcripts <dir> [--state-dir <dir>] [--registry <file>] --out <file>');
    process.exit(64);
  }
  let result;
  try {
    const registry = args.registry ? readJson(resolve(args.registry)) : null;
    if (registry === undefined) throw Object.assign(new Error('--registry cannot be read as JSON'), { code: 'NO_REGISTRY' });
    result = analyzeArm({ arm: args.arm, project: resolve(args.project), transcriptsDir: resolve(args.transcripts), stateDir: args['state-dir'] ? resolve(args['state-dir']) : null, declared: declaredModelIds(registry) });
  } catch (error) {
    // Nothing is written: a wrong --project must not leave an arm file that says "passed 0/10".
    console.error(`analyze.mjs: ${error.code === 'NO_PROJECT' ? `--project ${args.project}: ` : ''}${error.message}. No arm file was written.`);
    process.exit(1);
  }
  writeFileSync(resolve(args.out), JSON.stringify(result, null, 2) + '\n');
  const t = result.totals;
  const money = (usd) => (usd === null ? 'unknown' : `$${usd.toFixed(4)}`);
  console.log(`arm ${result.arm} (${result.armName}): passed ${t.passed}/${t.tasks}, done ${t.done}/${t.tasks}, delegated ${t.delegated}/${t.tasks}; list-price cost ${money(t.usd.total)} (subagents ${money(t.usd.subagents)}, Main ${money(t.usd.main)}); ${result.warnings.length} warning(s), ${result.tasks.reduce((n, row) => n + row.notes.length, 0)} task note(s)`);
  console.log(`wrote ${resolve(args.out)}`);
}
