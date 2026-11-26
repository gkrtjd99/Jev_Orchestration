#!/usr/bin/env node
// Runs ONE (cell, task) of the cell experiment (PROTOCOL.md): a fresh copy of the project template in a neutral
// place, one CLI session with the model and the effort pinned on the command line, then - after every process of
// the solver is gone - the checker on a read-only snapshot, the answer-leak audit, one result file and one ledger line.
//   node run-cell.mjs --cell <id> --task <id> --work <dir outside any git repository> --results <dir>
//        [--rep 1] [--attempt 1] [--smoke] [--timeout-minutes <n, with --smoke only>] [--claude-bin <file>]
//        [--codex-bin <file>] [--codex-ephemeral] [--private-tasks <dir outside the repository>]
//        [--rerun-uncounted] [--dry-run]
// An attempt after the first is started only when every earlier attempt of the same (cell, task, replicate) in the
// ledger is an infrastructure failure (PROTOCOL.md S1, S2). --rerun-uncounted also allows it after a misconfigured
// or contaminated attempt (S5: a deviation, marked in the ledger line). A counted run is never run again.
// On disk (lib.mjs):
//   <work>/ws/<random>/<project name>/   the copy the solver works in. The path names no task, cell or repository.
//                                        It holds the template and nothing else, and is removed after the run.
//   <work>/records/(runs|smoke)/<cell>/<task>/rep<k>/attempt<n>/
//     launch.json   what was started (written BEFORE the start)   stream.jsonl  the CLI's stdout (raw event stream)
//     stderr.txt    the CLI's stderr                              rollout.jsonl the Codex session file, when there is one
//     snapshot/     read-only copy of the project, taken after the solver exited: what the checker scored
//     check.json    the checker's output       audit.json  the answer-leak audit
//     result.json   the full record of the attempt (no paths, no session ids, no prompt)
//   <results>/ledger.jsonl   one appended line per attempt: what report.mjs reads
// A run is never started with a flag or a configuration value that switches permission checks, approvals or the
// sandbox off (lib.mjs cliProblem; checked when cells.json is loaded and again on every command line built here),
// and the binaries are started directly (no shell, so no shell alias can add such a flag).
// Status of an attempt (lib.mjs STATUSES): passed | failed | timeout are counted; misconfigured (another model or
// effort ran, user-level customisation was in the session, or the output does not show which model ran),
// contaminated, needs-review and infrastructure-failure never are.
// The verdict comes from the checker process only. Nothing the solver printed is read as a result.
// The runner itself makes no network call and reads no key or auth file.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { accessSync, chmodSync, constants, copyFileSync, cpSync, existsSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { sep } from 'node:path';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HARNESS_VERSION, LEDGER_FILE, UNSAFE_ARGUMENT, appendLedger, attemptDir, benchmarkFingerprint, buildPrompt, cellInfo, childEnv, cliProblem, copiesRoot, copyTemplate, enclosingGitRepo, here, isInside, loadCells, loadTaskSet,
  parseArgs, parseJsonl, readAttempts, readJson, readLedger, recordsRoot, repositoryRoots, revealingPathPart, scrub, sha256, treeHash } from './lib.mjs';
import { auditContext, auditRun, auditSymlinks } from './audit.mjs';
import { priceClaudeRequests, readClaudeStream, resultOutputTokens } from './claude-usage.mjs';
import { codexUsage, priceCodexUnits, readCodexRollout, readCodexStream, readStderrEvidence } from './codex-usage.mjs';

/** Flags that must never appear in a launch. Checked on every argv this file builds. */
export const FORBIDDEN_FLAGS = Object.freeze(['--dangerously-skip-permissions', '--allow-dangerously-skip-permissions', '--dangerously-bypass-approvals-and-sandbox', '--dangerously-bypass-hook-trust']);
const PROMPT = Symbol('prompt'), PROJECT = Symbol('project');

/**
 * The command line of one run. Returns { bin, argv, recorded }: `argv` is what is executed, `recorded` is the same
 * list with the prompt replaced by its hash and every local path by a placeholder (that form goes into files).
 * `deny` is [{ category, path }]: what the solver must not read (the repository with the task set and the checker,
 * a private task set, the records of the runs, the session records of the CLIs).
 *   claude  --restricted confines the file tools to the project copy; the Bash sandbox and the permission rules get
 *           the deny list through --settings.
 *   codex   `exec` has no option that limits reads (workspace-write limits writes). `cli.codex.extraConfig` is a
 *           list of `-c` overrides, empty by default; `{{DENY_READ}}` in one stands for the deny list as a TOML array.
 */
export function buildLaunch({ cells, cell, prompt, projectDir, deny = [], codexEphemeral = false }) {
  const unsafe = cliProblem(cells.cli);
  if (unsafe) throw new Error(`refusing to build a command line: ${unsafe}`);
  const tokens = String(cells.run.autoCompactTokens);
  const tagged = (category) => `<${category}>`;
  let parts;
  if (cell.cli === 'claude') {
    const c = cells.cli.claude;
    const settings = (pathOf) => {
      const out = {};
      if (c.bash === 'sandbox') out.sandbox = { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, ...(c.denyRead && deny.length ? { filesystem: { denyRead: deny.map(pathOf) } } : {}) };
      if (c.denyRead && deny.length) out.permissions = { deny: deny.map((entry) => `Read(/${pathOf(entry)}/**)`) };
      return JSON.stringify(out);
    };
    const preApproved = c.tools.filter((tool) => tool !== 'Bash' || c.bash === 'allow');
    parts = ['-p', PROMPT, '--output-format', 'stream-json', '--verbose', '--model', cell.modelId, '--effort', cell.effort, '--autocompact', tokens,
      ...(c.restricted ? ['--restricted'] : []), '--safe-mode', '--setting-sources', c.settingSources, '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
      '--settings', { real: settings((entry) => entry.path), shown: settings((entry) => tagged(entry.category)) }, '--permission-mode', c.permissionMode, '--permission-prompts', 'none',
      '--tools', c.tools.join(','), '--allowedTools', preApproved.join(',')];
  } else {
    const c = cells.cli.codex;
    const toml = `[${deny.map((entry) => JSON.stringify(entry.path)).join(', ')}]`, shown = `[${deny.map((entry) => JSON.stringify(tagged(entry.category))).join(', ')}]`;
    const extra = (c.extraConfig ?? []).flatMap((override) => ['-c', { real: override.split('{{DENY_READ}}').join(toml), shown: override.split('{{DENY_READ}}').join(shown) }]);
    parts = ['exec', '--json', '-m', cell.modelId, '-c', `model_reasoning_effort="${cell.effort}"`, '-c', `model_auto_compact_token_limit=${tokens}`,
      '-c', `approval_policy="${c.approvalPolicy}"`, ...extra, '-s', c.sandbox, '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
      ...(codexEphemeral || c.session === 'ephemeral' ? ['--ephemeral'] : []), '-C', PROJECT, PROMPT];
  }
  const argv = parts.map((part) => (part === PROMPT ? prompt : part === PROJECT ? projectDir : typeof part === 'object' ? part.real : part));
  const recorded = parts.map((part) => (part === PROMPT ? `<prompt sha256:${sha256(prompt)}>` : part === PROJECT ? '<project>' : typeof part === 'object' ? part.shown : part));
  for (const flag of FORBIDDEN_FLAGS) if (argv.some((arg, i) => parts[i] !== PROMPT && (arg === flag || arg.startsWith(`${flag}=`)))) throw new Error(`refusing to build a command line with ${flag}`);
  // Every plain argument (not the prompt, not a path, not the settings or overrides checked above) but the one fixed approval setting.
  const fixedApproval = `approval_policy="${cells.cli.codex.approvalPolicy}"`;
  for (const part of parts) if (typeof part === 'string' && part !== fixedApproval && UNSAFE_ARGUMENT.test(part)) throw new Error('refusing to build a command line with an argument that switches permission checks, approvals or the sandbox');
  return { bin: cell.cli, argv, recorded };
}

/** The first executable file called `name` on PATH, or null. A shell alias is not a file and is never found. */
export function findOnPath(name, pathValue = process.env.PATH ?? '') {
  for (const dir of pathValue.split(delimiter)) {
    if (!dir) continue;
    const file = join(dir, name);
    try { accessSync(file, constants.X_OK); return file; } catch { /* next */ }
  }
  return null;
}

/** How far the per-request output tokens of a Claude stream may be from the total of its result event before the cost is withheld (a share of that total). */
export const OUTPUT_GAP_TOLERANCE = 0.01;
const sameModel = (requested, observed, cli) => observed === requested || (cli === 'claude' && new RegExp(`^${requested.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:-\\d{8}|\\[[^\\]]*\\])$`).test(observed));

/**
 * Compares what the captured output says with what was requested.
 * { model: { requested, observed, sources, ok }, effort: { ... }, problems, warnings, verified, mismatch }
 *   ok true = every observed value is the requested one, false = at least one is not, null = nothing observed.
 */
export function verifyRun({ cells, cell, claude = null, codex = null }) {
  const problems = [], warnings = [];
  const models = [], efforts = [];
  const add = (list, values, source) => { for (const value of values) if (value !== null && value !== undefined) list.push({ value, source }); };
  if (cell.cli === 'claude') {
    const c = cells.cli.claude, init = claude.init;
    add(models, [init?.model], 'init event');
    add(models, [...new Set(claude.requests.map((r) => r.model))], 'assistant messages');
    add(efforts, [init?.effort], 'init event');
    if (claude.initCount > 1) warnings.push(`${claude.initCount} init events in one stream`);
    if (claude.subagentRows > 0) problems.push('sub-agent messages in the stream: usage of another context is not counted');
    if (c.bash === 'sandbox' && init?.sandboxEnabled === false) problems.push('the sandbox was requested and the session reports it is off');
    if (c.bash === 'sandbox' && init && init.sandboxEnabled === null) warnings.push('the session does not say whether the sandbox is on');
    if (init?.permissionMode && init.permissionMode !== c.permissionMode) problems.push(`permission mode ${init.permissionMode}, requested ${c.permissionMode}`);
    // What the flags are meant to keep out. A session that reports any of it did not run under the stated conditions.
    const extraTools = (init?.tools ?? []).filter((tool) => !c.tools.includes(tool));
    if (extraTools.length) problems.push(`tools beyond the requested set: ${extraTools.map((tool) => String(tool).slice(0, 40)).slice(0, 12).join(', ')}`);
    if (init?.mcpServers) problems.push(`${init.mcpServers} MCP server(s) in the session`);
    // --safe-mode keeps the plugins built into the CLI ('claude --help'); they are declared in cells.json. Any other plugin is user-level.
    const builtin = c.builtinPlugins ?? [], pluginNames = init?.pluginNames ?? null;
    const extraPlugins = pluginNames ? pluginNames.filter((name) => !builtin.includes(name)) : [];
    if (extraPlugins.length) problems.push(`plugin(s) beyond the declared built-in set: ${extraPlugins.slice(0, 12).join(', ')}`);
    else if (init?.plugins && !pluginNames) problems.push(`${init.plugins} plugin(s) in the session`);
    else if (init?.plugins) warnings.push(`${init.plugins} built-in plugin(s) in the session`);
    if (init?.skills) problems.push(`${init.skills} skill(s) in the session`);
    // Agent definitions cannot be started without the sub-agent tool (not in the tool list); a sub-agent message is a problem above.
    if (init?.agents) warnings.push(`${init.agents} agent definition(s) listed by the session`);
    if (init?.fastMode && init.fastMode !== 'off') warnings.push(`fast mode state: ${init.fastMode}`);
  } else {
    if (codex.rollout) { add(models, codex.rollout.models, 'rollout turn_context'); add(efforts, codex.rollout.efforts, 'rollout turn_context'); }
    add(models, codex.stream.evidence.models, 'event stream'); add(efforts, codex.stream.evidence.efforts, 'event stream');
    add(models, codex.stderr.models, 'stderr summary'); add(efforts, codex.stderr.efforts, 'stderr summary');
    const reroutes = codex.stream.reroutes + (codex.rollout?.reroutes ?? 0) + codex.stderr.reroutes;
    if (reroutes > 0) problems.push('the session reports a model reroute');
    if (codex.homeCustomisation?.length) problems.push(`user-level customisation in the Codex home (${codex.homeCustomisation.join(', ')}): no option of codex exec is known to keep it out`);
    const hooks = codex.stream.hookEvents + (codex.rollout?.hookEvents ?? 0);
    if (hooks > 0) problems.push('the session reports hook events');
    if (Object.keys(codex.stream.unknownEventTypes).length) warnings.push(`unknown event types: ${Object.keys(codex.stream.unknownEventTypes).join(', ')}`);
  }
  const judge = (requested, list, same) => ({ requested, observed: [...new Set(list.map((e) => e.value))], sources: [...new Set(list.map((e) => e.source))],
    ok: list.length === 0 ? null : list.every((e) => same(e.value)) });
  const model = judge(cell.modelId, models, (value) => sameModel(cell.modelId, value, cell.cli));
  const effort = judge(cell.effort, efforts, (value) => value === cell.effort);
  return { model, effort, problems, warnings, verified: model.ok === true && effort.ok === true && problems.length === 0, mismatch: model.ok === false || effort.ok === false || problems.length > 0 };
}

// Patterns of the CLI's own error texts. `not_entitled` is read from the CLI's error events only (never from
// stderr, where a tool's output could say "does not exist"); a bare number or the bare word "network" is no reason.
const FAILURE_KINDS = [
  ['not_entitled', /model_not_found|model[^\n]{0,80}does not exist|does not have access to (?:the )?model|model[^\n]{0,80}not (?:available|supported|enabled|allowed) (?:for|on|with|in) (?:your|this) (?:account|plan|organization|workspace)|not entitled|no access to (?:the )?model|access_program_not_enabled|invalid model|unknown model/i, false],
  ['auth', /(?:status|error|code|http)[^\n\d]{0,12}(?:401|403)\b|\b(?:401|403)\b[^\n]{0,24}(?:unauthori[sz]ed|forbidden)|unauthori[sz]ed|authentication[ _](?:error|failed|required)|not logged in|log ?in required|please (?:run|log)[^\n]{0,40}login|invalid (?:api|x-api)[ -]?key|token (?:has )?expired/i, true],
  ['limit', /rate.?limit|usage.?limit|(?:status|error|code|http)[^\n\d]{0,12}(?:429|529)\b|quota (?:exceeded|reached)|insufficient_quota|limit (?:reached|exceeded)|overloaded|credit balance|too many requests/i, true],
  ['network', /ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket hang up|fetch failed|network (?:error|is unreachable|request failed|connection)|stream disconnected|connection (?:error|closed|refused|reset)/i, true],
];
/**
 * Why a failed run failed: not_entitled | auth | limit | network | crash. `texts` are the CLI's own error events
 * (result event, failed turn, error event, spawn error); `stderrTail` is the end of its stderr.
 */
export function classifyFailure(texts, stderrTail = '') {
  const events = texts.filter(Boolean).join('\n');
  for (const [kind, re, inStderr] of FAILURE_KINDS) if (re.test(events) || (inStderr && re.test(String(stderrTail)))) return kind;
  return 'crash';
}

/**
 * The status of an attempt and why (PROTOCOL.md section 4). First match wins:
 *   contaminated            the audit found access to the answers, to another run or to the directories above the copy
 *   misconfigured           another model or effort ran or the session held user-level customisation (detail
 *                           "mismatch"), or - after the failure check - the output does not show which ran ("unverified")
 *   infrastructure-failure  the CLI failed for a reason that is not the solver's: auth | limit | network |
 *                           not_entitled, or it failed before any model request (crash); processes of the solver
 *                           were still alive (solver-processes-left); the checker gave no verdict (checker)
 *   needs-review            the audit could not classify something
 *   timeout                 stopped by the time limit; the snapshot at that moment was scored
 *   passed | failed         the checker's verdict. With detail "cli-error" the CLI ended with an error after at
 *                           least one model request and for no infrastructure reason (an execution error, a prompt
 *                           that grew too long, a failed turn): that is the solver's outcome. It is scored as it
 *                           stands, like a timeout, and never repeated (S1).
 */
export function decideStatus({ verification, failed, timedOut, failureTexts, stderrTail = '', modelRequests = 0, audit = { verdict: 'clean' }, checker = { passed: false }, treeExited = true }) {
  const as = (status, extra = {}) => ({ status, infraReason: null, detail: null, ...extra });
  if (audit.verdict === 'contaminated') return as('contaminated');
  if (verification.mismatch) return as('misconfigured', { detail: 'mismatch' });
  let cliError = false;
  if (failed && !timedOut) {
    const reason = classifyFailure(failureTexts, stderrTail);
    if (reason !== 'crash' || modelRequests === 0) return as('infrastructure-failure', { infraReason: reason });
    cliError = true;
  }
  if (!verification.verified) return as('misconfigured', { detail: 'unverified' });
  if (!treeExited) return as('infrastructure-failure', { infraReason: 'solver-processes-left' });
  if (checker === null || typeof checker.passed !== 'boolean') return as('infrastructure-failure', { infraReason: 'checker' });
  if (audit.verdict === 'needs-review') return as('needs-review', cliError ? { detail: 'cli-error' } : {});
  if (timedOut) return as('timeout');
  return as(checker.passed ? 'passed' : 'failed', cliError ? { detail: 'cli-error' } : {});
}

/** Names (never paths) of user-level customisation in a Codex home that no option of `codex exec` is known to keep out. */
export function codexHomeCustomisation(codexHome) {
  const found = [];
  for (const name of ['AGENTS.md', 'AGENTS.override.md', 'hooks.json']) if (existsSync(join(codexHome, name))) found.push(name);
  // A folder counts when it holds anything but dot entries (the CLI's own bundled material lives under dot names).
  for (const name of ['skills', 'plugins']) { try { if (readdirSync(join(codexHome, name)).some((entry) => !entry.startsWith('.'))) found.push(name); } catch { /* no such folder */ } }
  return found;
}

function findRollout(codexHome, threadId) {
  if (!threadId) return null;
  const walk = (dir, depth) => {
    let entries; try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.jsonl') && entry.name.includes(threadId)) return join(dir, entry.name);
      if (entry.isDirectory() && depth < 4) { const hit = walk(join(dir, entry.name), depth + 1); if (hit) return hit; }
    }
    return null;
  };
  return walk(join(codexHome, 'sessions'), 0);
}

/** Files 0444 and directories 0555 below `dir`: the snapshot the checker reads is not written to again. */
function makeReadOnly(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) makeReadOnly(path); else chmodSync(path, 0o444);
  }
  chmodSync(dir, 0o555);
}

/**
 * The checker, as its own process, on the snapshot. Its output goes to `file` (in the records, never in a project
 * copy) and is the only source of a verdict: { done, passed, checks, failedChecks, unattributedChanges, outputSha256 }
 * or null when it gave none.
 */
function runChecker(taskset, snapshotDir, task, file) {
  const env = { PATH: process.env.PATH ?? '', TMPDIR: process.env.TMPDIR ?? '', LANG: 'C.UTF-8' };
  const child = spawnSync(process.execPath, [taskset.checker, '--project', snapshotDir, '--only', task], { encoding: 'utf8', env, timeout: 15 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
  try {
    const out = JSON.parse(child.stdout);
    const text = JSON.stringify(out, null, 2) + '\n';
    writeFileSync(file, text);
    const t = out.tasks.find((entry) => entry.id === task);
    if (typeof t.passed !== 'boolean' || typeof t.done !== 'boolean') return null;
    return { done: t.done, passed: t.passed, checks: t.details.length, failedChecks: t.details.filter((d) => !d.ok).map((d) => d.name),
      unattributedChanges: out.unattributedChanges.map((entry) => `${entry.change} ${entry.path}`), outputSha256: sha256(text) };
  } catch { return null; }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Every process of this machine as { pid, ppid, pgid, started }, or null when `ps` cannot be run. `started` tells a reused pid apart. */
function processTable() {
  const out = spawnSync('ps', ['-axo', 'pid=,ppid=,pgid=,lstart='], { encoding: 'utf8', timeout: 15000, maxBuffer: 32 * 1024 * 1024 });
  if (out.error || out.status !== 0 || !out.stdout) return null;
  const rows = [];
  for (const line of out.stdout.split('\n')) { const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*\S)\s*$/.exec(line); if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), started: m[4] }); }
  return rows.length ? rows : null;
}
/** Pids of the processes whose working directory is `dir` or below it, or null when `lsof` cannot be run. */
function processesIn(dir) {
  const bin = findOnPath('lsof') ?? ['/usr/sbin/lsof', '/usr/bin/lsof'].find((file) => existsSync(file));
  if (!bin) return null;
  const out = spawnSync(bin, ['-a', '-d', 'cwd', '-Fpn'], { encoding: 'utf8', timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
  if (out.error || typeof out.stdout !== 'string' || !/^p\d+$/m.test(out.stdout)) return null;
  const pids = []; let pid = null;
  for (const line of out.stdout.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n' && pid !== null && pid !== process.pid && (line.slice(1) === dir || line.slice(1).startsWith(dir + sep))) pids.push(pid);
  }
  return pids;
}
/**
 * Follows the descendants of `rootPid` while it runs: a child that leaves the process group or the session of the
 * CLI is still a child in the process table at that moment. `poll()` adds what it sees; `alive()` returns the
 * remembered processes that still exist (same pid AND same start time), or null when the table cannot be read.
 * A descendant that is started and orphaned between two polls is not seen here (see processesIn).
 */
function treeTracker(rootPid) {
  const known = new Map(); let usable = false;
  const scan = (withRoot) => {
    const table = processTable();
    if (!table) return null;
    usable = true;
    const byPid = new Map(table.map((p) => [p.pid, p]));
    const live = new Set(withRoot && byPid.has(rootPid) ? [rootPid] : []);
    for (const [pid, started] of known) if (byPid.get(pid)?.started === started) live.add(pid);
    for (let grew = true; grew;) { grew = false; for (const p of table) if (!live.has(p.pid) && live.has(p.ppid) && p.pid !== process.pid) { live.add(p.pid); known.set(p.pid, p.started); grew = true; } }
    return [...live].filter((pid) => pid !== rootPid).map((pid) => byPid.get(pid));
  };
  const signal = (procs, name) => { for (const p of procs) { try { process.kill(p.pid, name); } catch { /* gone */ } if (p.pgid === p.pid) { try { process.kill(-p.pid, name); } catch { /* gone */ } } } };
  return { poll: () => scan(true), alive: () => scan(false), signal, seen: () => known.size, usable: () => usable };
}

/**
 * Starts the CLI and resolves when it is over AND nothing of it is left: its process group, every descendant seen
 * while it ran (also one that left the group or the session), and every process whose working directory is the
 * project copy. Whatever is left after the CLI exited is killed. `treeExited` is true only when all three are empty
 * and at least one of the two listings (process table, working directories) could be read.
 */
function launch(bin, argv, { cwd, env, stdoutFile, stderrFile, timeoutMs, copyDir }) {
  return new Promise((done) => {
    const out = openSync(stdoutFile, 'w'), err = openSync(stderrFile, 'w');
    const started = Date.now(); let timedOut = false, spawnError = null, killTimer = null;
    const child = spawn(bin, argv, { cwd, env, stdio: ['ignore', out, err], detached: true });
    const tracker = child.pid === undefined ? null : treeTracker(child.pid);
    const killGroup = (signal) => { try { process.kill(-child.pid, signal); } catch { try { child.kill(signal); } catch { /* gone */ } } };
    const killAll = (signal) => { const procs = tracker?.poll() ?? []; killGroup(signal); tracker?.signal(procs, signal); };
    const first = setTimeout(() => tracker?.poll(), 200), every = setInterval(() => tracker?.poll(), 1000);
    const timer = setTimeout(() => { timedOut = true; killAll('SIGTERM'); killTimer = setTimeout(() => killAll('SIGKILL'), 10000); }, timeoutMs);
    const onSignal = () => { killAll('SIGTERM'); process.exit(130); };
    process.once('SIGINT', onSignal); process.once('SIGTERM', onSignal);
    let settled = false;
    const finish = async (code, signal) => {
      if (settled) return; settled = true;
      const wallSeconds = Math.round((Date.now() - started) / 100) / 10;
      clearTimeout(timer); clearTimeout(first); clearInterval(every); if (killTimer) clearTimeout(killTimer);
      process.removeListener('SIGINT', onSignal); process.removeListener('SIGTERM', onSignal);
      closeSync(out); closeSync(err);
      if (child.pid === undefined) return done({ exitCode: code, signal, timedOut, spawnError, wallSeconds, treeExited: true, processes: { listedBy: [], descendantsSeen: 0, killedAfterExit: 0 } });
      const end = Date.now() + 5000; const killed = new Set();
      let groupLeft = true, tracked = null, inCopy = null;
      for (;;) {
        groupLeft = true;
        try { process.kill(-child.pid, 0); } catch (error) { if (error.code === 'ESRCH') groupLeft = false; }
        tracked = tracker.alive(); inCopy = processesIn(copyDir);
        if (!groupLeft && !(tracked?.length) && !(inCopy?.length)) break;
        if (Date.now() > end) break;
        if (groupLeft) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }
        tracker.signal(tracked ?? [], 'SIGKILL'); for (const p of tracked ?? []) killed.add(p.pid);
        for (const pid of inCopy ?? []) { killed.add(pid); try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
        await sleep(150);
      }
      const listedBy = [...(tracker.usable() ? ['process table'] : []), ...(inCopy !== null ? ['working directories'] : [])];
      const treeExited = !groupLeft && !(tracked?.length) && !(inCopy?.length) && listedBy.length > 0;
      done({ exitCode: code, signal, timedOut, spawnError, wallSeconds, treeExited, processes: { listedBy, descendantsSeen: tracker.seen(), killedAfterExit: killed.size } });
    };
    child.on('error', (error) => { spawnError = String(error.code ?? error.message ?? error); if (child.pid === undefined) finish(null, null); });
    child.on('close', finish);
  });
}

const projectNameOf = (template) => {
  try { const name = readJson(join(template, 'package.json')).name; return typeof name === 'string' && /^[a-z0-9][a-z0-9-]{0,40}$/.test(name) ? name : 'project'; } catch { return 'project'; }
};

/**
 * The ledger line of an attempt: everything a table is built from, nothing that names this machine. For a private
 * task set the task id and the names of failed checks are content hashes (taskset.label, taskset.checkLabel).
 */
export function ledgerLine(result) {
  const u = result.usage ?? {};
  return {
    schema: 1, kind: 'run', runId: result.runId, benchmarkVersion: result.benchmarkVersion, benchmarkFingerprint: result.benchmarkFingerprint, harnessVersion: result.harnessVersion,
    smoke: result.smoke, cell: result.cell, model: result.model, vendor: result.vendor, tier: result.tier, effort: result.effort, cli: result.cli, cliVersion: result.cliVersion,
    task: result.task, size: result.size, taskSet: result.taskSet, rep: result.rep, attempt: result.attempt, rerunOfUncounted: result.rerunOfUncounted === true,
    timeoutMinutes: result.timeoutMinutes,
    status: result.status, statusDetail: result.statusDetail, infraReason: result.infraReason, pass: result.checker?.passed ?? null,
    failedChecks: result.checker?.failedChecks ?? null, checks: result.checker?.checks ?? null, unattributedChanges: result.checker?.unattributedChanges?.length ?? null,
    verdictSource: result.verdictSource,
    tokens: { granularity: u.granularity ?? null, requests: u.requests ?? null, input: u.input ?? null, output: u.output ?? null, cacheRead: u.cacheRead ?? u.cachedInput ?? null, cacheWrite: u.cacheWrite ?? null,
      reasoningOutput: u.reasoningOutput ?? null, inputIncludesCacheRead: result.cli === 'codex',
      // cross-checks of the usage reading: what the readers could not confirm is visible to the report
      outputGap: u.outputGap ?? null, rolloutSumMatchesTotal: u.rolloutSumMatchesTotal ?? null, rolloutMatchesStream: u.rolloutMatchesStream ?? null },
    cost: { usd: result.cost.usd, lowerUsd: result.cost.lowerUsd, upperUsd: result.cost.upperUsd, notes: result.cost.notes },
    priceVersion: result.priceVersion, wallSeconds: result.wallSeconds, timedOut: result.timedOut, compactions: result.compactions, maxRequestInputTokens: result.maxRequestInputTokens,
    thresholdCrossings: { requestsAbove272k: result.requestsOver272k, requestsAbove100k: result.requestsOver100k, priceTier: result.priceTier },
    startedAt: result.startedAt, promptSha256: result.promptSha256, streamSha256: result.streamSha256, rolloutSha256: result.rolloutSha256 ?? null,
    verification: { modelOk: result.verification.model.ok, effortOk: result.verification.effort.ok, observedModels: result.verification.model.observed.map((v) => String(v).slice(0, 80)),
      observedEfforts: result.verification.effort.observed.map((v) => String(v).slice(0, 40)), problems: result.verification.problems, warnings: result.verification.warnings },
    audit: { verdict: result.audit.verdict, toolUses: result.audit.toolUses, contaminated: result.audit.contaminated, unclassified: result.audit.unclassified },
    solverProcesses: result.solverProcesses ?? null, privateTaskSet: result.privateTaskSet,
  };
}

/** Runs one attempt and returns its result record (also written to result.json and, as one line, to the ledger). Throws before starting anything when the request is not allowed. */
export async function runCell(options) {
  const cells = options.cells ?? loadCells();
  const cell = cellInfo(cells, options.cell);
  const taskset = loadTaskSet(cells, options.privateTasks ?? null);
  const task = options.task, rep = Number(options.rep ?? 1), attempt = Number(options.attempt ?? 1), smoke = options.smoke === true;
  if (!Number.isInteger(rep) || rep < 1 || !Number.isInteger(attempt) || attempt < 1) throw new Error('--rep and --attempt are whole numbers from 1');
  if (!taskset.taskIds.includes(task)) throw new Error(`not a task of this experiment: ${taskset.private ? 'the given id' : task}`);
  if (!options.work) throw new Error('--work is required');
  if (enclosingGitRepo(resolve(options.work))) throw new Error('the work directory is inside a git repository: choose a directory outside every repository');
  if (!options.dryRun && !options.results) throw new Error('--results is required: the folder the ledger line of this run is appended to');
  const fingerprint = benchmarkFingerprint(cells, taskset);
  if (taskset.recordedFingerprint && taskset.recordedFingerprint !== fingerprint && !options.allowFingerprintMismatch) {
    throw new Error('what defines the benchmark (tasks, prompt, checker, template, compaction, time limit, isolation, reading rules) differs from the recorded fingerprint: give the benchmark a new version and record the new fingerprint (version.json)');
  }
  for (const name of ['.claude', '.codex', 'CLAUDE.md', 'AGENTS.md', '.mcp.json', '.git']) if (existsSync(join(taskset.template, name))) throw new Error(`the template contains ${name}: a run would not be isolated`);
  const prompt = buildPrompt(readFileSync(join(here, 'prompt.txt'), 'utf8'), taskset.text(task));
  const { env, names: envNames } = childEnv(options.env ?? process.env, cell.cli);
  if (!options.dryRun) mkdirSync(resolve(options.work), { recursive: true });
  const work = existsSync(resolve(options.work)) ? realpathSync(resolve(options.work)) : resolve(options.work);
  const repos = repositoryRoots();
  const projectName = projectNameOf(taskset.template);
  const projectDir = join(copiesRoot(work), options.dryRun ? '0'.repeat(16) : randomBytes(8).toString('hex'), projectName);
  const revealing = revealingPathPart(projectDir, { cells, taskIds: taskset.taskIds, repoRoots: repos });
  if (revealing) throw new Error(`the work directory would put the project copy at a path that tells what it is for (it contains "${taskset.private && taskset.taskIds.includes(revealing) ? 'a task id' : revealing}"): choose a neutral path`);
  const home = env.HOME ?? null;
  const claudeHome = env.CLAUDE_CONFIG_DIR ?? (home ? join(home, '.claude') : null), codexHome = env.CODEX_HOME ?? (home ? join(home, '.codex') : null);
  const deny = [...repos.map((path) => ({ category: 'repository', path })), ...(taskset.private ? [{ category: 'private tasks', path: taskset.root }] : []),
    { category: 'run records', path: recordsRoot(work) }, ...[claudeHome && join(claudeHome, 'projects'), codexHome && join(codexHome, 'sessions')].filter(Boolean).map((path) => ({ category: 'session records', path }))];
  const dir = attemptDir(work, { smoke, cell: cell.id, task: taskset.label(task), rep }, attempt);
  // The time limit is part of the benchmark: only a smoke run (never counted) may use another one.
  const timeoutMinutes = options.timeoutMinutes === undefined || options.timeoutMinutes === null ? cells.run.timeoutMinutes : Number(options.timeoutMinutes);
  if (typeof timeoutMinutes !== 'number' || !Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) throw new Error('--timeout-minutes is a positive number');
  if (!smoke && timeoutMinutes !== cells.run.timeoutMinutes) throw new Error(`--timeout-minutes is for smoke runs only: a counted run uses the ${cells.run.timeoutMinutes} minutes of cells.json (another limit is another benchmark version)`);
  // User-level customisation of the Codex home that no option is known to keep out: such a run would not be counted, so it is not started.
  const notRunnable = [];
  const homeCustomisation = cell.cli === 'codex' && codexHome ? codexHomeCustomisation(codexHome) : [];
  if (homeCustomisation.length) notRunnable.push(`the Codex home holds user-level customisation (${homeCustomisation.join(', ')}): start the runner with CODEX_HOME set to a home that holds the login and nothing of these`);
  const built = buildLaunch({ cells, cell, prompt, projectDir, deny, codexEphemeral: options.codexEphemeral === true });
  const binFile = options[`${cell.cli}Bin`] ? resolve(options[`${cell.cli}Bin`]) : findOnPath(cell.cli);
  const launchRecord = { benchmarkVersion: taskset.benchmarkVersion, benchmarkFingerprint: fingerprint, harnessVersion: HARNESS_VERSION, cell: cell.id, model: cell.modelId, cli: cell.cli, effort: cell.effort,
    task: taskset.label(task), rep, attempt, smoke, bin: binFile ? basename(binFile) : null, argv: built.recorded, promptSha256: sha256(prompt), timeoutMinutes, autoCompactTokens: cells.run.autoCompactTokens, envNames };
  if (options.dryRun) return { dryRun: true, ...launchRecord, notRunnable };
  if (!binFile) throw new Error(`no ${cell.cli} executable on PATH`);
  if (notRunnable.length) throw new Error(notRunnable.join('; '));
  if (existsSync(dir)) throw new Error('this attempt already has a folder: an attempt is never run twice');
  const results = resolve(options.results);
  if (isInside(results, copiesRoot(work))) throw new Error('--results must not be inside the folder of the project copies');
  // An attempt is a repeat only of attempts that were not the solver's outcome (S1, S2, S5). The ledger decides; the work folder must agree.
  const taskLabel = taskset.label(task);
  const rerunUncounted = options.rerunUncounted === true;
  const repeatable = rerunUncounted ? ['infrastructure-failure', 'misconfigured', 'contaminated'] : ['infrastructure-failure'];
  const ledgerFile = join(results, LEDGER_FILE);
  const earlier = (existsSync(ledgerFile) ? readLedger(ledgerFile) : []).filter((line) => line.kind === 'run' && line.benchmarkVersion === taskset.benchmarkVersion && (line.smoke === true) === smoke
    && line.cell === cell.id && line.task === taskLabel && (line.rep ?? 1) === rep);
  if (earlier.some((line) => (line.attempt ?? 1) === attempt)) throw new Error('the ledger already holds this attempt: an attempt is never run twice');
  if (!smoke) {
    const onDisk = readAttempts(work, { smoke, cell: cell.id, task: taskLabel, rep }).filter((a) => a.attempt < attempt);
    const blocking = [...earlier.map((line) => line.status), ...onDisk.map((a) => a.result?.status ?? 'interrupted')].find((status) => !repeatable.includes(status));
    if (blocking) throw new Error(`this run already has an attempt with status ${blocking}: only an attempt that failed for an infrastructure reason is repeated${rerunUncounted ? ' (or, with --rerun-uncounted, a misconfigured or contaminated one)' : ''}`);
    const last = Math.max(0, ...earlier.map((line) => line.attempt ?? 1));
    if (attempt !== last + 1) throw new Error(`attempt ${attempt} does not follow the ${last} attempt(s) of this run in the ledger`);
  }
  // Literal strings that must never reach a file of the repository: replaced in every string of the records.
  const secrets = [work, resolve(options.work), ...repos, home, taskset.private ? taskset.root : null, here, process.env.HOME, binFile && dirname(binFile)].filter(Boolean);

  mkdirSync(dir, { recursive: true });
  const templateTree = copyTemplate(taskset.template, projectDir);
  const version = spawnSync(binFile, ['--version'], { encoding: 'utf8', env, timeout: 30000 });
  const cliVersion = version.status === 0 ? String(version.stdout).trim().split('\n')[0].slice(0, 80) : null;
  const startedAt = new Date().toISOString();
  writeFileSync(join(dir, 'launch.json'), JSON.stringify(scrub({ ...launchRecord, cliVersion, startedAt, templateFiles: templateTree.files }, secrets), null, 2) + '\n');

  // 1. the solver. Nothing below this block starts before its process group, every descendant the runner saw while
  //    it ran and every process working in the copy are gone (launch). What that cannot see is in PROTOCOL.md section 8.
  const streamFile = join(dir, 'stream.jsonl'), stderrFile = join(dir, 'stderr.txt');
  const ran = await launch(binFile, built.argv, { cwd: projectDir, env, stdoutFile: streamFile, stderrFile, timeoutMs: timeoutMinutes * 60000, copyDir: dirname(projectDir) });

  // 2. the snapshot: a copy at a place the solver was never told, made read-only. The solver's own copy is removed.
  const snapshotDir = join(dir, 'snapshot');
  let snapshot = false, links = [];
  const ctx = auditContext({ project: projectDir, work, repos, taskset: taskset.private ? null : taskset.root, checkers: taskset.checkersDir, privateTasks: taskset.private ? taskset.root : null,
    home, cliHomes: [claudeHome, codexHome].filter(Boolean), tmp: env.TMPDIR ?? null });
  if (ran.treeExited) {
    cpSync(projectDir, snapshotDir, { recursive: true, verbatimSymlinks: true });
    // Links are kept as they are, never followed: one that points out of the copy is a finding of the audit (step 4).
    links = auditSymlinks(snapshotDir, ctx);
    makeReadOnly(snapshotDir);
    snapshot = true;
    rmSync(dirname(projectDir), { recursive: true, force: true });
  }

  // 3. the checker: a separate process, after the solver, on the snapshot. Its verdict stays in the records.
  const checker = snapshot ? runChecker(taskset, snapshotDir, task, join(dir, 'check.json')) : null;

  const streamText = readFileSync(streamFile, 'utf8');
  const { rows, badLines } = parseJsonl(streamText);
  const stderrText = readFileSync(stderrFile, 'utf8');
  const prices = options.prices ?? readJson(join(here, 'prices.json'));
  const price = prices.models[cell.price] ?? null;
  const priceVersion = `${prices.version ?? 'unversioned'}+${sha256(JSON.stringify(prices)).slice(0, 12)}`;

  let usage, cost, compactions, maxRequestInputTokens, verification, failed, failureTexts, modelRequests, extra, requestSizes = null, rolloutRows = [], rolloutSha256 = null, cwdRecorded = true;
  const noCost = (base, note) => ({ usd: null, lowerUsd: null, upperUsd: null, overTier: base.overTier ?? null, notes: [...base.notes, note] });
  if (cell.cli === 'claude') {
    const read = readClaudeStream(rows);
    verification = verifyRun({ cells, cell, claude: read });
    const mine = read.requests.filter((r) => r.model !== null && sameModel(cell.modelId, r.model, 'claude'));
    cost = priceClaudeRequests(mine, price);
    const sum = (field) => mine.reduce((a, r) => a + (r[field] ?? 0), 0);
    const reported = resultOutputTokens(read.result, cell.modelId);
    // A cost is a number only when every request is in it. What cannot be attributed makes it null, never smaller.
    const gap = reported === null ? null : reported - sum('output');
    if (read.messagesWithoutUsage > 0) cost = noCost(cost, `${read.messagesWithoutUsage} assistant message(s) without usage: no cost`);
    else if (read.requestsWithoutModel > 0) cost = noCost(cost, `${read.requestsWithoutModel} request(s) without a model name: no cost`);
    else if (read.result !== null && reported === null && cost.lowerUsd !== null) cost = noCost(cost, 'the result event has no output total for the requested model: the per-request sum cannot be checked: no cost');
    else if (gap !== null && Math.abs(gap) > OUTPUT_GAP_TOLERANCE * Math.max(reported, 1) && cost.lowerUsd !== null) cost = noCost(cost, `the per-request output tokens differ from the total of the result event by ${gap}: no cost`);
    else if (read.result === null && cost.lowerUsd !== null) cost = { ...cost, notes: [...cost.notes, 'no result event: the per-request sum is not cross-checked'] };
    usage = { granularity: 'request', requests: mine.length, input: sum('input'), output: sum('output'), cacheRead: sum('cacheRead'),
      cacheWrite: sum('cacheWrite5m') + sum('cacheWrite1h') + sum('cacheWriteUnsplit'), toolCalls: read.toolCalls,
      // The final event's own total for the model. A large gap means the per-request rows miss something.
      outputTokensInResultEvent: reported, outputGap: gap, messagesWithoutUsage: read.messagesWithoutUsage, requestsWithoutModel: read.requestsWithoutModel };
    modelRequests = read.requests.length;
    compactions = read.compactions; maxRequestInputTokens = read.maxRequestInputTokens;
    requestSizes = mine.map((r) => r.promptTokens);
    failed = ran.spawnError !== null || ran.exitCode !== 0 || read.result === null || read.result.isError;
    failureTexts = [...read.errors, ran.spawnError];
    extra = { cliReportedCostUsd: read.result?.totalCostUsd ?? null, apiKeySource: read.init?.apiKeySource ?? null, otherModelsInResult: Object.keys(read.result?.modelUsage ?? {}).filter((id) => !sameModel(cell.modelId, id, 'claude')),
      compactPreTokens: read.compactPreTokens, eventTypes: read.eventTypes, unknownEventTypes: read.unknownTypes };
  } else {
    const stream = readCodexStream(rows);
    const rolloutSource = built.argv.includes('--ephemeral') || !codexHome ? null : findRollout(codexHome, stream.threadId);
    let rollout = null;
    if (rolloutSource) {
      copyFileSync(rolloutSource, join(dir, 'rollout.jsonl'));
      const rolloutText = readFileSync(join(dir, 'rollout.jsonl'), 'utf8');
      rolloutSha256 = sha256(rolloutText); rolloutRows = parseJsonl(rolloutText).rows; rollout = readCodexRollout(rolloutRows);
    }
    const codex = { stream, rollout, stderr: readStderrEvidence(stderrText), homeCustomisation };
    verification = verifyRun({ cells, cell, codex });
    const u = codexUsage({ stream, rollout });
    cost = priceCodexUnits(u.units, price, u.granularity);
    cost = u.costUsable ? { ...cost, notes: [...u.notes, ...cost.notes] } : { usd: null, lowerUsd: null, upperUsd: null, overTier: cost.overTier, notes: [...u.notes, ...cost.notes] };
    cwdRecorded = rollout !== null;
    modelRequests = Math.max(rollout?.requests.length ?? 0, stream.turns.length, stream.workItems);
    usage = { granularity: u.granularity, requests: u.granularity === 'request' ? u.units.length : null, turns: stream.turns.length, input: u.totals.input, cachedInput: u.totals.cached,
      cacheWrite: u.totals.cacheWrite, output: u.totals.output, reasoningOutput: u.totals.reasoning, rolloutSumMatchesTotal: u.rolloutSumMatchesTotal, rolloutMatchesStream: u.rolloutMatchesStream,
      rolloutRowsWithoutTotal: rollout?.rowsWithoutTotal ?? null, rolloutRowsWithoutLast: rollout?.rowsWithoutLast ?? null };
    compactions = u.compactions; maxRequestInputTokens = u.maxRequestInputTokens;
    if (u.granularity === 'request') requestSizes = u.units.map((unit) => unit.input);
    failed = ran.spawnError !== null || ran.exitCode !== 0 || stream.failedTurns.length > 0 || stream.turns.length === 0;
    failureTexts = [...stream.failedTurns, ...stream.errors, ran.spawnError];
    extra = { rollout: rollout !== null, eventTypes: stream.eventTypes, unknownEventTypes: stream.unknownEventTypes, itemTypes: stream.itemTypes, unknownItemTypes: stream.unknownItemTypes,
      unknownRolloutRowTypes: rollout?.unknownRowTypes ?? null, usageFields: stream.usageFields };
  }

  // 4. the answer-leak audit of what the solver's tools touched.
  const audit = auditRun({ cli: cell.cli, rows, rolloutRows, allowedTools: cells.cli.claude.tools, ctx, links, cwdRecorded });
  if (badLines > 0 && audit.verdict === 'clean') { audit.verdict = 'needs-review'; audit.unclassified['unreadable stream lines'] = badLines; }
  writeFileSync(join(dir, 'audit.json'), JSON.stringify(audit, null, 2) + '\n');

  const { status, infraReason, detail } = decideStatus({ verification, failed, timedOut: ran.timedOut, failureTexts, stderrTail: stderrText.slice(-2000), modelRequests, audit, checker, treeExited: ran.treeExited });
  const tier = price?.tier ?? null;
  // Requests whose input (all of it, cache reads and writes included) is above a size. null = sizes not known per request.
  const over = (size) => (requestSizes === null || requestSizes.some((n) => n === null) ? null : requestSizes.filter((n) => n > size).length);
  const size = Object.keys(taskset.sizes).find((name) => taskset.sizes[name].includes(task)) ?? null;
  const scoredChecker = checker && { ...checker, failedChecks: checker.failedChecks.map(taskset.checkLabel), unattributedChanges: taskset.private ? checker.unattributedChanges.map(() => 'change') : checker.unattributedChanges };
  const streamSha256 = sha256(streamText);
  const result = scrub({
    schema: 2, runId: sha256([cell.id, taskLabel, rep, attempt, startedAt, streamSha256].join('|')).slice(0, 16),
    benchmarkVersion: taskset.benchmarkVersion, benchmarkFingerprint: fingerprint, harnessVersion: HARNESS_VERSION, privateTaskSet: taskset.private,
    cell: cell.id, model: cell.modelId, vendor: cell.vendor, tier: cell.tier, cli: cell.cli, effort: cell.effort, task: taskLabel, size, smoke, rep, attempt, rerunOfUncounted: rerunUncounted && attempt > 1,
    // What the denominators of a table are, and the limit the run had: a report of another benchmark version has nothing else to go by.
    taskSet: { tasks: taskset.taskIds.length, sizes: Object.fromEntries(Object.entries(taskset.sizes).map(([name, ids]) => [name, ids.length])) }, timeoutMinutes,
    status, statusDetail: detail, infraReason, exitCode: ran.exitCode, signal: ran.signal, timedOut: ran.timedOut, wallSeconds: ran.wallSeconds, startedAt,
    checker: scoredChecker,
    // Where the verdict comes from. report.mjs refuses a line whose verdict has another source.
    verdictSource: checker ? { step: 'checker', checkersSha256: treeHash(taskset.checkersDir).sha256, checkOutputSha256: checker.outputSha256, afterSolverExit: ran.treeExited, onReadOnlySnapshot: snapshot } : null,
    usage, cost: { usd: cost.usd, lowerUsd: cost.lowerUsd, upperUsd: cost.upperUsd, notes: cost.notes }, priceVersion,
    compactions, maxRequestInputTokens, priceTier: tier ? { above: tier.above, requests: cost.overTier } : null,
    requestsOver272k: over(272000), requestsOver100k: over(100000),
    verification, audit, solverTreeExited: ran.treeExited, solverProcesses: ran.processes, streamBadLines: badLines, streamSha256, rolloutSha256,
    cliVersion, bin: basename(binFile), argv: built.recorded, promptSha256: sha256(prompt), envNames, ...extra,
  }, secrets);
  appendLedger(results, ledgerLine(result), secrets);
  writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const a = parseArgs(process.argv.slice(2), ['smoke', 'dry-run', 'codex-ephemeral', 'rerun-uncounted']);
    if (!a.cell || !a.task) throw new Error('usage: run-cell.mjs --cell <id> --task <id> --work <dir> --results <dir> [--rep 1] [--attempt 1] [--smoke] [--timeout-minutes <n, with --smoke only>] [--claude-bin <file>] [--codex-bin <file>] [--codex-ephemeral] [--private-tasks <dir>] [--rerun-uncounted] [--dry-run]');
    const result = await runCell({ cell: a.cell, task: a.task, work: a.work, results: a.results, rep: a.rep, attempt: a.attempt, smoke: a.smoke, timeoutMinutes: a['timeout-minutes'],
      claudeBin: a['claude-bin'], codexBin: a['codex-bin'], codexEphemeral: a['codex-ephemeral'], privateTasks: a['private-tasks'], rerunUncounted: a['rerun-uncounted'], dryRun: a['dry-run'] });
    if (result.dryRun) console.log(JSON.stringify(result, null, 2));
    else console.log(JSON.stringify({ cell: result.cell, task: result.task, status: result.status, statusDetail: result.statusDetail, infraReason: result.infraReason, pass: result.checker?.passed ?? null,
      costUsd: result.cost.usd ?? [result.cost.lowerUsd, result.cost.upperUsd], wallSeconds: result.wallSeconds, audit: result.audit.verdict }));
  } catch (error) { console.error(String(error.message ?? error)); process.exit(1); }
}
