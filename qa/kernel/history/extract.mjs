#!/usr/bin/env node
// Reads the Claude Code and Codex session records on this machine and writes one row per delegation:
// what was asked, which model and effort really ran it, what it cost, what it reported, and what happened
// afterwards. Local only: nothing is sent anywhere, and the output holds task and report text, so it is
// written outside the repository with owner-only permissions.
//
//   node qa/kernel/history/extract.mjs --out <private-dir> [--claude <dir>] [--codex <dir>] [--no-text]
//
// The "afterwards" fields are signals, not labels. `signal` is a rough reading of them:
//   failed   the agent did not complete, or the same job was handed out again
//   redone   Main later changed a file the worker had changed, or sent the worker a follow-up
//   clean    none of the above was seen
// A report that was wrong without anyone noticing in the session is 'clean' here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const opt = (name, fallback = null) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
const out = opt('--out');
if (!out) { console.error('usage: extract.mjs --out <private-dir> [--claude <dir>] [--codex <dir>] [--no-text]'); process.exit(2); }
const claudeDir = opt('--claude', path.join(os.homedir(), '.claude', 'projects'));
const codexDir = opt('--codex', path.join(os.homedir(), '.codex', 'sessions'));
const keepText = !args.includes('--no-text');

const sha = text => crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 16);
const lines = file => { try { return fs.readFileSync(file, 'utf8').split('\n'); } catch { return []; } };
const rowsOf = file => lines(file).map(l => { if (!l) return null; try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const list = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const time = r => { const t = Date.parse(r?.timestamp ?? ''); return Number.isFinite(t) ? t : null; };
const blocks = r => Array.isArray(r?.message?.content) ? r.message.content.filter(c => c && typeof c === 'object') : [];
const textOf = content => typeof content === 'string' ? content
  : Array.isArray(content) ? content.map(c => typeof c === 'string' ? c : c?.type === 'text' ? c.text : '').join('\n') : '';
const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const tag = (text, name) => { const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text); return m ? m[1] : null; };
const WRITES = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit']);
const words = s => new Set(String(s).toLowerCase().split(/[^\p{L}\p{N}_./-]+/u).filter(w => w.length > 2));
function overlap(a, b) { // share of the smaller word set found in the other
  const A = words(a), B = words(b); if (!A.size || !B.size) return 0;
  const [small, large] = A.size <= B.size ? [A, B] : [B, A];
  let hit = 0; for (const w of small) if (large.has(w)) hit++;
  return hit / small.size;
}

/** What one worker transcript shows: the model and effort that ran, tokens, time, tools, files it changed. */
function workerOf(file) {
  const rows = rowsOf(file); if (!rows.length) return null;
  const seen = new Set(); const models = new Set(); const efforts = new Set(); const files = new Set();
  let outputTokens = 0, inputTokens = 0, cacheRead = 0, cacheWrite = 0, toolUses = 0, first = null, last = null;
  for (const r of rows) {
    const t = time(r); if (t !== null) { first = first === null ? t : Math.min(first, t); last = last === null ? t : Math.max(last, t); }
    if (typeof r.effort === 'string') efforts.add(r.effort);
    if (r.type !== 'assistant') continue;
    const m = r.message ?? {};
    if (typeof m.model === 'string' && m.model !== '<synthetic>') models.add(m.model);
    for (const c of blocks(r)) if (c.type === 'tool_use') { toolUses++; if (WRITES.has(c.name) && typeof c.input?.file_path === 'string') files.add(c.input.file_path); }
    if (m.id && !seen.has(m.id) && m.usage) { // one usage per API message, however many rows it was split into
      seen.add(m.id);
      outputTokens += m.usage.output_tokens ?? 0; inputTokens += m.usage.input_tokens ?? 0;
      cacheRead += m.usage.cache_read_input_tokens ?? 0; cacheWrite += m.usage.cache_creation_input_tokens ?? 0;
    }
  }
  return { models: [...models], efforts: [...efforts], outputTokens, inputTokens, cacheRead, cacheWrite, toolUses,
    durationMs: first !== null && last !== null ? last - first : null, files: [...files] };
}

function claudeSession(file, projectKey) {
  const rows = rowsOf(file); if (!rows.length) return [];
  const session = path.basename(file, '.jsonl');
  const subDir = path.join(path.dirname(file), session, 'subagents');
  const calls = []; const byId = new Map(); const byAgent = new Map();
  const mainWrites = []; const followUps = [];
  rows.forEach((r, index) => {
    if (r.isSidechain) return;
    if (r.type === 'assistant') for (const c of blocks(r)) {
      if (c.type !== 'tool_use') continue;
      if (c.name === 'Agent' || c.name === 'Task') {
        const call = { index, id: c.id, time: time(r), mainModel: r.message?.model ?? null, description: c.input?.description ?? '',
          prompt: c.input?.prompt ?? '', requestedType: c.input?.subagent_type ?? null, requestedModel: c.input?.model ?? null,
          agentId: null, resolvedModel: null, status: null, report: null, reportIndex: null };
        calls.push(call); byId.set(c.id, call);
      } else if (WRITES.has(c.name) && typeof c.input?.file_path === 'string') mainWrites.push({ index, file: c.input.file_path });
      else if (c.name === 'SendMessage' && typeof c.input?.to === 'string') followUps.push({ index, to: c.input.to });
    }
    if (r.type !== 'user') return;
    const content = r.message?.content;
    for (const c of Array.isArray(content) ? content : []) if (c?.type === 'tool_result' && byId.has(c.tool_use_id)) {
      const call = byId.get(c.tool_use_id); const meta = typeof r.toolUseResult === 'object' && r.toolUseResult ? r.toolUseResult : {};
      call.agentId = meta.agentId ?? null; call.resolvedModel = meta.resolvedModel ?? null;
      if (call.agentId) byAgent.set(call.agentId, call);
      if (meta.isAsync !== true) { // the report came back as the tool result itself
        call.status = c.is_error ? 'error' : (meta.status ?? 'completed');
        call.report = typeof meta.handbackReport === 'string' ? meta.handbackReport : textOf(meta.content ?? c.content); call.reportIndex = index;
      }
    }
    const text = textOf(content);
    if (text.includes('<task-notification>')) for (const part of text.split('<task-notification>').slice(1)) {
      const call = byId.get(tag(part, 'tool-use-id')) ?? byAgent.get(tag(part, 'task-id'));
      if (!call || call.report !== null) continue;
      call.status = tag(part, 'status'); const result = tag(part, 'result');
      call.report = result === null ? '' : unescape(result); call.reportIndex = index;
    }
  });
  return calls.map((call, n) => {
    const worker = call.agentId ? workerOf(path.join(subDir, `agent-${call.agentId}.jsonl`)) : null;
    const after = call.reportIndex ?? call.index;
    // Handed out again only counts after this report came back: workers launched side by side with similar prompts are not retries.
    const again = call.reportIndex === null ? null : calls.slice(n + 1).find(c => c.index > call.reportIndex
      && (c.description && c.description === call.description || overlap(c.prompt, call.prompt) >= 0.85));
    const touched = worker ? worker.files.filter(f => mainWrites.some(w => w.index > after && w.file === f)) : [];
    const followedUp = call.agentId ? followUps.some(m => m.index > after && m.to === call.agentId) : false;
    const completed = call.status === 'completed';
    const signal = call.status === null ? 'no_report' : !completed || again ? 'failed' : touched.length || followedUp ? 'redone' : 'clean';
    return { runtime: 'claude', project: sha(projectKey), session: sha(session), time: call.time, mainModel: call.mainModel,
      requestedType: call.requestedType, requestedModel: call.requestedModel, resolvedModel: call.resolvedModel,
      model: worker?.models.length === 1 ? worker.models[0] : null, effort: worker?.efforts.length === 1 ? worker.efforts[0] : null,
      outputTokens: worker?.outputTokens ?? null, inputTokens: worker?.inputTokens ?? null, cacheRead: worker?.cacheRead ?? null,
      cacheWrite: worker?.cacheWrite ?? null, toolUses: worker?.toolUses ?? null, durationMs: worker?.durationMs ?? null,
      filesChanged: worker?.files.length ?? null, promptChars: call.prompt.length, reportChars: call.report?.length ?? null,
      status: call.status, handedOutAgain: !!again, mainChangedSameFiles: touched.length, followedUp, signal,
      taskHash: sha(call.prompt), ...(keepText ? { description: call.description, task: call.prompt, report: call.report } : {}) };
  });
}

function codexSession(file) {
  let model = null, effort = null, turns = 0, first = null, last = null, outputTokens = null;
  for (const r of rowsOf(file)) {
    const t = time(r); if (t !== null) { first ??= t; last = t; }
    const p = r.payload ?? {};
    if (r.type === 'turn_context') { turns++; model ??= p.model ?? null; effort ??= p.effort ?? p.reasoning_effort ?? null; }
    const usage = p.info?.total_token_usage ?? p.total_token_usage;
    if (usage && typeof usage.output_tokens === 'number') outputTokens = usage.output_tokens;
  }
  return { runtime: 'codex', session: sha(path.basename(file)), time: first, model, effort, turns, outputTokens,
    durationMs: first !== null && last !== null ? last - first : null };
}
function walk(dir, found = []) {
  for (const e of list(dir)) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, found); else if (e.name.endsWith('.jsonl')) found.push(p); }
  return found;
}

const delegations = [];
for (const project of list(claudeDir)) if (project.isDirectory())
  for (const e of list(path.join(claudeDir, project.name))) if (e.isFile() && e.name.endsWith('.jsonl'))
    delegations.push(...claudeSession(path.join(claudeDir, project.name, e.name), project.name));
const codex = walk(codexDir).map(codexSession);

fs.mkdirSync(out, { recursive: true, mode: 0o700 }); fs.chmodSync(out, 0o700);
const write = (name, rows) => fs.writeFileSync(path.join(out, name), rows.map(r => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''), { mode: 0o600 });
write('delegations.jsonl', delegations); write('codex-sessions.jsonl', codex);

// Summary: counts only, no task or report text.
const median = xs => { const s = xs.filter(x => typeof x === 'number').sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const groups = {};
for (const d of delegations) {
  const key = `${d.model ?? d.resolvedModel ?? 'unknown'} / ${d.effort ?? 'unknown'}`;
  const g = groups[key] ??= { n: 0, clean: 0, redone: 0, failed: 0, no_report: 0, out: [], ms: [] };
  g.n++; g[d.signal]++; g.out.push(d.outputTokens); g.ms.push(d.durationMs);
}
const summary = { delegations: delegations.length, withWorkerRecord: delegations.filter(d => d.outputTokens !== null).length,
  withReport: delegations.filter(d => d.status !== null).length,
  byModelEffort: Object.fromEntries(Object.entries(groups).sort((a, b) => b[1].n - a[1].n).map(([k, g]) => [k,
    { n: g.n, clean: g.clean, redone: g.redone, failed: g.failed, noReport: g.no_report, medianOutputTokens: median(g.out), medianSeconds: median(g.ms) === null ? null : Math.round(median(g.ms) / 1000) }])),
  codexSessions: codex.length, codexByModelEffort: codex.reduce((a, c) => { const k = `${c.model ?? 'unknown'} / ${c.effort ?? 'unknown'}`; a[k] = (a[k] ?? 0) + 1; return a; }, {}) };
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 });
console.log(JSON.stringify(summary, null, 2));
