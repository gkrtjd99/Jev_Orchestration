#!/usr/bin/env node
// Reads the event stream of `claude -p --output-format stream-json` (one JSON object per line) of ONE run:
// what the session said it ran with, the token usage of every API request, the compactions, and the list-price cost.
//   node claude-usage.mjs --inspect <stream.jsonl>   event types and usage field names of a captured stream (no content)
// Token totals per model come from ../cost-exp/usage.mjs (same grouping rule: one API response is repeated on several
// rows, the last row of a message id counts). This file adds what that reader does not keep: the requests one by one,
// because the Haiku 5.5 price depends on the size of each request.
// Offline. Missing fields are null, never a guessed number.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { usageOfRows } from '../cost-exp/usage.mjs';
import { parseJsonl, round6 } from './lib.mjs';

const KNOWN_TYPES = new Set(['system', 'assistant', 'user', 'result', 'stream_event', 'rate_limit_event']);
const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
/** The effort of an init event: a plain string, or an object that names the level. Anything else is null. */
export const effortOf = (value) => (typeof value === 'string' ? value : typeof value?.level === 'string' ? value.level : typeof value?.value === 'string' ? value.value : null);

export function readClaudeStream(rows) {
  const byId = new Map(); const eventTypes = {}; const unknownTypes = {}; const usageFields = new Set(); const errors = [];
  let init = null, result = null, compactions = 0, anon = 0, subagentRows = 0, initCount = 0, resultCount = 0;
  const noUsage = new Set(); // message ids (or row numbers) of assistant rows that carry no usage
  const compactPreTokens = [];
  for (const row of rows) {
    const key = row.type === 'system' ? `system/${row.subtype ?? '?'}` : String(row.type);
    eventTypes[key] = (eventTypes[key] ?? 0) + 1;
    if (!KNOWN_TYPES.has(row.type)) unknownTypes[key] = (unknownTypes[key] ?? 0) + 1;
    if (row.type === 'system' && row.subtype === 'init') {
      initCount += 1;
      init ??= {
        model: typeof row.model === 'string' ? row.model : null, effort: effortOf(row.effort), permissionMode: row.permissionMode ?? null,
        sandboxEnabled: typeof row.sandbox_enabled === 'boolean' ? row.sandbox_enabled : null, version: row.claude_code_version ?? null,
        apiKeySource: row.apiKeySource ?? null, tools: Array.isArray(row.tools) ? row.tools : null,
        mcpServers: Array.isArray(row.mcp_servers) ? row.mcp_servers.length : null, plugins: Array.isArray(row.plugins) ? row.plugins.length : null,
        pluginNames: Array.isArray(row.plugins) ? row.plugins.map((p) => String(typeof p === 'string' ? p : p?.name ?? '?').slice(0, 60)) : null,
        agents: Array.isArray(row.agents) ? row.agents.length : null, skills: Array.isArray(row.skills) ? row.skills.length : null,
        fastMode: row.fast_mode_state ?? null,
      };
    }
    if (row.type === 'system' && row.subtype === 'compact_boundary') {
      compactions += 1;
      compactPreTokens.push(num(row.compact_metadata?.pre_tokens ?? row.compactMetadata?.preTokens));
    }
    if (row.type === 'result') {
      resultCount += 1;
      result = { subtype: row.subtype ?? null, isError: row.is_error === true, numTurns: num(row.num_turns), durationMs: num(row.duration_ms),
        totalCostUsd: num(row.total_cost_usd), modelUsage: row.modelUsage && typeof row.modelUsage === 'object' ? row.modelUsage : null };
      if (row.is_error === true && typeof row.result === 'string') errors.push(row.result.slice(0, 500));
    }
    if (row.type === 'assistant' && row.message) {
      if (row.parent_tool_use_id) subagentRows += 1;
      if (typeof row.error === 'string') errors.push(row.error.slice(0, 500));
      if (row.message.usage && typeof row.message.usage === 'object') { for (const name of Object.keys(row.message.usage)) usageFields.add(name); byId.set(row.message.id ?? `anon-${anon++}`, row.message); }
      else if (row.message.model !== '<synthetic>') noUsage.add(row.message.id ?? `row-${noUsage.size}`);
    }
  }
  // A message whose usage never arrived on any of its rows is a request the cost cannot include.
  const messagesWithoutUsage = [...noUsage].filter((id) => !byId.has(id)).length;
  const requests = [];
  for (const [id, m] of byId) {
    if (m.model === '<synthetic>') continue;
    const u = m.usage, c = u.cache_creation;
    const split = c && (c.ephemeral_5m_input_tokens !== undefined || c.ephemeral_1h_input_tokens !== undefined);
    const r = { id, model: m.model ?? null, input: num(u.input_tokens), output: num(u.output_tokens), cacheRead: num(u.cache_read_input_tokens) ?? 0,
      cacheWrite5m: split ? c.ephemeral_5m_input_tokens ?? 0 : 0, cacheWrite1h: split ? c.ephemeral_1h_input_tokens ?? 0 : 0,
      cacheWriteUnsplit: split ? 0 : num(u.cache_creation_input_tokens) ?? 0 };
    r.promptTokens = r.input === null ? null : r.input + r.cacheRead + r.cacheWrite5m + r.cacheWrite1h + r.cacheWriteUnsplit;
    requests.push(r);
  }
  const totals = usageOfRows(rows);
  const maxRequestInputTokens = requests.reduce((max, r) => (r.promptTokens === null ? max : Math.max(max ?? 0, r.promptTokens)), null);
  return { init, initCount, result, resultCount, requests, messagesWithoutUsage, requestsWithoutModel: requests.filter((r) => r.model === null).length, models: totals.models, toolCalls: totals.toolCalls, compactions, compactPreTokens, maxRequestInputTokens,
    subagentRows, errors, eventTypes, unknownTypes, usageFields: [...usageFields].sort() };
}

/**
 * List-price cost of the requests of one model. `price` is that model's entry of prices.json.
 * A tier (`price.tier`) multiplies every part of a request whose prompt is ABOVE the threshold; exactly at it is base.
 * Cache writes whose lifetime the stream does not state are priced as 5-minute writes for the lower bound and as
 * 1-hour writes for the upper bound. A tier multiplier of null is 1 in the lower and the largest stated multiplier in
 * the upper bound. No cost at all (null, never 0 and never a guess) when: there is no request, a request has no token
 * count, or tokens were used in a class whose price is null in prices.json.
 */
export function priceClaudeRequests(requests, price) {
  if (!price) return { usd: null, lowerUsd: null, upperUsd: null, overTier: null, notes: ['no price for this model'] };
  if (requests.length === 0) return { usd: null, lowerUsd: null, upperUsd: null, overTier: null, notes: ['no request with usage was reported: no cost'] };
  let lower = 0, upper = 0, overTier = 0, unsplit = 0, missing = 0;
  const unpriced = new Set(), unstated = new Set();
  const base = { input: 1, output: 1, cacheRead: 1, cacheWrite5m: 1, cacheWrite1h: 1 };
  const t = price.tier, top = t ? Math.max(1, ...Object.values(t.multiplier).filter((v) => typeof v === 'number')) : 1;
  for (const r of requests) {
    if (r.input === null || r.output === null) { missing += 1; continue; }
    const over = t ? r.promptTokens > t.above : false;
    if (over) overTier += 1;
    // tokens x price x multiplier of one class. A class with tokens and no price is recorded, never priced as 0.
    // A tier multiplier of null is 1 in the lower bound and the largest stated multiplier in the upper bound.
    const part = (tokens, field, bound) => {
      if (!tokens) return 0;
      if (typeof price[field] !== 'number') { unpriced.add(field); return 0; }
      const stated = over ? t.multiplier[field] : 1;
      if (typeof stated !== 'number') unstated.add(field);
      return tokens * price[field] * (typeof stated === 'number' ? stated : bound === 'lower' ? 1 : top);
    };
    const fixed = (bound) => part(r.input, 'input', bound) + part(r.output, 'output', bound) + part(r.cacheRead, 'cacheRead', bound) + part(r.cacheWrite5m, 'cacheWrite5m', bound) + part(r.cacheWrite1h, 'cacheWrite1h', bound);
    lower += fixed('lower') + part(r.cacheWriteUnsplit, 'cacheWrite5m', 'lower');
    upper += fixed('upper') + part(r.cacheWriteUnsplit, 'cacheWrite1h', 'upper');
    unsplit += r.cacheWriteUnsplit;
  }
  const notes = [];
  if (missing) notes.push(`${missing} request(s) without a token count: no cost`);
  if (unpriced.size) notes.push(`no price in prices.json for tokens that were used (${[...unpriced].sort().join(', ')}): no cost`);
  if (unsplit) notes.push(`${unsplit} cache-write tokens without a stated lifetime: bounds`);
  for (const field of [...unstated].sort()) notes.push(`tier multiplier of ${field} not stated: bounds`);
  if (missing || unpriced.size) return { usd: null, lowerUsd: null, upperUsd: null, overTier: price.tier ? overTier : null, notes };
  const lowerUsd = round6(lower / 1e6), upperUsd = round6(upper / 1e6);
  return { usd: lowerUsd === upperUsd ? lowerUsd : null, lowerUsd, upperUsd, overTier: price.tier ? overTier : null, notes };
}

/** Output tokens the final `result` event reports for a model, or null. Used to cross-check the per-request sum. */
export function resultOutputTokens(result, modelId) {
  const entry = result?.modelUsage ? Object.entries(result.modelUsage).find(([id]) => id === modelId || id.startsWith(`${modelId}-`) || id.startsWith(`${modelId}[`)) : null;
  return num(entry?.[1]?.outputTokens);
}

/** What --inspect prints: shapes only, never message content, paths or ids. */
export function inspectClaudeStream(text) {
  const { rows, badLines } = parseJsonl(text);
  const read = readClaudeStream(rows);
  const keysByType = {};
  for (const row of rows) { const key = row.type === 'system' ? `system/${row.subtype ?? '?'}` : String(row.type); (keysByType[key] ??= new Set()); for (const name of Object.keys(row)) keysByType[key].add(name); }
  return { rows: rows.length, badLines, eventTypes: read.eventTypes, unknownTypes: read.unknownTypes, usageFields: read.usageFields,
    topLevelKeys: Object.fromEntries(Object.entries(keysByType).map(([key, set]) => [key, [...set].sort()])),
    init: read.init && { ...read.init, tools: read.init.tools?.length ?? null }, requests: read.requests.length, compactions: read.compactions,
    resultModelUsageKeys: read.result?.modelUsage ? Object.values(read.result.modelUsage).flatMap((u) => Object.keys(u ?? {})).filter((v, i, a) => a.indexOf(v) === i).sort() : null };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const at = process.argv.indexOf('--inspect');
  if (at === -1 || !process.argv[at + 1]) { console.error('usage: claude-usage.mjs --inspect <stream.jsonl>'); process.exit(64); }
  console.log(JSON.stringify(inspectClaudeStream(readFileSync(process.argv[at + 1], 'utf8')), null, 2));
}
