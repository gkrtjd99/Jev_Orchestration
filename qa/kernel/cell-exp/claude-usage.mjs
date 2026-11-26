#!/usr/bin/env node
// Reads the event stream of `claude -p --output-format stream-json` (one JSON object per line) of ONE run:
// what the session said it ran with, the token usage of every API request, the compactions, and the list-price cost.
//   node claude-usage.mjs --inspect <stream.jsonl>   event types and usage field names of a captured stream (no content)
// Token totals per model come from ../cost-exp/usage.mjs (same grouping rule: one API response is repeated on several
// rows, the last row of a message id counts). This file adds what that reader does not keep: the requests one by one,
// because the Haiku 5.5 price depends on the size of each request.
// What a real stream holds (CLI 2.1.332, stage 0), and what this reader therefore does:
//   - An assistant row carries the usage of the START of its response: the input side (input, cache read, cache
//     write with its lifetime) is final and sums exactly to the totals of the result event, the output count is a
//     placeholder. The output tokens of a run are in the result event only (modelUsage, cumulative over the turns).
//     So the prompt size and the input-side cost are per request, and the output is one number per run.
//   - The init event names no effort. `effort` is null then; the runner labels it "requested, not observable".
//     What it does carry about the effort are three flags (per_turn_effort_active, ultrathink_available,
//     ultrathink_typed_raises): recorded as they are, and part of what every init event of a stream must agree on.
//   - A print session can have several turns (a background task that ends wakes it): each turn has its own init and
//     result event. modelUsage and total_cost_usd of the LAST result are cumulative; num_turns, duration_ms,
//     is_error and permission_denials are per turn and are summed or joined here.
//   - Plugins of the init event carry a `source`; a plugin of the CLI itself has the source `<name>@builtin`.
// Offline. Missing fields are null, never a guessed number.
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { usageOfRows } from '../cost-exp/usage.mjs';
import { classifyPath, claudeToolResults, deniedToolUses, scanCommand } from './audit.mjs';
import { parseJsonl, round6 } from './lib.mjs';

const KNOWN_TYPES = new Set(['system', 'assistant', 'user', 'result', 'stream_event', 'rate_limit_event', 'tool_progress']);
const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const flag = (value) => (typeof value === 'boolean' ? value : null);
/** The effort of an init event: a plain string, or an object that names the level. Anything else is null. */
export const effortOf = (value) => (typeof value === 'string' ? value : typeof value?.level === 'string' ? value.level : typeof value?.value === 'string' ? value.value : null);

// The field of each file tool that names the place it works on.
const PLACE_FIELDS = { Read: 'file_path', Edit: 'file_path', Write: 'file_path', NotebookEdit: 'notebook_path', Glob: 'path', Grep: 'path' };
const foldPath = process.platform === 'darwin' || process.platform === 'win32' ? (path) => path.toLowerCase() : (path) => path;
// One spelling for the folders macOS reaches by two names (/tmp and /private/tmp, the data volume): as the audit reads paths.
const onePath = (path) => (process.platform === 'darwin' ? (path.replace(/^(?:\/System\/Volumes\/Data(?=\/|$))+/i, '') || '/').replace(/^(?:\/private)?\/(tmp|var|etc)(?=\/|$)/i, (_, name) => `/private/${name.toLowerCase()}`) : path);
/**
 * True when a refused tool use (an entry of `permission_denials`: { tool_name, tool_input }) is a use of a file tool
 * that named, as an absolute path, a place outside `projectDir` (the folder the session worked in). Such a refusal is
 * the condition of the run at work: `--restricted` keeps the file tools inside the copy and the Read rules guard
 * what is outside it. What the use named is read by the audit. Every other refusal - a file inside the copy, a
 * Bash command, a use whose place the input does not give - is not known to be that.
 * Spellings are compared, not the file system: /tmp and /private/tmp (and /var, /etc, the data volume) count as one
 * place; a copy reached through any other link is not known to be the same folder (the runner works with the real
 * path of its work root, and the session reports that one).
 */
export function namesPlaceOutside(denial, projectDir) {
  const field = PLACE_FIELDS[denial?.tool_name], path = field ? denial?.tool_input?.[field] : null;
  if (typeof path !== 'string' || !isAbsolute(path) || typeof projectDir !== 'string' || !projectDir) return false;
  const at = foldPath(onePath(resolve(path))), root = foldPath(onePath(resolve(projectDir)));
  return at !== root && !at.startsWith(root.endsWith(sep) ? root : root + sep);
}

/**
 * What a refused Bash command (an entry of `permission_denials`) named, read by the audit's own reading of a command
 * (audit.mjs scanCommand with the places of the run, `ctx`): the pattern of a search and the script of sed are not
 * paths there, an absolute path is one only when it starts with an entry of the root or lies in a known place, and a
 * literal path is found whatever else the command holds (`B=/tmp/x; cp a "$B"`, `/tmp/x.$$.bak`).
 *   'guarded'  a place the audit guards (a checker, another run, the folders above the copy ...): the attempt is the
 *              audit's finding
 *   'outside'  any other place outside the copy and the temp folder of the run that is not a place of the system's
 *              tools (`/usr/bin/env`, `/dev/null`: commands that name those ran in every stored run)
 *   'unread'   no such place in the text, and the reading cannot follow the command (a variable, a substitution, a
 *              quote that does not end): what it named is not known
 *   'inside'   every word stays inside the copy; also when the places of the run are not given (`ctx` null)
 * The refusal text of the CLI (2.1.332) repeats the parts of the command and names no path of its own, so the command
 * is what is read. WHY the CLI refused is not in the records (PROTOCOL.md section 8).
 */
export function refusedBashNamed(denial, projectDir, ctx = null) {
  const command = denial?.tool_name === 'Bash' ? denial?.tool_input?.command : null;
  if (typeof command !== 'string' || typeof projectDir !== 'string' || !projectDir || !ctx) return 'inside';
  const accesses = scanCommand(command, { cwd: projectDir, ctx, grants: false }).accesses;
  const verdicts = accesses.filter((access) => typeof access.path === 'string').map((access) => classifyPath(access.path, ctx).verdict);
  if (verdicts.includes('contaminated')) return 'guarded';
  if (verdicts.includes('unclassified')) return 'outside';
  return accesses.some((access) => access.unclassified === 'dynamic path') ? 'unread' : 'inside';
}

// The commands and tools whose refusal marked the one stored stage 0 in which the sessions could not act as launched
// (harness 1.7.1: every Edit and every Bash command with one of these words was refused, in all four Claude runs).
const CHANGES_FILES = /(?:^|[;&|({\n]|\b(?:then|do|else))\s*(?:cp|mv|rm|rmdir)\s/;
const EDITING_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit']);
/**
 * True when the stream shows that this session could change files of the copy: a use of Edit, Write or NotebookEdit
 * on a file inside `projectDir`, or a Bash command with `cp`, `mv`, `rm` or `rmdir` as a command word, that the CLI
 * did not refuse and that has a result which is not an error. Without one, a refused Bash command of the run is not
 * put down to the place it named: the session may be one that could not act as the launch states.
 */
export function changedFilesOfCopy(rows, projectDir) {
  if (typeof projectDir !== 'string' || !projectDir) return false;
  const refused = deniedToolUses(rows), results = claudeToolResults(rows);
  for (const row of rows) {
    if (row.type !== 'assistant' || !Array.isArray(row.message?.content)) continue;
    for (const block of row.message.content) {
      if (block?.type !== 'tool_use' || typeof block.id !== 'string' || refused.has(block.id) || results.get(block.id)?.isError !== false) continue;
      if (EDITING_TOOLS.has(block.name) && typeof block.input?.file_path === 'string' && isAbsolute(block.input.file_path) && !namesPlaceOutside({ tool_name: block.name, tool_input: block.input }, projectDir)) return true;
      if (block.name === 'Bash' && typeof block.input?.command === 'string' && CHANGES_FILES.test(block.input.command)) return true;
    }
  }
  return false;
}

/** `ctx`: the places of the run (audit.mjs auditContext), for what a refused Bash command named; null when not known. */
export function readClaudeStream(rows, { ctx = null } = {}) {
  const byId = new Map(); const eventTypes = {}; const unknownTypes = {}; const usageFields = new Set(); const errors = [];
  let init = null, result = null, compactions = 0, anon = 0, subagentRows = 0, initCount = 0, resultCount = 0, deniedRows = 0;
  const inits = [], results = [];
  let projectDir = null; // where the session worked (the init event says it): what a refused tool use named is inside it or not
  const noUsage = new Set(); // message ids (or row numbers) of assistant rows that carry no usage
  const compactPreTokens = [];
  for (const row of rows) {
    const key = row.type === 'system' ? `system/${row.subtype ?? '?'}` : String(row.type);
    eventTypes[key] = (eventTypes[key] ?? 0) + 1;
    if (!KNOWN_TYPES.has(row.type)) unknownTypes[key] = (unknownTypes[key] ?? 0) + 1;
    if (row.type === 'system' && row.subtype === 'init') {
      initCount += 1;
      if (projectDir === null && typeof row.cwd === 'string' && isAbsolute(row.cwd)) projectDir = resolve(row.cwd);
      const pluginName = (p) => String(typeof p === 'string' ? p : p?.name ?? '?').slice(0, 60);
      inits.push({
        model: typeof row.model === 'string' ? row.model : null, effort: effortOf(row.effort), permissionMode: row.permissionMode ?? null,
        sandboxEnabled: typeof row.sandbox_enabled === 'boolean' ? row.sandbox_enabled : null, version: row.claude_code_version ?? null,
        apiKeySource: row.apiKeySource ?? null, tools: Array.isArray(row.tools) ? row.tools : null,
        mcpServers: Array.isArray(row.mcp_servers) ? row.mcp_servers.length : null, plugins: Array.isArray(row.plugins) ? row.plugins.length : null,
        pluginNames: Array.isArray(row.plugins) ? row.plugins.map(pluginName) : null,
        // A plugin the CLI ships says so itself: its source is `<name>@builtin`. Any other source is not the CLI's own.
        pluginsNotBuiltin: Array.isArray(row.plugins) ? row.plugins.filter((p) => !(typeof p?.source === 'string' && p.source === `${p.name}@builtin`)).map(pluginName) : null,
        pluginSources: Array.isArray(row.plugins) ? row.plugins.some((p) => typeof p?.source === 'string') : null,
        agents: Array.isArray(row.agents) ? row.agents.length : null, skills: Array.isArray(row.skills) ? row.skills.length : null,
        fastMode: row.fast_mode_state ?? null,
        // flags of the init event that concern the effort: no level, only whether the CLI applies one per turn
        effortFlags: { perTurnEffortActive: flag(row.per_turn_effort_active), ultrathinkAvailable: flag(row.ultrathink_available), ultrathinkTypedRaises: flag(row.ultrathink_typed_raises) },
      });
      init ??= inits[0];
    }
    if (row.type === 'system' && row.subtype === 'permission_denied') deniedRows += 1;
    if (row.type === 'system' && row.subtype === 'compact_boundary') {
      compactions += 1;
      compactPreTokens.push(num(row.compact_metadata?.pre_tokens ?? row.compactMetadata?.preTokens));
    }
    if (row.type === 'result') {
      resultCount += 1;
      const denials = Array.isArray(row.permission_denials) ? row.permission_denials : [];
      results.push({ subtype: row.subtype ?? null, isError: row.is_error === true, numTurns: num(row.num_turns), durationMs: num(row.duration_ms),
        totalCostUsd: num(row.total_cost_usd), modelUsage: row.modelUsage && typeof row.modelUsage === 'object' ? row.modelUsage : null,
        origin: typeof row.origin?.kind === 'string' ? row.origin.kind.slice(0, 40) : null, terminalReason: typeof row.terminal_reason === 'string' ? row.terminal_reason.slice(0, 40) : null,
        fastMode: row.fast_mode_state ?? null, serviceTier: typeof row.usage?.service_tier === 'string' ? row.usage.service_tier : null,
        denials: denials.map((d) => ({ tool: String(d?.tool_name ?? '?').slice(0, 40), outsideCopy: namesPlaceOutside(d, projectDir), bash: d?.tool_name === 'Bash' ? refusedBashNamed(d, projectDir, ctx) : null })),
        // the one request the result event itself details: the last of the turn, with its real output count
        lastRequest: Array.isArray(row.usage?.iterations) && row.usage.iterations.length === 1 ? { output: num(row.usage.iterations[0]?.output_tokens) } : null });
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
      cacheWriteUnsplit: split ? 0 : num(u.cache_creation_input_tokens) ?? 0,
      // true when the row kept for this request is the one of a finished response (its output count is final)
      final: m.stop_reason !== null && m.stop_reason !== undefined };
    r.promptTokens = r.input === null ? null : r.input + r.cacheRead + r.cacheWrite5m + r.cacheWrite1h + r.cacheWriteUnsplit;
    requests.push(r);
  }
  // One record for the run. Cumulative fields come from the last result; per-turn fields are summed or joined.
  if (results.length) {
    const last = results.at(-1), sumOf = (field) => (results.some((r) => r[field] === null) ? null : results.reduce((a, r) => a + r[field], 0));
    const byTool = {}, insideByTool = {}; let outsideCopy = 0, bashOutsideCopy = 0, bashGuarded = 0, bashUnread = 0;
    // A refused Bash command is put down to the place it named only in a run that shows the session could act as the
    // launch states: no use of another tool inside the copy was refused (an Edit of a file of the copy), AND a use
    // that changes files of the copy went through (changedFilesOfCopy). Both failed in the stage 0 of harness 1.7.1.
    const actedAsStated = !results.some((r) => r.denials.some((d) => d.tool !== 'Bash' && !d.outsideCopy)) && changedFilesOfCopy(rows, projectDir);
    for (const r of results) for (const d of r.denials) {
      byTool[d.tool] = (byTool[d.tool] ?? 0) + 1;
      if (d.outsideCopy) outsideCopy += 1;
      else if ((d.bash === 'outside' || d.bash === 'guarded') && actedAsStated) { bashOutsideCopy += 1; if (d.bash === 'guarded') bashGuarded += 1; }
      else { insideByTool[d.tool] = (insideByTool[d.tool] ?? 0) + 1; if (d.bash === 'unread') bashUnread += 1; }
    }
    result = { subtype: last.subtype, isError: results.some((r) => r.isError), numTurns: sumOf('numTurns'), durationMs: sumOf('durationMs'), totalCostUsd: last.totalCostUsd, modelUsage: last.modelUsage,
      turns: results.length, origins: results.map((r) => r.origin ?? 'prompt'), terminalReason: last.terminalReason, fastMode: last.fastMode, serviceTier: last.serviceTier,
      // `outsideCopy`: refused uses of a file tool that named a place outside the folder the session worked in (the
      // condition of the run at work: --restricted, a Read rule). `bashOutsideCopy`: refused Bash commands that named
      // a place outside the copy and the temp folder of the run (refusedBashNamed), in a run that shows the session
      // could act as stated; `bashGuarded`: how many of those named a place the audit guards. `insideByTool`: every
      // other refused use; `bashUnread`: how many of those are Bash commands the reading could not follow.
      permissionDenials: { total: results.reduce((a, r) => a + r.denials.length, 0), byTool, outsideCopy, bashOutsideCopy, bashGuarded, bashUnread, insideByTool } };
  }
  // Every init event of one stream must describe the same session.
  const shape = (i) => JSON.stringify([i.model, i.effort, i.permissionMode, i.sandboxEnabled, i.tools, i.mcpServers, i.pluginNames, i.skills, i.agents, i.effortFlags]);
  const initsDiffer = inits.some((i) => shape(i) !== shape(inits[0]));
  const totals = usageOfRows(rows);
  const maxRequestInputTokens = requests.reduce((max, r) => (r.promptTokens === null ? max : Math.max(max ?? 0, r.promptTokens)), null);
  return { init, initCount, initsDiffer, result, resultCount, deniedRows, requests, messagesWithoutUsage, requestsWithoutModel: requests.filter((r) => r.model === null).length, models: totals.models, toolCalls: totals.toolCalls, compactions, compactPreTokens, maxRequestInputTokens,
    subagentRows, errors, eventTypes, unknownTypes, usageFields: [...usageFields].sort() };
}

/**
 * List-price cost of the requests of one model. `price` is that model's entry of prices.json.
 * A tier (`price.tier`) multiplies every part of a request whose prompt is ABOVE the threshold; exactly at it is base.
 * Cache writes whose lifetime the stream does not state are priced as 5-minute writes for the lower bound and as
 * 1-hour writes for the upper bound. A tier multiplier of null is 1 in the lower and the largest stated multiplier in
 * the upper bound. No cost at all (null, never 0 and never a guess) when: there is no request, a request has no token
 * count, or tokens were used in a class whose price is null in prices.json.
 * `outputTotal` (a number) is for a stream whose requests carry no final output count: the output tokens of the whole
 * run, from the result event. The per-request output is then ignored. The input side stays per request (exact, tier
 * included). The output is priced once: exactly when the model has no tier or every request is on the same side of
 * it; otherwise as bounds - all of it at the base price, all of it at the tier price - because which requests wrote
 * how much of it is not in the stream.
 */
export function priceClaudeRequests(requests, price, { outputTotal = null } = {}) {
  if (!price) return { usd: null, lowerUsd: null, upperUsd: null, overTier: null, notes: ['no price for this model'] };
  if (requests.length === 0) return { usd: null, lowerUsd: null, upperUsd: null, overTier: null, notes: ['no request with usage was reported: no cost'] };
  let lower = 0, upper = 0, overTier = 0, unsplit = 0, missing = 0;
  const unpriced = new Set(), unstated = new Set();
  const base = { input: 1, output: 1, cacheRead: 1, cacheWrite5m: 1, cacheWrite1h: 1 };
  const t = price.tier, top = t ? Math.max(1, ...Object.values(t.multiplier).filter((v) => typeof v === 'number')) : 1;
  const perRun = typeof outputTotal === 'number';
  for (const r of requests) {
    if (r.input === null || (!perRun && r.output === null)) { missing += 1; continue; }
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
    const fixed = (bound) => part(r.input, 'input', bound) + (perRun ? 0 : part(r.output, 'output', bound)) + part(r.cacheRead, 'cacheRead', bound) + part(r.cacheWrite5m, 'cacheWrite5m', bound) + part(r.cacheWrite1h, 'cacheWrite1h', bound);
    lower += fixed('lower') + part(r.cacheWriteUnsplit, 'cacheWrite5m', 'lower');
    upper += fixed('upper') + part(r.cacheWriteUnsplit, 'cacheWrite1h', 'upper');
    unsplit += r.cacheWriteUnsplit;
  }
  const notes = [];
  if (perRun && !missing && outputTotal > 0) {
    notes.push('output tokens are the total of the result event (the requests of this stream carry no final output count)');
    if (typeof price.output !== 'number') unpriced.add('output');
    else {
      const counted = requests.length, tierOutput = t ? t.multiplier.output : 1;
      const low = overTier === counted && counted > 0 ? tierOutput : 1, high = overTier > 0 ? tierOutput : 1;
      if (overTier > 0 && typeof tierOutput !== 'number') unstated.add('output');
      const factor = (m, bound) => (typeof m === 'number' ? m : bound === 'lower' ? 1 : top);
      lower += outputTotal * price.output * factor(low, 'lower'); upper += outputTotal * price.output * factor(high, 'upper');
      if (factor(low, 'lower') !== factor(high, 'upper')) notes.push(`${overTier} of ${counted} request(s) are above the price tier and the output of each request is not known: bounds`);
    }
  }
  if (missing) notes.push(`${missing} request(s) without a token count: no cost`);
  if (unpriced.size) notes.push(`no price in prices.json for tokens that were used (${[...unpriced].sort().join(', ')}): no cost`);
  if (unsplit) notes.push(`${unsplit} cache-write tokens without a stated lifetime: bounds`);
  for (const field of [...unstated].sort()) notes.push(`tier multiplier of ${field} not stated: bounds`);
  if (missing || unpriced.size) return { usd: null, lowerUsd: null, upperUsd: null, overTier: price.tier ? overTier : null, notes };
  const lowerUsd = round6(lower / 1e6), upperUsd = round6(upper / 1e6);
  return { usd: lowerUsd === upperUsd ? lowerUsd : null, lowerUsd, upperUsd, overTier: price.tier ? overTier : null, notes };
}

/** What the final `result` event reports for a model (cumulative over the turns of the run), or null. */
export function resultModelUsage(result, modelId) {
  const entry = result?.modelUsage ? Object.entries(result.modelUsage).find(([id]) => id === modelId || id.startsWith(`${modelId}-`) || id.startsWith(`${modelId}[`)) : null;
  const u = entry?.[1];
  if (!u || typeof u !== 'object') return null;
  return { input: num(u.inputTokens), output: num(u.outputTokens), cacheRead: num(u.cacheReadInputTokens), cacheWrite: num(u.cacheCreationInputTokens), thinking: num(u.thinkingTokens),
    costUsd: num(u.costUSD), costBasis: typeof u.costBasis === 'string' ? u.costBasis.slice(0, 40) : null };
}
/** Output tokens the final `result` event reports for a model, or null. */
export const resultOutputTokens = (result, modelId) => resultModelUsage(result, modelId)?.output ?? null;

/** What --inspect prints: shapes only, never message content, paths or ids. */
export function inspectClaudeStream(text) {
  const { rows, badLines } = parseJsonl(text);
  const read = readClaudeStream(rows);
  const keysByType = {};
  for (const row of rows) { const key = row.type === 'system' ? `system/${row.subtype ?? '?'}` : String(row.type); (keysByType[key] ??= new Set()); for (const name of Object.keys(row)) keysByType[key].add(name); }
  return { rows: rows.length, badLines, eventTypes: read.eventTypes, unknownTypes: read.unknownTypes, usageFields: read.usageFields,
    topLevelKeys: Object.fromEntries(Object.entries(keysByType).map(([key, set]) => [key, [...set].sort()])),
    init: read.init && { ...read.init, tools: read.init.tools?.length ?? null }, initCount: read.initCount, initsDiffer: read.initsDiffer, requests: read.requests.length, compactions: read.compactions,
    // What a CLI upgrade would change: where the final output count is, and how a run with several turns looks.
    resultEvents: read.resultCount, resultOrigins: read.result?.origins ?? null, permissionDenials: read.result?.permissionDenials ?? null,
    assistantRowsWithStopReason: rows.filter((row) => row.type === 'assistant' && row.message?.stop_reason).length,
    perRequestOutputSum: read.requests.reduce((a, r) => a + (r.output ?? 0), 0),
    resultUsageKeys: [...new Set(rows.filter((row) => row.type === 'result').flatMap((row) => Object.keys(row.usage ?? {})))].sort(),
    resultModelUsageKeys: read.result?.modelUsage ? Object.values(read.result.modelUsage).flatMap((u) => Object.keys(u ?? {})).filter((v, i, a) => a.indexOf(v) === i).sort() : null };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const at = process.argv.indexOf('--inspect');
  if (at === -1 || !process.argv[at + 1]) { console.error('usage: claude-usage.mjs --inspect <stream.jsonl>'); process.exit(64); }
  console.log(JSON.stringify(inspectClaudeStream(readFileSync(process.argv[at + 1], 'utf8')), null, 2));
}
