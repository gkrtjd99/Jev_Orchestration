#!/usr/bin/env node
// Reads what ONE `codex exec --json` run leaves behind: the event stream on stdout (JSONL) and, when the session was
// not ephemeral, its rollout file (JSONL). Gives the token usage, the compactions, what the run says about its model
// and effort, and the list-price cost as a lower and an upper bound.
//   node codex-usage.mjs --inspect <file.jsonl>   distinct event types, item types and usage field names of a captured
//                                                 stream or rollout (shapes only, no content). Run it on the stage-0
//                                                 files and compare with the ASSUMED shapes below.
// The writer of this file never saw a real stream. The shapes below were read off the installed CLI (names in the
// binary of codex-cli 0.171.0), not off a run:
//   stream  { type: thread.started | turn.started | turn.completed | turn.failed | item.started | item.updated |
//             item.completed | error }, turn.completed carries usage { input_tokens, cached_input_tokens,
//             cache_write_input_tokens?, output_tokens, reasoning_output_tokens? }, thread.started carries thread_id,
//             items have a type (agent_message, reasoning, command_execution, file_change, mcp_tool_call,
//             collab_tool_call, web_search, todo_list, error)
//   rollout { type: session_meta | turn_context | response_item | event_msg | compacted, payload }, turn_context names
//             the model and the effort of a turn, event_msg/token_count carries info { last_token_usage,
//             total_token_usage } after every model request, event_msg/context_compacted marks a compaction
// So this reader is defensive: an event type it does not know is counted and reported (never dropped), a missing
// field is null, and a cost is never guessed. Assumptions that only a run can confirm are in README.md.
// Compared with two real runs of stage 0 (codex-cli 0.172.0). The usage shapes above hold. What differed or was new:
//   - the event stream names no model and no effort: both are in the rollout only (so an ephemeral session cannot be
//     verified). The effort is written in three places of the rollout; all three are read and must agree.
//   - rollout rows `world_state` (what the session was given: skills with their roots, AGENTS.md, plugin and app
//     instructions, tool namespaces) and `token_usage_record` (one per request, the same counts as token_count).
//   - a tool call is `response_item/custom_tool_call` named `exec` whose input is JavaScript (`tools.exec_command`,
//     `tools.apply_patch`); what ran is reported as `event_msg/item_completed` (CommandExecution with argv and cwd,
//     FileChange). audit.mjs reads those.
// Not seen in stage 0 and still assumed: a compaction (`compacted`, `context_compacted`), a reroute, a hook event.
// Offline.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonl, round6 } from './lib.mjs';

const KNOWN_EVENTS = new Set(['thread.started', 'turn.started', 'turn.completed', 'turn.failed', 'item.started', 'item.updated', 'item.completed', 'error']);
const KNOWN_ITEMS = new Set(['agent_message', 'reasoning', 'command_execution', 'file_change', 'mcp_tool_call', 'collab_tool_call', 'web_search', 'todo_list', 'error']);
const KNOWN_ROLLOUT_ROWS = new Set(['session_meta', 'turn_context', 'response_item', 'event_msg', 'compacted', 'world_state', 'token_usage_record']);
/** Item types of the event stream that are a tool beyond shell and patch: a connector, a sub-agent, a web search. */
export const FOREIGN_ITEMS = Object.freeze(['mcp_tool_call', 'collab_tool_call', 'web_search']);
const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const bump = (map, key) => { map[key] = (map[key] ?? 0) + 1; };
const text = (value) => {
  if (value === undefined || value === null) return null;
  const string = typeof value === 'string' ? value : typeof value.message === 'string' ? value.message : JSON.stringify(value);
  return string.slice(0, 500);
};

/** One usage object as the unit the price arithmetic takes. Every missing field is null. */
export const unitOf = (u) => ({ input: num(u?.input_tokens), cached: num(u?.cached_input_tokens), cacheWrite: num(u?.cache_write_input_tokens ?? u?.cache_creation_input_tokens),
  output: num(u?.output_tokens), reasoning: num(u?.reasoning_output_tokens) });

const EVIDENCE_KEYS = { model: 'model', reasoning_effort: 'effort', model_reasoning_effort: 'effort', effort: 'effort' };
/** Strings under the keys that name a model or an effort, down to three levels, never inside an item (tool content). */
function collectEvidence(value, into, depth = 0) {
  if (value === null || typeof value !== 'object' || depth > 3) return;
  for (const [key, inner] of Object.entries(value)) {
    if (key === 'item' || key === 'items') continue;
    if (EVIDENCE_KEYS[key] && typeof inner === 'string') into[EVIDENCE_KEYS[key]].add(inner);
    else collectEvidence(inner, into, depth + 1);
  }
}

export function readCodexStream(rows) {
  const eventTypes = {}, unknownEventTypes = {}, itemTypes = {}, unknownItemTypes = {}; const usageFields = new Set();
  const turns = [], failedTurns = [], errors = []; const evidence = { model: new Set(), effort: new Set() };
  let threadId = null, compactionEvents = 0, reroutes = 0, hookEvents = 0, workItems = 0;
  for (const row of rows) {
    const type = String(row.type);
    bump(eventTypes, type);
    if (/hook/i.test(type)) hookEvents += 1;
    if (!KNOWN_EVENTS.has(type)) bump(unknownEventTypes, type);
    if (/compact/i.test(type)) compactionEvents += 1;
    if (/rerout/i.test(type)) reroutes += 1;
    collectEvidence(row, evidence);
    if (type === 'thread.started' && typeof row.thread_id === 'string') threadId = row.thread_id;
    if (type === 'turn.completed') { if (row.usage && typeof row.usage === 'object') { for (const name of Object.keys(row.usage)) usageFields.add(name); turns.push(unitOf(row.usage)); } else turns.push(unitOf(null)); }
    if (type === 'turn.failed') failedTurns.push(text(row.error) ?? 'turn failed');
    if (type === 'error') errors.push(text(row.message ?? row.error) ?? 'error');
    if (type.startsWith('item.') && row.item && typeof row.item === 'object') {
      const itemType = String(row.item.type ?? row.item.item_type ?? '?');
      if (type === 'item.completed') { bump(itemTypes, itemType); if (!KNOWN_ITEMS.has(itemType)) bump(unknownItemTypes, itemType); if (itemType !== 'error') workItems += 1; }
      if (type === 'item.completed' && /hook/i.test(itemType)) hookEvents += 1;
      if (type === 'item.completed' && /compact/i.test(itemType)) compactionEvents += 1;
      if (type === 'item.completed' && itemType === 'error') errors.push(text(row.item.message) ?? 'error item');
    }
  }
  return { threadId, turns, failedTurns, errors, eventTypes, unknownEventTypes, itemTypes, unknownItemTypes, usageFields: [...usageFields].sort(),
    compactionEvents, reroutes, hookEvents, workItems, evidence: { models: [...evidence.model], efforts: [...evidence.effort] } };
}

export function readCodexRollout(rows) {
  const rowTypes = {}, unknownRowTypes = {}, payloadTypes = {}; const usageFields = new Set();
  const models = new Set(), efforts = new Set(); const requests = [];
  let compactedRows = 0, compactedEvents = 0, reroutes = 0, hookEvents = 0, turnContexts = 0, lastTotal = null, finalTotal = null, cliVersion = null, rowsWithoutTotal = 0, rowsWithoutLast = 0, usageRecords = 0;
  let session = null; const contextWindows = new Set();
  for (const row of rows) {
    const type = String(row.type); const p = row.payload && typeof row.payload === 'object' ? row.payload : {};
    bump(rowTypes, type);
    if (!KNOWN_ROLLOUT_ROWS.has(type)) bump(unknownRowTypes, type);
    if (type === 'session_meta' && typeof p.cli_version === 'string') cliVersion = p.cli_version;
    if (type === 'compacted') compactedRows += 1;
    if (type === 'turn_context') {
      turnContexts += 1;
      if (typeof p.model === 'string') models.add(p.model);
      // every place a turn states its effort: one that disagrees must show
      for (const effort of [p.effort, p.reasoning_effort, p.model_reasoning_effort, p.collaboration_mode?.settings?.reasoning_effort]) if (typeof effort === 'string') efforts.add(effort);
      if (typeof p.collaboration_mode?.settings?.model === 'string') models.add(p.collaboration_mode.settings.model);
    }
    if (type === 'event_msg' && p.type === 'thread_settings_applied' && p.thread_settings && typeof p.thread_settings === 'object') {
      if (typeof p.thread_settings.model === 'string') models.add(p.thread_settings.model);
      if (typeof p.thread_settings.reasoning_effort === 'string') efforts.add(p.thread_settings.reasoning_effort);
    }
    if (type === 'token_usage_record') usageRecords += 1;
    // What the session was given. The first full state counts; a later one that differs is recorded as changed.
    if (type === 'world_state' && p.state && typeof p.state === 'object') {
      const read = sessionOf(p.state);
      if (session === null) session = read; else if (JSON.stringify(read) !== JSON.stringify({ ...session, changed: false })) session.changed = true;
    }
    if (type === 'event_msg' || type === 'response_item') bump(payloadTypes, `${type}/${p.type ?? '?'}`);
    if (type === 'event_msg' && p.type === 'context_compacted') compactedEvents += 1;
    if (type === 'event_msg' && /rerout/i.test(String(p.type))) reroutes += 1;
    if (/hook/i.test(type) || ((type === 'event_msg' || type === 'response_item') && /hook/i.test(String(p.type)))) hookEvents += 1;
    if (type === 'event_msg' && p.type === 'token_count' && p.info && typeof p.info === 'object') {
      const total = p.info.total_token_usage, last = p.info.last_token_usage;
      for (const name of Object.keys(last ?? {})) usageFields.add(name);
      // The same counts are sent again with a rate-limit update: a row is NOT a new request only when it carries a
      // running total and that total did not move. A row without a total counts (and is recorded: the sum can then
      // not be checked). A row whose total moved but that has no `last_token_usage` is a request that is missing.
      const key = total && typeof total === 'object' ? JSON.stringify(total) : null;
      if (key === null) rowsWithoutTotal += 1;
      const moved = key === null || key !== lastTotal;
      if (last && typeof last === 'object') { if (moved) requests.push(unitOf(last)); }
      else if (key !== null && moved) rowsWithoutLast += 1;
      if (key !== null) { lastTotal = key; finalTotal = unitOf(total); }
      if (num(p.info.model_context_window) !== null) contextWindows.add(p.info.model_context_window);
    }
  }
  const sum = (field) => (requests.some((r) => r[field] === null) ? null : requests.reduce((a, r) => a + r[field], 0));
  return { requests, finalTotal, rowsWithoutTotal, rowsWithoutLast,
    // true only when every request is there: the per-request sum is the final running total. null = it cannot be checked.
    sumMatchesTotal: finalTotal && requests.length ? sum('input') === finalTotal.input && sum('output') === finalTotal.output : null,
    // null = the rollout has no such rows; false = they do not account for the same number of requests
    usageRecordsMatch: usageRecords === 0 ? null : usageRecords === requests.length, session, contextWindows: [...contextWindows],
    models: [...models], efforts: [...efforts], turnContexts, compactions: Math.max(compactedRows, compactedEvents), reroutes, hookEvents, cliVersion,
    rowTypes, unknownRowTypes, payloadTypes, usageFields: [...usageFields].sort() };
}

/**
 * What a `world_state` row says the session was given, without any content: the folders skills were read from, how
 * many skills, whether AGENTS.md text, plugin instructions or app instructions were in it, and the names of the tool
 * namespaces (hashed together with the skill names: `shape` is equal for two sessions that were given the same).
 */
function sessionOf(state) {
  const body = typeof state.host_skills?.body === 'string' ? state.host_skills.body : '';
  const skillRoots = [...body.matchAll(/^- `r\d+` = `([^`\n]+)`\s*$/gm)].map((m) => m[1]);
  const skillNames = [...body.matchAll(/^- ([A-Za-z0-9][\w.:-]*): /gm)].map((m) => m[1]);
  const toolNames = [...Object.keys(state.tools ?? {}), ...Object.keys(state.top_level_tools ?? {})].sort();
  const filled = (value) => (value !== null && typeof value === 'object' ? Object.keys(value).length > 0 : Boolean(value));
  return { skillRoots, skills: skillNames.length, skillsListed: body.length > 0, agentsMd: filled(state.agents_md), managedInstructions: filled(state.managed_developer_instructions),
    pluginsInstructions: state.plugins_instructions === true, appsInstructions: state.apps_instructions === true,
    connectorNamespaces: Object.keys(state.tools ?? {}).filter((name) => name.startsWith('mcp__')).length, multiAgentMode: typeof state.multi_agent_mode?.mode === 'string' ? state.multi_agent_mode.mode.slice(0, 40) : null,
    shape: createHash('sha256').update(JSON.stringify([skillNames.slice().sort(), toolNames])).digest('hex').slice(0, 16), changed: false };
}

/** `model: <id>` and `reasoning effort: <level>` lines of a human-readable summary, when the CLI printed one. */
export function readStderrEvidence(stderr) {
  const pick = (re) => [...String(stderr).matchAll(re)].map((m) => m[1]).filter((v, i, a) => a.indexOf(v) === i);
  return { models: pick(/^\s*model:\s*(\S+)\s*$/gim), efforts: pick(/^\s*reasoning effort:\s*(\S+)\s*$/gim), reroutes: (String(stderr).match(/model rerouted/gi) ?? []).length };
}

/**
 * The usage of a run from whatever was captured. With a rollout that accounts for every request the unit is one
 * model request (needed for the price tier and for the largest request). The rollout counts as complete only when
 * every token_count row has a running total, none lacks its own counts, and the per-request sum IS the final total.
 * Otherwise the per-request rows are not used for a cost: the session total (or, without one, the turn usage of the
 * event stream) is priced as one coarse unit, as bounds, and `notes` says so. When the complete rollout and the turn
 * usage of the event stream disagree there is no cost at all (`costUsable` false): which of the two is right is not known.
 */
export function codexUsage({ stream, rollout = null }) {
  const notes = [];
  const complete = rollout !== null && rollout.requests.length > 0 && rollout.sumMatchesTotal === true && rollout.rowsWithoutTotal === 0 && rollout.rowsWithoutLast === 0;
  const sumOf = (list, field) => (list.length === 0 || list.some((u) => u[field] === null) ? null : list.reduce((a, u) => a + u[field], 0));
  let units, granularity, costUsable = true, rolloutMatchesStream = null;
  if (complete) {
    units = rollout.requests; granularity = 'request';
    const [si, so] = [sumOf(stream.turns, 'input'), sumOf(stream.turns, 'output')];
    if (si !== null && so !== null) rolloutMatchesStream = si === sumOf(units, 'input') && so === sumOf(units, 'output');
    if (rolloutMatchesStream === false) { costUsable = false; notes.push('the per-request sum of the rollout and the turn usage of the event stream differ: no cost'); }
  } else {
    if (rollout !== null && rollout.requests.length > 0) {
      const why = rollout.rowsWithoutLast ? `${rollout.rowsWithoutLast} request(s) without their own counts` : rollout.rowsWithoutTotal ? 'no running total to check the sum against' : 'the per-request sum is not the final total';
      notes.push(`the rollout does not account for every request (${why}): priced from the ${rollout.finalTotal ? 'session total' : 'turn usage of the event stream'}, as bounds`);
    }
    units = rollout?.finalTotal && rollout.requests.length > 0 ? [rollout.finalTotal] : stream.turns; granularity = units.length ? 'turn' : null;
  }
  const total = (field) => sumOf(units, field);
  const perRequest = granularity === 'request';
  return {
    granularity: units.length === 0 ? null : granularity, units, notes, costUsable,
    totals: { input: total('input'), cached: total('cached'), cacheWrite: total('cacheWrite'), output: total('output'), reasoning: total('reasoning') },
    maxRequestInputTokens: perRequest ? units.reduce((max, u) => (u.input === null ? max : Math.max(max ?? 0, u.input)), null) : null,
    // Without a rollout, "no compaction event seen" is not "no compaction": the stream may not report one.
    compactions: rollout !== null ? rollout.compactions : stream.compactionEvents > 0 ? stream.compactionEvents : null,
    rolloutSumMatchesTotal: rollout?.sumMatchesTotal ?? null, rolloutMatchesStream,
  };
}

/**
 * List-price bounds of usage units of one model. `price` is that model's entry of prices.json.
 *   - input_tokens is taken to INCLUDE cached_input_tokens (and reported cache writes); output_tokens to include reasoning.
 *   - cached_input_tokens missing: lower bound prices all input as cached, upper bound none of it.
 *   - cache writes not reported: lower bound has none, upper bound prices every uncached input token as a write.
 *     Reported but larger than the uncached input (the assumption above is then wrong): the excess is added to the
 *     upper bound only.
 *   - tier: a REQUEST above the threshold is billed at the tier multipliers, exactly at it at base. A tier multiplier
 *     of null (not stated by the source) is 1 in the lower and the largest stated multiplier in the upper bound. For
 *     a turn total (no per-request counts) above the threshold the lower bound has no request in the tier and the
 *     upper bound has the whole turn in it, and `overTier` is null.
 *   - input or output missing in any unit: no cost at all.
 *   - a price of null (prices.json) for a class of tokens that either bound uses: no cost at all, never 0.
 */
export function priceCodexUnits(units, price, granularity) {
  const notes = [];
  const none = (note) => ({ usd: null, lowerUsd: null, upperUsd: null, overTier: null, notes: [note] });
  if (!price) return none('no price for this model');
  if (units.length === 0) return none('no usage was reported');
  if (units.some((u) => u.input === null || u.output === null)) return none('a usage record has no input or output count: no cost');
  const base = { input: 1, cachedInput: 1, output: 1, cacheWrite: 1 };
  const t = price.tier, stated = t ? Object.values(t.multiplier).filter((v) => typeof v === 'number') : [];
  const top = Math.max(1, ...stated);
  const fill = (value) => (t ? Object.fromEntries(Object.keys(base).map((field) => [field, typeof t.multiplier[field] === 'number' ? t.multiplier[field] : value])) : base);
  const tierLow = fill(1), tierHigh = fill(top);
  const unstated = t ? Object.keys(base).filter((field) => typeof t.multiplier[field] !== 'number') : [];
  const unpriced = new Set();
  // tokens x price of one class. A class with tokens and no number is recorded, never priced as 0.
  const term = (tokens, field, multiplier) => { if (!tokens) return 0; if (typeof price[field] !== 'number') { unpriced.add(field); return 0; } return tokens * price[field] * multiplier; };
  const writeCostlier = typeof price.cacheWrite !== 'number' || typeof price.input !== 'number' || price.cacheWrite > price.input;
  let lower = 0, upper = 0, overTier = granularity === 'request' ? 0 : null; const seen = new Set();
  const part = (u, m, bound) => {
    const cached = u.cached === null ? (bound === 'lower' ? u.input : 0) : Math.min(u.cached, u.input);
    const uncached = u.input - cached;
    let write = 0, extra = 0;
    if (u.cacheWrite === null) write = bound === 'upper' && writeCostlier ? uncached : 0;
    else { write = Math.min(u.cacheWrite, uncached); extra = bound === 'upper' ? u.cacheWrite - write : 0; }
    return term(uncached - write, 'input', m.input) + term(write + extra, 'cacheWrite', m.cacheWrite) + term(cached, 'cachedInput', m.cachedInput) + term(u.output, 'output', m.output);
  };
  for (const u of units) {
    const over = t ? u.input > t.above : false;
    if (u.cached === null) seen.add('cached input not reported: bounds');
    if (u.cacheWrite === null) seen.add('cache writes not reported: bounds');
    else if (u.cacheWrite > u.input - Math.min(u.cached ?? 0, u.input)) seen.add('reported cache writes exceed the uncached input: the excess is in the upper bound only');
    if (over && granularity === 'request') { overTier += 1; lower += part(u, tierLow, 'lower'); upper += part(u, tierHigh, 'upper'); for (const field of unstated) seen.add(`tier multiplier of ${field} not stated: bounds`); }
    else if (over) { lower += part(u, base, 'lower'); upper += part(u, tierHigh, 'upper'); seen.add('turn total above the tier threshold without per-request counts: bounds'); }
    else { lower += part(u, base, 'lower'); upper += part(u, base, 'upper'); }
  }
  notes.push(...seen);
  if (unpriced.size) return { usd: null, lowerUsd: null, upperUsd: null, overTier, notes: [...notes, `no price in prices.json for tokens that were used (${[...unpriced].sort().join(', ')}): no cost`] };
  const lowerUsd = round6(lower / 1e6), upperUsd = round6(upper / 1e6);
  return { usd: lowerUsd === upperUsd ? lowerUsd : null, lowerUsd, upperUsd, overTier, notes };
}

/** What --inspect prints: shapes only, never content, paths or ids. */
export function inspectCodex(fileText) {
  const { rows, badLines } = parseJsonl(fileText);
  const keys = {}; const add = (name, object) => { const set = (keys[name] ??= new Set()); for (const k of Object.keys(object ?? {})) set.add(k); };
  const isRollout = rows.some((row) => row.payload !== undefined && typeof row.type === 'string' && !row.type.includes('.'));
  let out;
  if (isRollout) {
    const r = readCodexRollout(rows);
    for (const row of rows) {
      const p = row.payload ?? {};
      if (row.type === 'turn_context' || row.type === 'session_meta') add(row.type, p);
      if (row.type === 'event_msg' && p.type === 'token_count') { add('token_count', p); add('token_count.info', p.info); }
    }
    out = { kind: 'rollout', rows: rows.length, badLines, rowTypes: r.rowTypes, unknownRowTypes: r.unknownRowTypes, payloadTypes: r.payloadTypes, usageFields: r.usageFields,
      models: r.models, efforts: r.efforts, turnContexts: r.turnContexts, requests: r.requests.length, compactions: r.compactions, sumMatchesTotal: r.sumMatchesTotal,
      rowsWithoutTotal: r.rowsWithoutTotal, rowsWithoutLast: r.rowsWithoutLast, hookEvents: r.hookEvents, usageRecordsMatch: r.usageRecordsMatch, contextWindows: r.contextWindows,
      // the session's own account of what it was given; folder paths are left out (shapes only)
      session: r.session && { ...r.session, skillRoots: r.session.skillRoots.length } };
  } else {
    const s = readCodexStream(rows);
    for (const row of rows) { add(String(row.type), row); if (row.item && typeof row.item === 'object') add(`item:${row.item.type ?? row.item.item_type ?? '?'}`, row.item); }
    out = { kind: 'stream', rows: rows.length, badLines, eventTypes: s.eventTypes, unknownEventTypes: s.unknownEventTypes, itemTypes: s.itemTypes, unknownItemTypes: s.unknownItemTypes,
      usageFields: s.usageFields, turnsWithUsage: s.turns.length, evidence: s.evidence, compactionEvents: s.compactionEvents, hookEvents: s.hookEvents };
  }
  return { ...out, keys: Object.fromEntries(Object.entries(keys).map(([name, set]) => [name, [...set].sort()])) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const at = process.argv.indexOf('--inspect');
  if (at === -1 || !process.argv[at + 1]) { console.error('usage: codex-usage.mjs --inspect <stream-or-rollout.jsonl>'); process.exit(64); }
  console.log(JSON.stringify(inspectCodex(readFileSync(process.argv[at + 1], 'utf8')), null, 2));
}
