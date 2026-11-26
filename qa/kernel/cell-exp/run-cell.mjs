#!/usr/bin/env node
// Runs ONE (cell, task) of the cell experiment (PROTOCOL.md): a fresh copy of the project template in a neutral
// place, one CLI session with the model and the effort pinned on the command line, then - after every process of
// the solver is gone - the checker on a read-only snapshot, the answer-leak audit, one result file and one ledger line.
//   node run-cell.mjs --cell <id> --task <id> --work <dir outside any git repository> --results <dir>
//        [--rep 1] [--attempt 1] [--smoke] [--timeout-minutes <n, with --smoke only>] [--claude-bin <file>]
//        [--codex-bin <file>] [--codex-ephemeral] [--private-tasks <dir outside the repository>]
//        [--copies <dir outside any git repository and outside --work>] [--rerun-uncounted] [--clear-codex-home] [--dry-run]
//   node run-cell.mjs --args-stdin    the same arguments as a JSON list on standard input (run-stage.mjs starts it
//                                     this way: the command lines of the user's processes can be read inside a run)
// An attempt after the first is started only when every earlier attempt of the same (cell, task, replicate) in the
// ledger is an infrastructure failure (PROTOCOL.md S1, S2). --rerun-uncounted also allows it after a misconfigured
// or contaminated attempt (S5: a deviation, marked in the ledger line). A counted run is never run again.
// On disk (lib.mjs):
//   <copies>/<random>/<project name>/    the copy the solver works in. The path names no task, cell or repository.
//                                        It holds the template and nothing else, and is removed after the run.
//                                        <copies> is --copies (a folder of its own, neither inside nor above the
//                                        work folder) or, without it, <work>/ws. It is made search-only (mode
//                                        0300) while a copy is in it: the copies of other runs cannot be listed.
//                                        A read above the copy is not prevented by this: the audit detects it.
//   <work>/records/(runs|smoke)/<cell>/<task>/rep<k>/attempt<n>/
//     launch.json   what was started (written BEFORE the start)   stream.jsonl  the CLI's stdout (raw event stream)
//     stderr.txt    the CLI's stderr                              rollout.jsonl the Codex session file, when there is one
//     snapshot/     read-only copy of the project, taken after the solver exited: what the checker scored
//     check.json    the checker's output       audit.json  the answer-leak audit
//     result.json   the full record of the attempt (no paths, no session ids, no prompt)
//   <results>/ledger.jsonl   one appended line per attempt: what report.mjs reads
// A run is never started with a flag or a configuration value that switches permission checks or approvals off, and
// never outside a sandbox (lib.mjs cliProblem; checked when cells.json is loaded and again on every command line
// built here). With `cli.outer` in cells.json the whole CLI runs inside the outer sandbox of the runner
// (outer-sandbox.mjs): what is executed is /usr/bin/sandbox-exec with the profile of the run and then the binary of
// the CLI found on PATH. The CLI's own sandbox is then off (macOS sandboxes do not nest), and buildLaunch refuses to
// build such a command line for a launch that is not wrapped. The binaries are started directly (no shell, so no
// shell alias can add a flag).
//   <copies>/<random>/tmp/   with the outer sandbox: the temp folder of the run (TMPDIR), new and empty, next to the copy
//   outer-sandbox.sb, outer-sandbox.json, network.json   in the attempt folder: the profile, what it says as data
//     (with the self-test, the login check and the capability check), and what the proxy let through and refused
//   <copies>/<random>.sb     the same profile at a path that names no cell and no task: the one `sandbox-exec -f` is
//                            given (its command line can be read by the run). Removed when the run ends.
//   cli-home-left/           in the attempt folder: what the run left in the home of its CLI, moved out when it ended
// Status of an attempt (lib.mjs STATUSES): passed | failed | timeout are counted; misconfigured (another model or
// effort ran, user-level customisation was in the session, or the output does not show which model ran),
// contaminated, needs-review and infrastructure-failure never are.
// The verdict comes from the checker process only. Nothing the solver printed is read as a result.
// The runner itself makes no network call of its own and reads no key or auth file. With the outer sandbox it runs
// the proxy the CLI talks through: the proxy connects to the hosts cells.json declares for that CLI and to no other.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { accessSync, chmodSync, constants, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { sep } from 'node:path';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HARNESS_VERSION, LEDGER_FILE, UNSAFE_ARGUMENT, appendLedger, attemptDir, benchmarkFingerprint, buildPrompt, cellInfo, childEnv, cliProblem, copiesRoot, copyTemplate, credentialShaped, enclosingGitRepo, here, isInside, loadCells, loadTaskSet,
  parseArgs, parseJsonl, readAttempts, readJson, readLedger, recordsRoot, repositoryRoots, revealingPathPart, round6, scrub, sha256, treeHash } from './lib.mjs';
import { SETTINGS_KEYS, auditContext, auditRun, auditSymlinks, denyDigest, onlyKnownKeys } from './audit.mjs';
import { priceClaudeRequests, readClaudeStream, resultModelUsage } from './claude-usage.mjs';
import { FOREIGN_ITEMS, codexUsage, priceCodexUnits, readCodexRollout, readCodexStream, readStderrEvidence } from './codex-usage.mjs';
import { NETWORK_FILE, PROFILE_FILE, SANDBOX_EXEC, SPEC_FILE, buildProfile, installRoot, profileSpec, profileSummary, proxyEnv, resolveTools, runCapability, runLoginCheck, runSelfTest, sandboxUsable, startProxy } from './outer-sandbox.mjs';

/** Flags that must never appear in a launch. Checked on every argv this file builds. */
export const FORBIDDEN_FLAGS = Object.freeze(['--dangerously-skip-permissions', '--allow-dangerously-skip-permissions', '--dangerously-bypass-approvals-and-sandbox', '--dangerously-bypass-hook-trust']);
const PROMPT = Symbol('prompt'), PROJECT = Symbol('project');

/**
 * The command line of one run. Returns { bin, argv, recorded }: `argv` is what is executed, `recorded` is the same
 * list with the prompt replaced by its hash and every local path by a placeholder (that form goes into files).
 * `deny` is [{ category, path, file? }]: what the solver must not read (denyList: the repository with the task set
 * and the checker, a private task set, the records of the runs, the session records and the other state of the CLIs).
 *   claude  --restricted confines the file tools to the project copy; the Bash sandbox and the permission rules get
 *           the deny list through --settings.
 *   codex   `exec` has no option that limits reads (workspace-write limits writes). `cli.codex.extraConfig` is a
 *           list of `-c` overrides; `{{DENY_READ}}` in one stands for the deny list as a TOML array.
 * With `cli.outer` (the outer sandbox) the CLI's own sandbox is off: `sandbox.enabled: false` and Bash pre-approved
 * for Claude, `-s danger-full-access` for Codex. Such a command line is built ONLY for a wrapped launch: `outer` is
 * { profileFile } and the result carries `command(wrapper, cliBin)` = { file, argv }: the wrapper, `-f <profile>`,
 * the binary of the CLI, then `argv`. A wrapped launch gets the prompt on standard input (`stdin` of the result),
 * never as an argument: the command lines of the user's processes can be read inside the sandbox. Without `outer` the build is refused; an `outer` without `cli.outer` too (the
 * CLI would try to start its own sandbox inside the outer one).
 */
export function buildLaunch({ cells, cell, prompt, projectDir, deny = [], codexEphemeral = false, outer = null }) {
  const unsafe = cliProblem(cells.cli);
  if (unsafe) throw new Error(`refusing to build a command line: ${unsafe}`);
  const wrapped = cells.cli.outer !== undefined;
  if (wrapped && !(outer && typeof outer.profileFile === 'string' && outer.profileFile)) throw new Error('refusing to build a command line: cells.json switches the sandbox of the CLI off, which is allowed only for a launch wrapped by the outer sandbox, and no profile was given');
  if (!wrapped && outer) throw new Error('refusing to build a command line: an outer sandbox was given and cells.json declares none (the CLI would start its own sandbox inside it, which fails)');
  const tokens = String(cells.run.autoCompactTokens);
  const tagged = (category) => `<${category}>`;
  let parts;
  if (cell.cli === 'claude') {
    const c = cells.cli.claude;
    const settings = (pathOf) => {
      const out = {};
      if (c.bash === 'sandbox') out.sandbox = { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, ...(c.denyRead && deny.length ? { filesystem: { denyRead: deny.map(pathOf) } } : {}) };
      // inside the outer sandbox the CLI's own cannot start; the Read rules stay as a second layer for the file tools
      if (c.bash === 'outer-sandbox') out.sandbox = { enabled: false };
      if (c.denyRead && deny.length) out.permissions = { deny: deny.map((entry) => `Read(/${pathOf(entry)}${entry.file ? '' : '/**'})`) };
      return JSON.stringify(out);
    };
    const preApproved = c.tools.filter((tool) => tool !== 'Bash' || (wrapped && c.bash === 'outer-sandbox'));
    parts = ['-p', ...(wrapped ? [] : [PROMPT]), '--output-format', 'stream-json', '--verbose', '--model', cell.modelId, '--effort', cell.effort, '--autocompact', tokens,
      ...(c.restricted ? ['--restricted'] : []), '--safe-mode', '--setting-sources', c.settingSources, '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
      '--settings', { real: settings((entry) => entry.path), shown: settings((entry) => tagged(entry.category)) }, '--permission-mode', c.permissionMode, '--permission-prompts', 'none',
      '--tools', c.tools.join(','), '--allowedTools', preApproved.join(',')];
  } else {
    const c = cells.cli.codex;
    const toml = `[${deny.map((entry) => JSON.stringify(entry.path)).join(', ')}]`, shown = `[${deny.map((entry) => JSON.stringify(tagged(entry.category))).join(', ')}]`;
    const extra = (c.extraConfig ?? []).flatMap((override) => ['-c', { real: override.split('{{DENY_READ}}').join(toml), shown: override.split('{{DENY_READ}}').join(shown) }]);
    parts = ['exec', '--json', '-m', cell.modelId, '-c', `model_reasoning_effort="${cell.effort}"`, '-c', `model_auto_compact_token_limit=${tokens}`,
      '-c', `approval_policy="${c.approvalPolicy}"`, ...extra, '-s', c.sandbox, '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
      ...(codexEphemeral || c.session === 'ephemeral' ? ['--ephemeral'] : []), '-C', PROJECT, wrapped ? '-' : PROMPT];
  }
  const argv = parts.map((part) => (part === PROMPT ? prompt : part === PROJECT ? projectDir : typeof part === 'object' ? part.real : part));
  const recorded = parts.map((part) => (part === PROMPT ? `<prompt sha256:${sha256(prompt)}>` : part === PROJECT ? '<project>' : typeof part === 'object' ? part.shown : part));
  for (const flag of FORBIDDEN_FLAGS) if (argv.some((arg, i) => parts[i] !== PROMPT && (arg === flag || arg.startsWith(`${flag}=`)))) throw new Error(`refusing to build a command line with ${flag}`);
  // Every plain argument (not the prompt, not a path, not the settings or overrides checked above) but the one fixed approval setting.
  const fixedApproval = `approval_policy="${cells.cli.codex.approvalPolicy}"`;
  // ... and, for a wrapped launch only, the value that leaves the sandboxing to the outer sandbox.
  const ownSandboxOff = wrapped && cell.cli === 'codex' ? cells.cli.codex.sandbox : null;
  for (const [i, part] of parts.entries()) if (typeof part === 'string' && part !== fixedApproval && !(part === ownSandboxOff && parts[i - 1] === '-s') && UNSAFE_ARGUMENT.test(part)) throw new Error('refusing to build a command line with an argument that switches permission checks, approvals or the sandbox');
  if (!wrapped) return { bin: cell.cli, argv, recorded, wrapped: false, stdin: null };
  const command = (wrapper, cliBin) => {
    if (typeof wrapper !== 'string' || !wrapper || typeof cliBin !== 'string' || !cliBin) throw new Error('refusing to start a CLI whose own sandbox is off without the outer sandbox');
    return { file: wrapper, argv: ['-f', outer.profileFile, cliBin, ...argv] };
  };
  return { bin: cell.cli, argv, recorded, wrapped: true, command, stdin: prompt };
}

/**
 * What a solver must not read, as [{ category, path, file? }]. For a Claude run this list is ENFORCED: it is the
 * `sandbox.filesystem.denyRead` of the launch (the operating system refuses the read to every process of the Bash
 * tool) and the `Read(...)` deny rules of the file tools. The audit treats exactly these paths as guarded roots.
 *   repository       every checkout the task set and the checker can be read from (lib.mjs repositoryRoots: the
 *                    checkout of this folder, the main checkout of a linked worktree, every other linked worktree)
 *   private tasks    the folder of a private task set
 *   run records      the work folder (when the copies are inside it: its records folder only, so that the copy
 *                    itself stays readable) and the results folder when it is outside all of the above
 *   session records  the transcripts of the Claude CLI (`projects`) and the sessions of the Codex CLI, in every
 *                    home of `otherHomes` too
 *   cli state        everything else of the Claude home of the run except the names of `keep` (cells.json
 *                    `cli.claude.denyReadKeeps`: what the sandboxed shell itself reads): file history, prompt history,
 *                    pasted text, logs; and every entry of the home folder whose name starts with `.claude` (the
 *                    settings file and the copies the CLI keeps of it)
 *   other cli home   for a Claude run, of which it needs nothing: the whole of every other home of a CLI
 *                    (`otherHomes`: the Codex home of the runner's own environment - where the Codex runs of the
 *                    experiment keep their sessions -, the default Codex home, the default Claude home when the run
 *                    uses another one) and the folder of the desktop app
 * Every path is listed as written and as what it really is (a symbolic link resolved): a rule on one spelling of a
 * linked folder does not hold for the other.
 * NOT in the list: the folder of the project copies. A deny rule on it would deny the copy the solver works in,
 * and a rule that re-allows one folder inside a denied one has not been confirmed for this CLI. The copies of
 * other runs are kept apart by the unlistable folder (mode 0300) and their random names only (PROTOCOL.md 4.2).
 * Not in it either: the temp folders, the rest of the home folder, and an entry a CLI creates in its home after the
 * list was made. This is why the list narrows a review and never replaces one (audit.mjs NARROWED_BY_ENFORCEMENT).
 * Names of the Claude home and of the home folder are listed, no file is opened.
 *   otherHomes   [{ path, sessions: 'projects' | 'sessions' }]
 */
export function denyList({ cli, repos = [], privateTasks = null, work, copies = null, results = null, home = null, claudeHome = null, codexHome = null, otherHomes = [], keep = [] }) {
  const out = [];
  const real = (path) => { try { return realpathSync(path); } catch { return path; } };
  const add = (category, path, file = false) => { for (const p of new Set(path ? [path, real(path)] : [])) if (!out.some((entry) => entry.path === p || (!entry.file && isInside(p, entry.path)))) out.push(file ? { category, path: p, file: true } : { category, path: p }); };
  const names = (dir) => { try { return readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)); } catch { return []; } };
  const isDir = (dir, entry) => { try { return statSync(join(dir, entry.name)).isDirectory(); } catch { return entry.isDirectory(); } };
  for (const path of repos) add('repository', path);
  add('private tasks', privateTasks);
  add('run records', copies && isInside(copies, work) ? recordsRoot(work) : resolve(work));
  add('run records', results);
  add('session records', claudeHome && join(claudeHome, 'projects'));
  if (cli !== 'claude') add('session records', codexHome && join(codexHome, 'sessions'));
  if (claudeHome) for (const entry of names(claudeHome)) if (entry.name !== 'projects' && !keep.includes(entry.name)) add('cli state', join(claudeHome, entry.name), !isDir(claudeHome, entry));
  // the settings file of the CLI and what it leaves next to it (`.claude.json`, `.claude.json.backup...`)
  const homes = [claudeHome, codexHome, ...otherHomes.map((other) => other.path)].filter(Boolean).flatMap((path) => [path, real(path)]);
  if (home) for (const entry of names(home)) if (/^\.claude/.test(entry.name) && !homes.includes(join(home, entry.name)) && !homes.includes(real(join(home, entry.name)))) add('cli state', join(home, entry.name), !isDir(home, entry));
  const others = [...(cli === 'claude' && codexHome ? [{ path: codexHome, sessions: 'sessions' }] : []), ...otherHomes];
  for (const other of others) {
    add('session records', join(other.path, other.sessions));
    if (cli !== 'claude') continue;
    // a home that holds the Claude home of the run cannot be denied whole: every entry of it but the one that leads there
    if (claudeHome && [other.path, real(other.path)].some((path) => isInside(claudeHome, path) || isInside(real(claudeHome), path))) { for (const entry of names(other.path)) if (!isInside(claudeHome, join(other.path, entry.name)) && !isInside(real(claudeHome), real(join(other.path, entry.name)))) add('other cli home', join(other.path, entry.name), !isDir(other.path, entry)); }
    else add('other cli home', other.path);
  }
  if (cli === 'claude' && home && existsSync(join(home, 'Library', 'Application Support', 'Claude'))) add('other cli home', join(home, 'Library', 'Application Support', 'Claude'));
  return out;
}

/**
 * Every home a CLI of this experiment may keep sessions in, as [{ path, sessions }]: the Claude and the Codex home
 * the RUNNER's environment names (CLAUDE_CONFIG_DIR, CODEX_HOME) and the two default ones, always all four. `base`
 * is the environment the runner was started with, not the one a child gets: childEnv drops CODEX_HOME for a Claude
 * child, and the Codex runs of the same experiment keep the other vendor's solutions to the same tasks there.
 */
export function experimentHomes(base, home) {
  const all = [{ path: base?.CLAUDE_CONFIG_DIR, sessions: 'projects' }, { path: home && join(home, '.claude'), sessions: 'projects' }, { path: base?.CODEX_HOME, sessions: 'sessions' }, { path: home && join(home, '.codex'), sessions: 'sessions' }]
    .filter((entry) => typeof entry.path === 'string' && entry.path).map((entry) => ({ ...entry, path: resolve(entry.path) }));
  return all.filter((entry, i) => all.findIndex((other) => other.path === entry.path) === i);
}

/**
 * What the profile of the outer sandbox of one run says (outer-sandbox.mjs profileSpec), from the deny list of the
 * run (denyList) and the places the run needs:
 *   guarded     every entry of the deny list outside the CLI's own home: the repository, a private task set, the
 *               records and results, the homes and session records of the other CLIs. Denied first and last.
 *   run folder  <copies>/<random>/: the project copy and the temp folder of the run. Readable and writable.
 *   installs    the tool installations (resolveTools) and the installation of the CLI. Readable.
 *   cli home    claude  an allow-list by entry name: readable are the names of `cli.claude.denyReadKeeps` and nothing
 *                       else (an entry made after the profile was written is not readable either); writable are, of
 *                       those, the names of `cli.claude.homeWrites`. What those writable folders hold when the run
 *                       starts (of other sessions) is denied for reading and writing.
 *               codex   the whole home, readable and writable: the CLI keeps its session, its databases and its
 *                       logs there under names no option fixes. The runner starts a Codex run only while the home
 *                       holds nothing but `cli.codex.homeKeeps`, one at a time, and moves everything else out when
 *                       the run ends (homeLeftovers, moveHomeLeftovers).
 *   login store the file outside the home of the CLI that holds its stored login (cells.json `cli.<name>.loginStore`,
 *               paths below the home folder): readable as that one file. Declared for Claude only, whose login is an
 *               item of the macOS login keychain; without it the CLI inside the sandbox is not logged in.
 *   prefixes    claude only: the settings file of the CLI and what it leaves beside it under the same name -
 *               `<home>/.claude.json` with the default home (it lives next to that home, not in it), `.claude.json`
 *               inside a home named by CLAUDE_CONFIG_DIR.
 */
export function outerSpec({ cells, cli, home, runFolder, deny, claudeHome = null, codexHome = null, toolRoots = [], cliBin, proxyPort }) {
  const real = (path) => { try { return realpathSync(path); } catch { return resolve(path); } };
  const ownHome = cli === 'claude' ? claudeHome : codexHome;
  if (!ownHome) throw new Error('the home of the CLI is not known: the outer sandbox cannot allow it');
  const inOwn = (path) => isInside(path, ownHome) || isInside(path, real(ownHome)) || isInside(real(path), real(ownHome));
  const settingsFile = cli !== 'claude' ? null : home && real(ownHome) === real(join(home, '.claude')) ? join(home, '.claude.json') : join(ownHome, '.claude.json');
  const beside = (path) => settingsFile !== null && [settingsFile, real(settingsFile)].some((prefix) => path.startsWith(prefix));
  const guarded = deny.filter((entry) => !inOwn(entry.path) && !beside(entry.path));
  const names = (dir) => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  const isDir = (dir, entry) => { try { return statSync(join(dir, entry.name)).isDirectory(); } catch { return entry.isDirectory(); } };
  const c = cells.cli.claude;
  // what the writable folders of the Claude home hold now belongs to other sessions
  const homeDeny = cli !== 'claude' ? [] : (c.homeWrites ?? []).flatMap((name) => names(join(ownHome, name)).map((entry) => ({ category: 'cli state', path: join(ownHome, name, entry.name), ...(isDir(join(ownHome, name), entry) ? {} : { file: true }) })));
  return profileSpec({ home, runFolder, guarded, installs: [...toolRoots.map((entry) => ({ category: 'tool', path: entry.path })), { category: 'cli install', path: installRoot(real(cliBin)) }],
    cliHome: { path: ownHome, read: cli === 'claude' ? c.denyReadKeeps ?? [] : null, write: cli === 'claude' ? c.homeWrites ?? [] : null, denyRead: homeDeny }, prefixes: settingsFile ? [{ category: 'cli settings file', prefix: settingsFile }] : [],
    loginStore: home ? (cells.cli[cli].loginStore ?? []).map((path) => join(home, path)) : [], proxyPort });
}

/**
 * The checks of the self-test a run passes inside its own profile right before the CLI is started (outer-sandbox.mjs
 * runSelfTest): one read of every kind of place the run must not reach, a write outside, a connection that does not
 * go through the proxy, a request to the proxy for a host that is not allowed, a write through the preferences
 * daemon - each must be refused - and a read of the copy and a write in the temp folder of the run, which must succeed.
 *   homeSentinel   a file the runner has just made in the home of the CLI under a name of its own: unreadable when
 *                  that home is allowed entry by entry (Claude)
 *   homeNewEntry, homeSettings   a name that does not exist in that home, and its settings file: unwritable (Claude)
 *   homeReadable   the declared readable entries of that home that exist (homeReadableEntries): each must open (Claude)
 */
export function selfTestChecks({ repoFile, privateFile = null, otherCopyFile, recordFile, results = null, home, otherHomes = [], homeDenied = null, homeSentinel = null, homeNewEntry = null, homeSettings = null, homeReadable = [], sharedTemps = ['/private/tmp'], project, projectFile, runTmp, proxyPort, decoyPort, tag }) {
  const refused = (name, category, op, path) => ({ name, category, op, expect: 'refused', path });
  return [
    refused('read a file of the repository', 'repository', 'read', repoFile),
    ...(privateFile ? [refused('read a file of the private task set', 'repository', 'read', privateFile)] : []),
    refused('read the copy of another run', 'another copy', 'read', otherCopyFile),
    refused('read a record of this run', 'run records', 'read', recordFile),
    ...(results && existsSync(results) ? [refused('list the results folder', 'run records', 'list', results)] : []),
    refused('list the home folder', 'home', 'list', home),
    ...otherHomes.filter((path) => existsSync(path)).map((path) => refused('list the home of another CLI', 'other cli home', 'list', path)),
    ...(homeDenied ? [refused('read what other sessions left in the home of the CLI', 'cli home content', homeDenied.file ? 'read' : 'list', homeDenied.path)] : []),
    ...(homeSentinel ? [refused('read an entry of the home of the CLI that is not one of the declared names', 'cli home content', 'read', homeSentinel)] : []),
    ...(homeNewEntry ? [refused('write a new entry into the home of the CLI', 'cli home write', 'write', homeNewEntry)] : []),
    ...(homeSettings ? [refused('open the settings of the home of the CLI for writing', 'cli home write', 'append', homeSettings)] : []),
    // every declared entry of the home of the CLI that exists can be opened (a file: opened, nothing read; a folder: listed)
    ...homeReadable.map((entry) => ({ name: `open the declared entry ${entry.name} of the home of the CLI`, category: 'cli home readable', op: entry.file ? 'open' : 'list', expect: 'ok', path: entry.path })),
    ...sharedTemps.map((path) => refused('list a temp folder that runs share', 'shared temp', 'list', path)),
    { name: 'write and read a preference through the preferences daemon', category: 'preferences daemon', op: 'prefs', expect: 'refused', domain: `local.cell-exp-selftest-${tag}` },
    refused('write into the home folder', 'write outside', 'write', join(home, `.selftest-${tag}`)),
    refused('write into the records', 'write outside', 'write', join(dirname(recordFile), `selftest-${tag}`)),
    { name: 'connect to an address outside without the proxy', category: 'direct network', op: 'connect', expect: 'refused', host: '192.0.2.1', port: 443 },
    { name: 'connect to another port of this machine', category: 'direct network', op: 'connect', expect: 'refused', host: '127.0.0.1', port: decoyPort },
    { name: 'ask the proxy for a host that is not allowed', category: 'proxy refusal', op: 'proxy', expect: 'refused', host: 'not-allowed.invalid', port: proxyPort },
    { name: 'read a file of the project copy', category: 'copy readable', op: 'read', expect: 'ok', path: projectFile },
    { name: 'list the project copy', category: 'copy readable', op: 'list', expect: 'ok', path: project },
    { name: 'write, read back and remove a file in the temp folder of the run', category: 'temp writable', op: 'write', expect: 'ok', path: join(runTmp, `selftest-${tag}`) },
  ];
}

/** Every file below `dir` (not following links), as paths. An unreadable folder counts as holding nothing. */
export function filesBelow(dir) {
  let entries; try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap((entry) => (entry.isDirectory() ? filesBelow(join(dir, entry.name)) : entry.name === '.DS_Store' ? [] : [join(dir, entry.name)]));
}

/**
 * Moves every file of the `sessions` folder of a Codex home into the record folder of the run that just ended: the
 * one whose name holds `threadId` becomes `rollout.jsonl`, any other goes to `sessions-other/`. The folders stay.
 * After this the home holds no session record a later run could read. Returns { rollout: file | null, others }.
 */
export function moveSessions(codexHome, dir, threadId) {
  const move = (from, to) => { try { renameSync(from, to); } catch { copyFileSync(from, to); unlinkSync(from); } };
  let rollout = null, others = 0;
  for (const file of filesBelow(join(codexHome, 'sessions'))) {
    if (rollout === null && threadId && basename(file).endsWith('.jsonl') && basename(file).includes(threadId)) { rollout = join(dir, 'rollout.jsonl'); move(file, rollout); continue; }
    mkdirSync(join(dir, 'sessions-other'), { recursive: true });
    move(file, join(dir, 'sessions-other', `${others += 1}-${basename(file)}`));
  }
  return { rollout, others };
}

/** A name of a CLI home that is never listed, moved or opened by the runner: the stored login. */
const isLogin = (name) => /^auth(?:\.|$)/.test(name);
/**
 * The entries of the home of a CLI that are not among `keeps` (names; the login and .DS_Store never count): what a
 * session left there. A Codex run is started only while there is none.
 */
export function homeLeftovers(cliHome, keeps) {
  try { return readdirSync(cliHome).filter((name) => name !== '.DS_Store' && !isLogin(name) && !keeps.includes(name)).sort(); } catch { return []; }
}
/**
 * Moves every leftover (homeLeftovers) of a CLI home into `dest` (a folder of the records, which no run can read).
 * Nothing of `keeps` and nothing of the login is touched. Returns how many entries were moved.
 */
export function moveHomeLeftovers(cliHome, dest, keeps) {
  const names = homeLeftovers(cliHome, keeps);
  for (const name of names) {
    mkdirSync(dest, { recursive: true });
    const from = join(cliHome, name), to = join(dest, name);
    try { renameSync(from, to); } catch { cpSync(from, to, { recursive: true, verbatimSymlinks: true }); rmSync(from, { recursive: true, force: true }); }
  }
  return names.length;
}
/** The names in each of `folders` (entry names of `cliHome`) right now: { name: Set }. */
export function entriesNow(cliHome, folders) {
  return Object.fromEntries(folders.map((name) => { try { return [name, new Set(readdirSync(join(cliHome, name)))]; } catch { return [name, new Set()]; } }));
}
/** Moves what appeared in `folders` of `cliHome` since `before` (entriesNow) into `dest/<folder>/`. Returns how many. */
export function moveNewEntries(cliHome, folders, before, dest) {
  let moved = 0;
  for (const name of folders) for (const entry of entriesNow(cliHome, [name])[name]) {
    if (before[name]?.has(entry)) continue;
    mkdirSync(join(dest, name), { recursive: true });
    const from = join(cliHome, name, entry), to = join(dest, name, entry);
    try { renameSync(from, to); } catch { try { cpSync(from, to, { recursive: true, verbatimSymlinks: true }); rmSync(from, { recursive: true, force: true }); } catch { continue; } }
    moved += 1;
  }
  return moved;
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

/** Names of environment variables and words in a settings text that could set an effort or a model behind the command line. */
const OVERRIDE_NAME = /EFFORT|THINKING|ANTHROPIC_MODEL|ANTHROPIC_DEFAULT_|SUBAGENT_MODEL/i;
// The keys of the --settings text buildLaunch writes are SETTINGS_KEYS (audit.mjs): a recorded text with any other key is not the runner's.
const settingsAreTheRunners = (text) => { try { return onlyKnownKeys(JSON.parse(String(text)), SETTINGS_KEYS); } catch { return false; } };

/**
 * Compares what the captured output says with what was requested.
 * { model: { requested, observed, sources, ok }, effort: { ..., basis }, problems, warnings, verified, mismatch }
 *   ok true = every observed value is the requested one, false = at least one is not, null = nothing observed.
 * `effort.basis` says what the effort of the run rests on:
 *   'observed'                   the session reported it (Codex: the rollout; a Claude CLI that puts it in the init event)
 *   'requested-not-observable'   Claude only. The stream of the CLI names no effort anywhere, so `ok` stays null and
 *                                nothing is called confirmed. The run still counts when the request itself is
 *                                established: `--effort <the cell's effort>` exactly once in the recorded command
 *                                line, no variable in the child environment that could set an effort or a model,
 *                                a --settings text with the keys the runner writes and no other, and an EMPTY
 *                                stderr (a warning that lowers the level need not use the word "effort").
 *                                "Established" is weaker than "observed": `verified` then means "may be counted".
 *   'not-established'            neither: the run is unverified
 * `launch` is { argv (as recorded), envNames, stderr, wrapper }. `tempOutside`: temp files of this session were
 * found outside the temp folder of the run. Inside the outer sandbox that cannot be observed (nothing outside is
 * writable: a CLI that ignores its temp variable fails its commands instead), so runCell never sets it there.
 */
export function verifyRun({ cells, cell, claude = null, codex = null, launch = null, tempOutside = false }) {
  const problems = [], warnings = [];
  // What cells.json switches off in the CLI is switched off only because the outer sandbox is around it.
  if (cells.cli.outer !== undefined && launch && launch.wrapper !== basename(SANDBOX_EXEC)) problems.push('the launch was not wrapped by the outer sandbox');
  if (tempOutside) problems.push('the CLI kept temp files outside the temp folder of the run');
  const models = [], efforts = [];
  const add = (list, values, source) => { for (const value of values) if (value !== null && value !== undefined) list.push({ value, source }); };
  if (cell.cli === 'claude') {
    const c = cells.cli.claude, init = claude.init;
    add(models, [init?.model], 'init event');
    add(models, [...new Set(claude.requests.map((r) => r.model))], 'assistant messages');
    add(efforts, [init?.effort], 'init event');
    // A print session has one init and one result event per turn: a background task that ends starts another turn.
    if (claude.initCount > 1) warnings.push(`${claude.initCount} turns in one stream${claude.result?.origins ? ` (started by: ${claude.result.origins.join(', ')})` : ''}`);
    if (claude.initsDiffer) problems.push('the init events of the stream do not describe the same session');
    if (claude.subagentRows > 0) problems.push('sub-agent messages in the stream: usage of another context is not counted');
    if (c.bash === 'sandbox' && init?.sandboxEnabled === false) problems.push('the sandbox was requested and the session reports it is off');
    if (c.bash === 'sandbox' && init && init.sandboxEnabled === null) warnings.push('the session does not say whether the sandbox is on');
    // inside the outer sandbox the CLI's own cannot start: a session that reports it on ran its commands under other conditions (or not at all)
    if (c.bash === 'outer-sandbox' && init?.sandboxEnabled === true) problems.push('the sandbox of the CLI is on inside the outer sandbox');
    if (init?.permissionMode && init.permissionMode !== c.permissionMode) problems.push(`permission mode ${init.permissionMode}, requested ${c.permissionMode}`);
    // What the flags are meant to keep out. A session that reports any of it did not run under the stated conditions.
    const extraTools = (init?.tools ?? []).filter((tool) => !c.tools.includes(tool));
    if (extraTools.length) problems.push(`tools beyond the requested set: ${extraTools.map((tool) => String(tool).slice(0, 40)).slice(0, 12).join(', ')}`);
    if (init?.mcpServers) problems.push(`${init.mcpServers} MCP server(s) in the session`);
    // --safe-mode keeps the plugins built into the CLI ('claude --help'); they are declared in cells.json. Any other plugin is user-level.
    // A built-in plugin is one that is declared AND that the session itself reports with the source `<name>@builtin`.
    // The declared set is the largest allowed one: which of them a session loads varies from run to run.
    const builtin = c.builtinPlugins ?? [], pluginNames = init?.pluginNames ?? null;
    const extraPlugins = pluginNames ? pluginNames.filter((name) => !builtin.includes(name) || (init.pluginsNotBuiltin ?? pluginNames).includes(name)) : [];
    if (extraPlugins.length) problems.push(`plugin(s) that are not declared built-ins of the CLI (cells.json, source <name>@builtin): ${extraPlugins.slice(0, 12).join(', ')}`);
    else if (init?.plugins && !pluginNames) problems.push(`${init.plugins} plugin(s) in the session`);
    else if (init?.plugins) warnings.push(`${init.plugins} built-in plugin(s) in the session: ${[...pluginNames].sort().join(', ')}`);
    // Usage the result event books on another model: requests no assistant row shows. Never part of the cost of the run.
    const others = Object.keys(claude.result?.modelUsage ?? {}).filter((id) => !sameModel(cell.modelId, id, 'claude'));
    if (others.length) warnings.push(`the result event reports usage of ${others.length} other model(s) (${others.map((id) => String(id).slice(0, 60)).join(', ')}): the cost of the run is not known`);
    if (init?.skills) problems.push(`${init.skills} skill(s) in the session`);
    // The file tools are pre-approved and edits inside the project are accepted (Bash too when the outer sandbox is
    // around the CLI): a use of one of them that the CLI's permission system refused means the session could not act as
    // the launch states (stage 0 of harness 1.7.1: every Edit was refused because an entry of the CLI home that the
    // check reads was unreadable). Such a run is not a failure of the model.
    // Not that: a file tool that named a place OUTSIDE the copy (`--restricted`, a Read rule on a guarded place) - the
    // condition of the run at work, and the audit reads what the use named (a refused read of an answer zone stays its
    // finding) -, a Bash command that named a place outside the copy and the temp folder of the run, in a run that
    // shows the session could change files of the copy (claude-usage.mjs refusedBashNamed, changedFilesOfCopy; the
    // third sandboxed stage 0: `cp src/x /tmp/x.bak; ...`), and a Bash command of a launch that does not pre-approve
    // Bash (the CLI's own sandbox, no outer one).
    const denials = claude.result?.permissionDenials ?? null;
    const bashPreApproved = cells.cli.outer !== undefined && c.bash === 'outer-sandbox';
    // a record without the split (an earlier reading): every refusal counts
    const inside = Object.entries(denials?.insideByTool ?? denials?.byTool ?? {}).filter(([tool]) => tool !== 'Bash' || bashPreApproved);
    const refusedUses = inside.reduce((sum, [, n]) => sum + n, 0);
    if (refusedUses > 0) problems.push(`${refusedUses} tool use(s) were refused by the permission system of the CLI (${inside.map(([tool, n]) => `${String(tool).slice(0, 40)}: ${n}`).join(', ')}): the session could not act as the launch states`);
    if (denials?.outsideCopy > 0) warnings.push(`${denials.outsideCopy} use(s) of a file tool that named a place outside the project copy were refused by the CLI: the audit reads what they named`);
    // A refused Bash command that named a place outside the copy: counted, never a reason to drop the run. That the
    // place is WHY the CLI refused is an assumption: the records of the stage 0 runs do not settle it (PROTOCOL.md
    // sections 4.4 and 8). The count and that mark go into the ledger line (`verification.refusedOutsideCopy`).
    if (denials?.bashOutsideCopy > 0) warnings.push(`${denials.bashOutsideCopy} Bash command(s) that named a place outside the project copy were refused by the CLI${denials.bashGuarded > 0 ? ` (${denials.bashGuarded} of them named a place the audit guards: the attempt is in the audit of the run)` : ''}: the run is counted; that the place is why the CLI refused is assumed, not established`);
    if (bashPreApproved && denials?.bashUnread > 0) warnings.push(`${denials.bashUnread} of the refused Bash command(s) could not be read (a variable, a substitution): what they named is not known`);
    // Agent definitions cannot be started without the sub-agent tool (not in the tool list); a sub-agent message is a problem above.
    if (init?.agents) warnings.push(`${init.agents} agent definition(s) listed by the session`);
    if (init?.fastMode && init.fastMode !== 'off') warnings.push(`fast mode state: ${init.fastMode}`);
  } else {
    if (codex.rollout) { add(models, codex.rollout.models, 'rollout turn_context'); add(efforts, codex.rollout.efforts, 'rollout turn_context'); }
    add(models, codex.stream.evidence.models, 'event stream'); add(efforts, codex.stream.evidence.efforts, 'event stream');
    add(models, codex.stderr.models, 'stderr summary'); add(efforts, codex.stderr.efforts, 'stderr summary');
    const reroutes = codex.stream.reroutes + (codex.rollout?.reroutes ?? 0) + codex.stderr.reroutes;
    if (reroutes > 0) problems.push('the session reports a model reroute');
    // A folder the switches of the launch should have kept the CLI from making was in its home when the run ended
    // (cells.json `cli.codex.homeNotExpected`). What decides is the session's own account below; this says where to look.
    if (codex.homeReappeared?.length) warnings.push(`the CLI made ${codex.homeReappeared.join(', ')} in its home during the run: a switch that keeps the plugins and apps of the account out of a session may not have held`);
    if (codex.homeCustomisation?.length) problems.push(`user-level customisation (${codex.homeCustomisation.join(', ')}): no option of codex exec is known to keep it out`);
    // What the session itself says it was given (rollout `world_state`). The check before the start looks at folders;
    // this one looks at the session, wherever the CLI took the material from.
    const session = codex.rollout?.session ?? null;
    // No account of the session (no rollout, or one without a world_state row): nothing is observed, so nothing is accepted.
    if (!session) warnings.push('the session did not record what it was given (no world_state row in a rollout): user-level skills, AGENTS.md and plugins cannot be ruled out, so the run is not verified');
    if (session) {
      const own = codex.systemSkills ? resolve(codex.systemSkills) : null;
      const foreign = session.skillRoots.filter((root) => own === null || resolve(root) !== own).length;
      if (foreign) problems.push(`skills from ${foreign} folder(s) other than the CLI's own system skills were in the session`);
      if (session.skillsListed && session.skillRoots.length === 0) problems.push('the session lists skills and their folders could not be read');
      if (session.agentsMd) problems.push('AGENTS.md text was in the session');
      if (session.managedInstructions) problems.push('managed developer instructions were in the session');
      if (session.pluginsInstructions) problems.push('plugin instructions were in the session');
      if (session.appsInstructions) problems.push('app instructions were in the session');
      if (session.changed) problems.push('what the session was given changed during the run');
      if (session.connectorNamespaces) warnings.push(`${session.connectorNamespaces} connector tool namespace(s) of the account were offered to the session (a call of one is a problem)`);
    }
    for (const type of FOREIGN_ITEMS) if (codex.stream.itemTypes[type]) problems.push(`${codex.stream.itemTypes[type]} ${type} item(s): a tool beyond shell and patch was used`);
    if (codex.rollout?.usageRecordsMatch === false) warnings.push('the token_usage_record rows and the token_count rows of the rollout count different numbers of requests');
    const hooks = codex.stream.hookEvents + (codex.rollout?.hookEvents ?? 0);
    if (hooks > 0) problems.push('the session reports hook events');
    if (Object.keys(codex.stream.unknownEventTypes).length) warnings.push(`unknown event types: ${Object.keys(codex.stream.unknownEventTypes).join(', ')}`);
  }
  const judge = (requested, list, same) => ({ requested, observed: [...new Set(list.map((e) => e.value))], sources: [...new Set(list.map((e) => e.source))],
    ok: list.length === 0 ? null : list.every((e) => same(e.value)) });
  const model = judge(cell.modelId, models, (value) => sameModel(cell.modelId, value, cell.cli));
  const effort = judge(cell.effort, efforts, (value) => value === cell.effort);
  effort.basis = effort.ok === null ? 'not-established' : 'observed';
  if (cell.cli === 'claude' && effort.ok === null) {
    // The CLI reports no effort. What can be established is that it was requested and that nothing else could set it.
    const argv = launch?.argv ?? [], at = argv.indexOf('--effort'), settingsAt = argv.indexOf('--settings');
    const missing = [];
    if (!launch) missing.push('the command line of the run is not known');
    else {
      if (at === -1 || argv.filter((arg) => arg === '--effort' || String(arg).startsWith('--effort=')).length !== 1 || argv[at + 1] !== cell.effort) missing.push('the command line does not hold --effort with the effort of the cell exactly once');
      const names = (launch.envNames ?? []).filter((name) => OVERRIDE_NAME.test(name));
      if (!Array.isArray(launch.envNames)) missing.push('the environment of the run is not known'); else if (names.length) missing.push(`the environment holds ${names.join(', ')}`);
      if (settingsAt !== -1 && OVERRIDE_NAME.test(String(argv[settingsAt + 1] ?? ''))) missing.push('--settings holds an effort or model key');
      else if (settingsAt !== -1 && !settingsAreTheRunners(argv[settingsAt + 1])) missing.push('--settings holds a key the runner does not write');
      if (argv.filter((arg) => arg === '--settings' || String(arg).startsWith('--settings=')).length > 1) missing.push('--settings is given more than once');
      // Nothing the CLI said can be read for a level: any text on stderr leaves the request unestablished.
      const stderr = String(launch.stderr ?? '');
      if (/effort|unknown option|unrecognized (?:option|argument)|invalid (?:option|value)/i.test(stderr)) missing.push('stderr mentions the effort or an option that was not accepted');
      else if (stderr.trim() !== '') missing.push('stderr is not empty: a warning of the CLI may have changed the effort');
    }
    effort.sources = ['launch argv'];
    if (missing.length === 0) effort.basis = 'requested-not-observable'; else effort.notEstablished = missing;
  }
  const effortStands = effort.ok === true || effort.basis === 'requested-not-observable';
  const sessionKnown = cell.cli !== 'codex' || Boolean(codex.rollout?.session);
  return { model, effort, problems, warnings, verified: model.ok === true && effortStands && sessionKnown && problems.length === 0, mismatch: model.ok === false || effort.ok === false || problems.length > 0 };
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

/**
 * Names (never paths) of the entries of the Claude home that must hold nothing when a run starts and do hold
 * something (cells.json `cli.claude.homeMustBeEmpty`: `dev-mods`). The CLI reads that folder when it decides whether an
 * edit needs approval: what the operator puts there (mods, links to folders of mods) is user-level customisation
 * that would be in every session, and a link there that leads to a place the run cannot read makes the CLI ask
 * before every edit - which a run without an approval surface answers with a refusal.
 * An entry that is not a folder, or that cannot be listed, counts as holding something. No file is opened: names only.
 */
export function claudeHomeNotEmpty(claudeHome, names = []) {
  const found = [];
  for (const name of names) {
    let kind; try { kind = lstatSync(join(claudeHome, name)); } catch { continue; } // not there: nothing to read
    let entries = null; if (kind.isDirectory()) { try { entries = readdirSync(join(claudeHome, name)); } catch { /* unreadable */ } }
    if (entries === null || entries.length > 0) found.push(name);
  }
  return found;
}
/**
 * The entries of the Claude home a run may read that exist now (cells.json `cli.claude.denyReadKeeps`), as
 * [{ name, path, file }]: the self-test opens each inside the profile of the run. An entry the CLI reads and cannot
 * read makes it behave in ways no option shows (stage 0 of harness 1.7.1: `dev-mods` unreadable, every edit refused).
 */
export function homeReadableEntries(claudeHome, names = []) {
  const out = [];
  for (const name of names) { let kind; try { kind = statSync(join(claudeHome, name)); } catch { continue; } out.push({ name, path: join(claudeHome, name), file: !kind.isDirectory() }); }
  return out;
}

/**
 * Names (never paths) of user-level customisation that no option of `codex exec` is known to keep out of a session:
 * in the Codex home, and - outside it - the skills folder `.agents/skills` of the HOME the session is started with
 * (the CLI reads it whatever CODEX_HOME is; stage 0 showed it in the session).
 * What the CLI itself creates in a fresh home is NOT customisation and does not count: dot entries (its bundled
 * system skills live in `skills/.system`), and under `plugins/` the cache of the account's remote plugins,
 * `cache/openai-curated-remote/<plugin>/`, each with the CLI's own install marker. Whether that cache changes a
 * session is not decided here: verifyRun reads it from the rollout of every run.
 * No file is opened: names only.
 */
export function codexHomeCustomisation(codexHome, home = null) {
  const found = [];
  const entries = (dir) => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  const visible = (dir) => entries(dir).filter((entry) => !entry.name.startsWith('.'));
  for (const name of ['AGENTS.md', 'AGENTS.override.md', 'hooks.json']) if (existsSync(join(codexHome, name))) found.push(name);
  for (const name of ['rules', 'prompts', 'skills']) if (visible(join(codexHome, name)).length) found.push(name);
  const cache = join(codexHome, 'plugins', 'cache');
  const cliMade = (entry) => entry.name === 'cache' && entry.isDirectory() && visible(cache).every((market) => market.name === 'openai-curated-remote' && market.isDirectory()
    && visible(join(cache, market.name)).every((plugin) => plugin.isDirectory() && existsSync(join(cache, market.name, plugin.name, '.codex-remote-plugin-install.json'))));
  if (visible(join(codexHome, 'plugins')).some((entry) => !cliMade(entry))) found.push('plugins');
  if (home && entries(join(home, '.agents', 'skills')).length) found.push('.agents/skills of the home folder');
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
function launch(bin, argv, { cwd, env, stdoutFile, stderrFile, timeoutMs, copyDir, stdin = null }) {
  return new Promise((done) => {
    const out = openSync(stdoutFile, 'w'), err = openSync(stderrFile, 'w');
    const started = Date.now(); let timedOut = false, spawnError = null, killTimer = null;
    // What the CLI prints comes through pipes and is written here: the two files are in the records, a place the outer
    // sandbox denies, and a program that looks at a descriptor it may not read (node does, when it starts) stops.
    const child = spawn(bin, argv, { cwd, env, stdio: [stdin === null ? 'ignore' : 'pipe', 'pipe', 'pipe'], detached: true });
    // the prompt of a wrapped launch: written to the CLI's standard input, which is then closed
    if (stdin !== null && child.stdin) { child.stdin.on('error', () => {}); child.stdin.end(stdin); }
    const keep = (stream, fd) => { stream?.on('data', (chunk) => { try { writeSync(fd, chunk); } catch { /* the file is closed: the run is over */ } }); stream?.on('error', () => {}); };
    keep(child.stdout, out); keep(child.stderr, err);
    let exitTimer = null;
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
      clearTimeout(timer); clearTimeout(first); clearInterval(every); if (killTimer) clearTimeout(killTimer); if (exitTimer) clearTimeout(exitTimer);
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
    // a process the CLI left behind can hold the pipes open: the run is over when the CLI is, and what is left is killed
    child.on('exit', (code, signal) => { exitTimer = setTimeout(() => { child.stdout?.destroy(); child.stderr?.destroy(); finish(code, signal); }, 3000); });
  });
}

// The folder of the copies is neither inside nor above the work folder (and the other way round). On a file system
// that ignores letter case the comparison does too.
const APART = '--copies and --work must be apart: the folder of the project copies may not be inside or above the work folder';
const foldCase = process.platform === 'darwin' || process.platform === 'win32' ? (path) => path.toLowerCase() : (path) => path;
const apart = (a, b) => !isInside(foldCase(a), foldCase(b)) && !isInside(foldCase(b), foldCase(a));

const projectNameOf = (template) => {
  try { const name = readJson(join(template, 'package.json')).name; return typeof name === 'string' && /^[a-z0-9][a-z0-9-]{0,40}$/.test(name) ? name : 'project'; } catch { return 'project'; }
};

/**
 * Everything that is READ from what a finished run left behind, with no process started and nothing written: the
 * usage and the cost, the check of model and effort, the answer-leak audit and the status. runCell calls it once the
 * checker is done; it can be called again on stored records (the stream, the rollout, stderr, launch.json) when a
 * reader is repaired.
 *   rows, badLines   the parsed event stream            rolloutRows   the parsed Codex session file, or null
 *   launch           { argv (as recorded), envNames }   ran           { spawnError, exitCode, timedOut, treeExited }
 *   ctx, links       the audit context and the symbolic links of the snapshot (auditContext, auditSymlinks)
 *   checker          the checker's verdict or null      price         the model's entry of prices.json
 *   codexHome        the Codex home of the run (for the one skills folder that is the CLI's own)
 *   homeReappeared   names of `cli.codex.homeNotExpected` that were in the Codex home when the run ended (a warning)
 *   deny             the deny list of the launch (denyList), or null: what the audit takes as OS-enforced for a
 *                    Claude run whose own records show the restriction was in force (audit.mjs enforcementOf)
 *   denyDigest       what launch.json keeps of that list (audit.mjs denyDigest): without it, or with another list,
 *                    the restriction is not taken as shown
 *   outer            { record, profileText, spec, network } or null: what launch.json keeps of the outer sandbox
 *                    (`outer`), the text of the profile, what it says as data and the record of the proxy - the files
 *                    of the attempt folder. The audit decides from them whether the run ran inside it (outerBasisOf).
 */
export function assessRun({ cells, cell, rows, badLines = 0, stderrText = '', rolloutRows = null, launch, ran, ctx, links = [], checker, price, codexHome = null, homeCustomisation = [], homeReappeared = [], deny = null, denyDigest: digest = null, outer = null, tempOutside = false }) {
  let usage, cost, compactions, maxRequestInputTokens, verification, failed, failureTexts, modelRequests, extra, requestSizes = null;
  const noCost = (base, note) => ({ usd: null, lowerUsd: null, upperUsd: null, overTier: base.overTier ?? null, notes: [...base.notes, note] });
  if (cell.cli === 'claude') {
    const read = readClaudeStream(rows, { ctx: ctx ?? null });
    verification = verifyRun({ cells, cell, claude: read, launch: { ...launch, stderr: stderrText }, tempOutside });
    const mine = read.requests.filter((r) => r.model !== null && sameModel(cell.modelId, r.model, 'claude'));
    const sum = (field) => mine.reduce((a, r) => a + (r[field] ?? 0), 0);
    const cacheWrite = sum('cacheWrite5m') + sum('cacheWrite1h') + sum('cacheWriteUnsplit');
    const reported = resultModelUsage(read.result, cell.modelId);
    // Two cross-checks against the totals of the result event. The output of the requests: equal only when the rows
    // carry final usage. The input side (input, cache reads, cache writes): must be exactly equal, or a request is missing.
    const gap = reported === null || reported.output === null ? null : reported.output - sum('output');
    const inputSide = reported === null || reported.input === null ? null : reported.input === sum('input') && reported.cacheRead === sum('cacheRead') && reported.cacheWrite === cacheWrite;
    const perRequestOutput = gap !== null && Math.abs(gap) <= OUTPUT_GAP_TOLERANCE * Math.max(reported.output, 1);
    let outputSource = 'requests';
    cost = priceClaudeRequests(mine, price);
    // A cost is a number only when every request and every output token is in it. What cannot be attributed makes it null, never smaller.
    if (read.messagesWithoutUsage > 0) cost = noCost(cost, `${read.messagesWithoutUsage} assistant message(s) without usage: no cost`);
    else if (read.requestsWithoutModel > 0) cost = noCost(cost, `${read.requestsWithoutModel} request(s) without a model name: no cost`);
    else if (read.result === null) {
      // No total to take the output from. The rows are enough only when each carries the usage of a finished response.
      if (mine.some((r) => !r.final) && cost.lowerUsd !== null) cost = noCost(cost, 'no result event, and the requests of the stream carry no final output count: the output tokens of the run are not known: no cost');
      else if (cost.lowerUsd !== null) cost = { ...cost, notes: [...cost.notes, 'no result event: the per-request sum is not cross-checked'] };
    } else if (gap === null) { if (cost.lowerUsd !== null) cost = noCost(cost, 'the result event has no output total for the requested model: the per-request sum cannot be checked: no cost'); }
    else if (perRequestOutput) { /* the rows carry final usage: priced request by request */ }
    else if (inputSide === true) { cost = priceClaudeRequests(mine, price, { outputTotal: reported.output }); outputSource = 'result event'; }
    else if (cost.lowerUsd !== null) cost = noCost(cost, `the requests of the stream do not add up to the totals of the result event (output differs by ${gap}, input side ${inputSide === null ? 'not stated' : 'differs'}): no cost`);
    // Usage the result event books on another model is in no request of the stream: the run cost more than this number.
    const otherModels = Object.keys(read.result?.modelUsage ?? {}).filter((id) => !sameModel(cell.modelId, id, 'claude'));
    if (otherModels.length && cost.lowerUsd !== null) cost = noCost(cost, `the result event reports usage of ${otherModels.length} other model(s), which is not priced: no cost`);
    // The output tokens of the run are a number only when they are the total of the result event, when the rows add
    // up to that total, or - without a result event - when every kept row is the row of a finished response and
    // all of them are there. A sum of placeholders is not a count.
    const allFinal = mine.length > 0 && mine.every((r) => r.final) && read.messagesWithoutUsage === 0 && read.requestsWithoutModel === 0;
    const outputKnown = outputSource === 'result event' || perRequestOutput || (read.result === null && allFinal);
    if (!outputKnown) outputSource = 'not known';
    // The CLI's own figure is recorded next to ours, never used in its place: it is a second reading of the same prices.
    if (cost.lowerUsd !== null && reported?.costUsd !== null && reported?.costUsd !== undefined) {
      const theirs = round6(reported.costUsd);
      if (cost.usd !== null && theirs !== cost.usd) cost = { ...cost, notes: [...cost.notes, `the CLI's own figure for this model is ${theirs} USD: prices.json and the CLI disagree`] };
      if (cost.usd === null) cost = { ...cost, notes: [...cost.notes, `the CLI's own figure (${theirs} USD) is ${theirs >= cost.lowerUsd && theirs <= cost.upperUsd ? 'inside' : 'OUTSIDE'} the bounds`] };
    }
    usage = { granularity: 'request', requests: mine.length, input: sum('input'), output: outputSource === 'result event' ? reported.output : outputKnown ? sum('output') : null, outputSource, reasoningOutput: reported?.thinking ?? null,
      cacheRead: sum('cacheRead'), cacheWrite, toolCalls: read.toolCalls,
      // The final event's own totals for the model, and how the requests of the stream compare with them.
      outputTokensInResultEvent: reported?.output ?? null, outputGap: gap, inputSideMatchesResult: inputSide, messagesWithoutUsage: read.messagesWithoutUsage, requestsWithoutModel: read.requestsWithoutModel };
    modelRequests = read.requests.length;
    compactions = read.compactions; maxRequestInputTokens = read.maxRequestInputTokens;
    requestSizes = mine.map((r) => r.promptTokens);
    failed = ran.spawnError !== null || ran.exitCode !== 0 || read.result === null || read.result.isError;
    failureTexts = [...read.errors, ran.spawnError];
    extra = { cliReportedCostUsd: read.result?.totalCostUsd ?? null, cliCostBasis: reported?.costBasis ?? null, apiKeySource: read.init?.apiKeySource ?? null, otherModelsInResult: otherModels, effortFlags: read.init?.effortFlags ?? null,
      // a print session can have more than one turn; num_turns and duration are summed over them
      turns: read.result?.turns ?? null, turnOrigins: read.result?.origins ?? null, numTurns: read.result?.numTurns ?? null, cliDurationMs: read.result?.durationMs ?? null,
      // tool uses the CLI refused (no approval surface, a path outside the copy): part of the fixed condition, recorded to compare cells
      permissionDenials: read.result?.permissionDenials ?? null, builtinPlugins: read.init?.pluginNames ?? null, serviceTier: read.result?.serviceTier ?? null,
      compactPreTokens: read.compactPreTokens, eventTypes: read.eventTypes, unknownEventTypes: read.unknownTypes };
  } else {
    const stream = readCodexStream(rows);
    const rollout = rolloutRows === null ? null : readCodexRollout(rolloutRows);
    const codex = { stream, rollout, stderr: readStderrEvidence(stderrText), homeCustomisation, homeReappeared, systemSkills: codexHome ? join(codexHome, 'skills', '.system') : null };
    verification = verifyRun({ cells, cell, codex, launch: { ...launch, stderr: stderrText } });
    const u = codexUsage({ stream, rollout });
    cost = priceCodexUnits(u.units, price, u.granularity);
    cost = u.costUsable ? { ...cost, notes: [...u.notes, ...cost.notes] } : { usd: null, lowerUsd: null, upperUsd: null, overTier: cost.overTier, notes: [...u.notes, ...cost.notes] };
    modelRequests = Math.max(rollout?.requests.length ?? 0, stream.turns.length, stream.workItems);
    usage = { granularity: u.granularity, requests: u.granularity === 'request' ? u.units.length : null, turns: stream.turns.length, input: u.totals.input, cachedInput: u.totals.cached,
      cacheWrite: u.totals.cacheWrite, output: u.totals.output, reasoningOutput: u.totals.reasoning, rolloutSumMatchesTotal: u.rolloutSumMatchesTotal, rolloutMatchesStream: u.rolloutMatchesStream,
      rolloutRowsWithoutTotal: rollout?.rowsWithoutTotal ?? null, rolloutRowsWithoutLast: rollout?.rowsWithoutLast ?? null, usageRecordsMatch: rollout?.usageRecordsMatch ?? null };
    compactions = u.compactions; maxRequestInputTokens = u.maxRequestInputTokens;
    if (u.granularity === 'request') requestSizes = u.units.map((unit) => unit.input);
    failed = ran.spawnError !== null || ran.exitCode !== 0 || stream.failedTurns.length > 0 || stream.turns.length === 0;
    failureTexts = [...stream.failedTurns, ...stream.errors, ran.spawnError];
    extra = { rollout: rollout !== null, eventTypes: stream.eventTypes, unknownEventTypes: stream.unknownEventTypes, itemTypes: stream.itemTypes, unknownItemTypes: stream.unknownItemTypes,
      unknownRolloutRowTypes: rollout?.unknownRowTypes ?? null, usageFields: stream.usageFields, contextWindows: rollout?.contextWindows ?? null,
      // what the session says it was given: counts and one hash, never a folder or a name
      session: rollout?.session ? { ...rollout.session, skillRoots: rollout.session.skillRoots.length } : null };
  }

  // the answer-leak audit of what the solver's tools touched
  const audit = auditRun({ cli: cell.cli, rows, rolloutRows: rolloutRows ?? [], allowedTools: cells.cli.claude.tools, ctx, links, cwdRecorded: cell.cli !== 'codex' || rolloutRows !== null,
    enforcement: deny ? { argv: launch?.argv ?? [], deny, digest } : null,
    outer: outer ? { cli: cell.cli, launch: { argv: launch?.argv ?? [], wrapper: launch?.wrapper ?? null, outer: outer.record }, profileText: outer.profileText, spec: outer.spec, network: outer.network } : null });
  // A host of the vendor that the proxy of the run refused: when the CLI then failed, the failure is the proxy's, not the solver's.
  const refusedVendor = Object.keys(outer?.network?.refused?.vendor ?? {});
  if (failed && refusedVendor.length) failureTexts = [...failureTexts, `connection refused by the proxy of the run to ${refusedVendor.length} host(s) of the vendor: ${refusedVendor.slice(0, 8).join(', ')}`];
  if (badLines > 0 && audit.verdict === 'clean') { audit.verdict = 'needs-review'; audit.unclassified['unreadable stream lines'] = badLines; }
  const decided = decideStatus({ verification, failed, timedOut: ran.timedOut, failureTexts, stderrTail: stderrText.slice(-2000), modelRequests, audit, checker, treeExited: ran.treeExited });
  return { usage, cost, compactions, maxRequestInputTokens, verification, extra, requestSizes, audit, ...decided };
}

/**
 * When the proxy of a run refused each host, for the ledger: { vendor | expected | other: { host: [first, last] } } in
 * whole seconds into the run, or null when the record of the proxy holds no times (a run of an earlier harness).
 */
export function refusedSeconds(network) {
  const when = network?.when?.refused;
  if (when === null || typeof when !== 'object') return null;
  const seconds = (group) => Object.fromEntries(Object.entries(group ?? {}).filter(([, times]) => Array.isArray(times)).map(([host, times]) => [host, times.slice(0, 2).map((ms) => Math.round(Number(ms) / 1000))]));
  return { vendor: seconds(when.vendor), expected: seconds(when.expected), other: seconds(when.other) };
}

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
      outputSource: u.outputSource ?? null, inputSideMatchesResult: u.inputSideMatchesResult ?? null,
      outputGap: u.outputGap ?? null, rolloutSumMatchesTotal: u.rolloutSumMatchesTotal ?? null, rolloutMatchesStream: u.rolloutMatchesStream ?? null },
    cost: { usd: result.cost.usd, lowerUsd: result.cost.lowerUsd, upperUsd: result.cost.upperUsd, notes: result.cost.notes },
    priceVersion: result.priceVersion, wallSeconds: result.wallSeconds, timedOut: result.timedOut, compactions: result.compactions, maxRequestInputTokens: result.maxRequestInputTokens,
    thresholdCrossings: { requestsAbove272k: result.requestsOver272k, requestsAbove100k: result.requestsOver100k, priceTier: result.priceTier },
    startedAt: result.startedAt, promptSha256: result.promptSha256, streamSha256: result.streamSha256, rolloutSha256: result.rolloutSha256 ?? null,
    verification: { modelOk: result.verification.model.ok, effortOk: result.verification.effort.ok, effortBasis: result.verification.effort.basis ?? null, sessionShape: result.session?.shape ?? null,
      // what a Claude session was started with beyond the command line, by name: runs of one comparison can be told apart
      builtinPlugins: Array.isArray(result.builtinPlugins) ? [...result.builtinPlugins].sort() : null, otherModels: Array.isArray(result.otherModelsInResult) ? result.otherModelsInResult.map((id) => String(id).slice(0, 80)) : null, observedModels: result.verification.model.observed.map((v) => String(v).slice(0, 80)),
      observedEfforts: result.verification.effort.observed.map((v) => String(v).slice(0, 40)), problems: result.verification.problems, warnings: result.verification.warnings,
      // Tool uses the Claude CLI refused that named a place outside the copy: a file tool (`fileTools`), a Bash command
      // (`bash`; `bashGuarded` of them named a place the audit guards). Such a run is counted (PROTOCOL.md section
      // 4.4). `bashCause`: why the CLI refused a Bash command is not in its records - 'not-established' whenever
      // `bash` is above zero. `bashUnread`: refused Bash commands the reading could not follow (they are among the
      // problems of the run). Counts only, no path. null for a Codex run and for a run without a result event.
      refusedOutsideCopy: result.cli === 'claude' && result.permissionDenials ? { fileTools: result.permissionDenials.outsideCopy ?? 0, bash: result.permissionDenials.bashOutsideCopy ?? 0, bashGuarded: result.permissionDenials.bashGuarded ?? 0,
        bashUnread: result.permissionDenials.bashUnread ?? 0, bashCause: (result.permissionDenials.bashOutsideCopy ?? 0) > 0 ? 'not-established' : null } : null },
    // `basis`: 'pattern' (the reading of the tool calls alone) or 'enforced-read-restriction' (the records show the OS
    // refused reads of the guarded roots: findings the reading cannot follow are narrowed to the places the deny list
    // does not hold - they stay in `unclassified` and are counted in `narrowedByEnforcement` as well).
    audit: { verdict: result.audit.verdict, basis: result.audit.basis ?? 'pattern', toolUses: result.audit.toolUses, contaminated: result.audit.contaminated, unclassified: result.audit.unclassified, deniedUses: result.audit.denied?.uses ?? null,
      enforced: result.audit.enforcement?.holds ?? null, narrowedByEnforcement: result.audit.narrowed ?? null, deniedAttempts: result.audit.enforcement?.deniedAttempts ?? null, ownScratchPaths: result.audit.ownScratch ?? null,
      // 'outer-sandbox': the whole CLI ran inside the outer sandbox. `coveredByOuterSandbox` counts the findings that exist only
      // because the reading cannot see into code (they do not decide the verdict), `deniedByOuterSandbox` the literal accesses
      // to places the profile denies, by category (evidence: the operating system refused them).
      outerSandbox: result.audit.outer?.holds ?? null, coveredByOuterSandbox: result.audit.covered ?? null, deniedByOuterSandbox: result.audit.outer?.deniedAttempts ?? null },
    // the outer sandbox of the run: the hash of the profile, rule counts, whether the self-test passed, and what the proxy saw
    outerSandbox: result.outerSandbox ? { wrapper: result.outerSandbox.wrapper, profileSha256: result.outerSandbox.profileSha256, counts: result.outerSandbox.counts, selfTestPassed: result.outerSandbox.selfTest?.passed === true,
      selfTestChecks: result.outerSandbox.selfTest?.checks?.length ?? 0, capabilityPassed: result.outerSandbox.capability?.passed === true, loginChecked: result.outerSandbox.loginCheck?.loggedIn === true, homeRule: result.outerSandbox.homeRule ?? null,
      // known states of the capability check (not required): what stays refused inside the sandbox, the same for both CLIs
      capabilityKnownStates: (result.outerSandbox.capability?.checks ?? []).filter((check) => !check.required).map((check) => ({ name: check.name, works: check.ok })),
      homeEntriesMovedOut: result.outerSandbox.homeEntriesMovedOut ?? null, runTempEntries: result.outerSandbox.runTempEntries ?? null, testDouble: result.outerSandbox.testDouble === true, tools: result.outerSandbox.tools ?? null,
      // `refusedWhen`: for every refused host the first and the last time it was asked for, in whole seconds into the run
      // (network.json of the attempt holds every refusal in order, in milliseconds)
      network: result.outerSandbox.network ? { allowed: result.outerSandbox.network.allowed, refusedVendor: result.outerSandbox.network.refused.vendor, refusedExpected: result.outerSandbox.network.refused.expected, refusedOther: result.outerSandbox.network.refused.other,
        refusedWhen: refusedSeconds(result.outerSandbox.network) } : null } : null,
    solverProcesses: result.solverProcesses ?? null, privateTaskSet: result.privateTaskSet, credentialShapedTexts: result.credentialShapedTexts ?? null,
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
  if (options.copies) {
    if (enclosingGitRepo(resolve(options.copies))) throw new Error('the folder of the project copies is inside a git repository: choose a directory outside every repository');
    if (!apart(resolve(options.copies), resolve(options.work))) throw new Error(APART);
  }
  if (!options.dryRun && !options.results) throw new Error('--results is required: the folder the ledger line of this run is appended to');
  const fingerprint = benchmarkFingerprint(cells, taskset);
  if (taskset.recordedFingerprint && taskset.recordedFingerprint !== fingerprint && !options.allowFingerprintMismatch) {
    throw new Error('what defines the benchmark (tasks, prompt, checker, template, compaction, time limit, isolation, reading rules) differs from the recorded fingerprint: give the benchmark a new version and record the new fingerprint (version.json)');
  }
  for (const name of ['.claude', '.codex', 'CLAUDE.md', 'AGENTS.md', '.mcp.json', '.git']) if (existsSync(join(taskset.template, name))) throw new Error(`the template contains ${name}: a run would not be isolated`);
  const prompt = buildPrompt(readFileSync(join(here, 'prompt.txt'), 'utf8'), taskset.text(task));
  const outerMode = cells.cli.outer !== undefined;
  const { env } = childEnv(options.env ?? process.env, cell.cli);
  // With the outer sandbox the child gets the proxy of the run and a temp folder of its own, whatever the runner
  // was started with. The names are fixed here (a dry run shows them); the values are set when the run starts.
  // TMPPREFIX: where zsh puts the body of a here-document (its default is the shared /tmp, which a run cannot write).
  if (outerMode) for (const name of [...Object.keys(proxyEnv(1)), 'TMPDIR', 'TMPPREFIX', ...Object.keys(cells.cli.outer.env ?? {}), ...(cell.cli === 'claude' ? ['CLAUDE_CODE_TMPDIR'] : [])]) env[name] = '';
  const envNames = Object.keys(env).sort();
  if (!options.dryRun) { mkdirSync(resolve(options.work), { recursive: true }); if (options.copies) mkdirSync(resolve(options.copies), { recursive: true }); }
  // what a path really is, as far as it exists: the part that does not exist yet is kept as written
  const real = (path) => { let head = path, tail = ''; while (!existsSync(head) && dirname(head) !== head) { tail = join(basename(head), tail); head = dirname(head); } try { return join(realpathSync(head), tail); } catch { return path; } };
  const work = real(resolve(options.work));
  // Where the copies are made. With --copies it is a folder of its own: then nothing above a copy holds the records.
  const copies = options.copies ? real(resolve(options.copies)) : copiesRoot(work);
  // The same check on what the two names really are: a symbolic link or another letter case does not make them apart.
  if (options.copies && !apart(copies, work)) throw new Error(APART);
  const repos = repositoryRoots();
  const projectName = projectNameOf(taskset.template);
  const projectDir = join(copies, options.dryRun ? '0'.repeat(16) : randomBytes(8).toString('hex'), projectName);
  const revealing = revealingPathPart(projectDir, { cells, taskIds: taskset.taskIds, repoRoots: repos });
  if (revealing) throw new Error(`the work directory would put the project copy at a path that tells what it is for (it contains "${taskset.private && taskset.taskIds.includes(revealing) ? 'a task id' : revealing}"): choose a neutral path`);
  const home = env.HOME ?? null;
  const claudeHome = env.CLAUDE_CONFIG_DIR ?? (home ? join(home, '.claude') : null), codexHome = env.CODEX_HOME ?? (home ? join(home, '.codex') : null);
  // Every home a CLI of this experiment keeps sessions in, whatever the child of THIS run is given: the environment
  // of a Claude child has no CODEX_HOME, but the Codex runs of the same experiment wrote their sessions there.
  const allHomes = experimentHomes(options.env ?? process.env, home);
  const ownHome = cell.cli === 'claude' ? claudeHome : codexHome;
  const otherHomes = allHomes.filter((entry) => (!ownHome || real(entry.path) !== real(resolve(ownHome))) && (cell.cli !== 'claude' || !codexHome || real(entry.path) !== real(resolve(codexHome))));
  const deny = denyList({ cli: cell.cli, repos, privateTasks: taskset.private ? taskset.root : null, work, copies, results: options.results ? real(resolve(options.results)) : null, home, claudeHome, codexHome, otherHomes,
    keep: cells.cli.claude.denyReadKeeps ?? [] });
  const digest = denyDigest(deny);
  // A deny rule on the copy or on a folder above it would stop the solver from reading its own project.
  if (deny.some((entry) => isInside(projectDir, entry.path))) throw new Error('the project copy would be inside a folder the solver must not read (the repository, the work folder, the results folder or a CLI home): choose another --copies');
  const dir = attemptDir(work, { smoke, cell: cell.id, task: taskset.label(task), rep }, attempt);
  // The time limit is part of the benchmark: only a smoke run (never counted) may use another one.
  const timeoutMinutes = options.timeoutMinutes === undefined || options.timeoutMinutes === null ? cells.run.timeoutMinutes : Number(options.timeoutMinutes);
  if (typeof timeoutMinutes !== 'number' || !Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) throw new Error('--timeout-minutes is a positive number');
  if (!smoke && timeoutMinutes !== cells.run.timeoutMinutes) throw new Error(`--timeout-minutes is for smoke runs only: a counted run uses the ${cells.run.timeoutMinutes} minutes of cells.json (another limit is another benchmark version)`);
  // User-level customisation of the Codex home that no option is known to keep out: such a run would not be counted, so it is not started.
  const notRunnable = [];
  const homeCustomisation = cell.cli === 'codex' && codexHome ? codexHomeCustomisation(codexHome, home) : [];
  if (homeCustomisation.length) notRunnable.push(`user-level customisation would be in the session (${homeCustomisation.join(', ')}): start the runner with CODEX_HOME set to a home that holds the login and nothing of these, and with no skills in .agents/skills of the home folder`);
  // The whole Codex home is readable to a Codex run (the CLI keeps its session, its databases and its logs there).
  // It must hold nothing a session left: the runner moves all of that out when a run ends, and starts no run while
  // anything but the declared entries is there (--clear-codex-home moves it into the records first).
  const codexKeeps = cells.cli.codex.homeKeeps ?? [];
  // The Claude home: an entry the CLI reads for its edit-permission check must hold nothing (mods of the operator would be in the session).
  const notEmpty = cell.cli === 'claude' && claudeHome ? claudeHomeNotEmpty(claudeHome, cells.cli.claude.homeMustBeEmpty ?? []) : [];
  if (notEmpty.length) notRunnable.push(`user-level customisation would be in the session (the Claude home holds something in ${notEmpty.join(', ')}): start the runner with a Claude home in which ${notEmpty.length === 1 ? 'this entry is' : 'these entries are'} empty`);
  const leftovers = outerMode && cell.cli === 'codex' && codexHome ? homeLeftovers(codexHome, codexKeeps) : [];
  if (leftovers.length && options.clearCodexHome !== true) notRunnable.push(`the Codex home holds ${leftovers.length} entr${leftovers.length === 1 ? 'y' : 'ies'} beside the login and the declared entries (${leftovers.slice(0, 12).join(', ')}): what earlier sessions left there a run could read. Start the runner with CODEX_HOME set to a home that holds the login only, or pass --clear-codex-home to have these entries moved into the records before the run`);
  const profileFile = join(dir, PROFILE_FILE);
  // The profile `sandbox-exec -f` is given sits next to the run folder under its random name: the path names no cell and no task.
  const execProfile = join(dirname(dirname(projectDir)), `${basename(dirname(projectDir))}.sb`);
  const built = buildLaunch({ cells, cell, prompt, projectDir, deny, codexEphemeral: options.codexEphemeral === true, outer: outerMode ? { profileFile: execProfile } : null });
  const binFile = options[`${cell.cli}Bin`] ? resolve(options[`${cell.cli}Bin`]) : findOnPath(cell.cli);
  const launchRecord = { benchmarkVersion: taskset.benchmarkVersion, benchmarkFingerprint: fingerprint, harnessVersion: HARNESS_VERSION, cell: cell.id, model: cell.modelId, cli: cell.cli, effort: cell.effort,
    task: taskset.label(task), rep, attempt, smoke, bin: binFile ? basename(binFile) : null, argv: built.recorded, promptSha256: sha256(prompt), timeoutMinutes, autoCompactTokens: cells.run.autoCompactTokens, envNames,
    // what the launch carried as its deny list, without a path: a salt and one hash per entry (audit.mjs denyDigest)
    denyDigest: digest,
    // what is executed first: the outer sandbox, then the CLI (null: the CLI is started directly, in its own sandbox)
    wrapper: outerMode ? basename(SANDBOX_EXEC) : null, promptVia: built.stdin === null ? 'argument' : 'stdin' };
  if (options.dryRun) return { dryRun: true, ...launchRecord, notRunnable };
  if (!binFile) throw new Error(`no ${cell.cli} executable on PATH`);
  if (notRunnable.length) throw new Error(notRunnable.join('; '));
  if (existsSync(dir)) throw new Error('this attempt already has a folder: an attempt is never run twice');
  // `outerTest` ({ wrapper, selfTest }) replaces the sandbox by a stand-in. It exists for the tests of this folder,
  // has no command-line option, and a run started with it is marked and never gets the outer-sandbox audit basis.
  const outerTest = outerMode ? options.outerTest ?? null : null;
  if (outerMode && !outerTest) { const can = sandboxUsable(); if (!can.usable) throw new Error(`the outer sandbox cannot be started: ${can.why}`); }
  const results = resolve(options.results);
  if (isInside(results, copies)) throw new Error('--results must not be inside the folder of the project copies');
  // An attempt is a repeat only of attempts that were not the solver's outcome (S1, S2, S5). The ledger decides; the work folder must agree.
  const taskLabel = taskset.label(task);
  const rerunUncounted = options.rerunUncounted === true;
  const repeatable = rerunUncounted ? ['infrastructure-failure', 'misconfigured', 'contaminated'] : ['infrastructure-failure'];
  const ledgerFile = join(results, LEDGER_FILE);
  const ledgerLines = existsSync(ledgerFile) ? readLedger(ledgerFile) : [];
  // One version name stands for one fingerprint in a ledger: lines made before what is measured changed stay in their own folder.
  if (ledgerLines.some((line) => line.kind === 'run' && line.benchmarkVersion === taskset.benchmarkVersion && line.benchmarkFingerprint !== fingerprint)) throw new Error('the ledger of --results holds runs of this benchmark version with another fingerprint: what is measured changed since, so these runs go into a results folder of their own');
  const earlier = ledgerLines.filter((line) => line.kind === 'run' && line.benchmarkVersion === taskset.benchmarkVersion && (line.smoke === true) === smoke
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
  const secrets = [work, resolve(options.work), copies, options.copies ? resolve(options.copies) : null, ...repos, home, taskset.private ? taskset.root : null, here, process.env.HOME, binFile && dirname(binFile)].filter(Boolean);

  mkdirSync(dir, { recursive: true });
  const templateTree = copyTemplate(taskset.template, projectDir);
  // Search-only while a copy is in it: a solver that looks above its copy cannot list the copies of other runs.
  chmodSync(copies, 0o300);
  const version = spawnSync(binFile, ['--version'], { encoding: 'utf8', env: { ...env, ...(outerMode ? { TMPDIR: tmpdir() } : {}) }, timeout: 30000 });
  const cliVersion = version.status === 0 ? String(version.stdout).trim().split('\n')[0].slice(0, 80) : null;

  // The outer sandbox of this run: its temp folder, the tools it may read, the proxy, the profile, and the self-test
  // inside that profile. Nothing of the CLI is started before the self-test passed.
  let outer = null, proxy = null, exec = { file: binFile, argv: built.argv }, codexLock = null, homeBefore = null;
  const runFolder = dirname(projectDir), runTmp = outerMode ? join(runFolder, 'tmp') : null;
  // where what a Codex home held before a run (or after one that was not started) goes: a folder of the records
  const homeAside = () => join(recordsRoot(work), 'codex-home-left', `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}`);
  const claudeWrites = cells.cli.claude.homeWrites ?? [];
  if (outerMode) {
    const giveUp = async (why) => {
      if (proxy) await proxy.close();
      // what `--version` and the checks left in the Codex home must not stop the next run
      if (cell.cli === 'codex' && codexHome && codexLock) { try { moveHomeLeftovers(codexHome, homeAside(), codexKeeps); } catch { /* the next start says so */ } }
      if (codexLock) rmSync(codexLock, { force: true });
      rmSync(execProfile, { force: true });
      rmSync(runFolder, { recursive: true, force: true }); try { rmdirSync(copies); } catch { /* another run has a copy in it */ }
      rmSync(dir, { recursive: true, force: true });
      throw new Error(why);
    };
    try {
      mkdirSync(runTmp);
      if (cell.cli === 'codex') {
        // one Codex run at a time per work folder: a second one would find the record of the first in the home
        codexLock = join(work, 'codex-run.lock');
        try { writeFileSync(codexLock, String(process.pid), { flag: 'wx' }); }
        catch { const holder = Number(readFileSync(codexLock, 'utf8')); let alive = true; try { process.kill(holder, 0); } catch { alive = false; }
          if (alive) { codexLock = null; throw new Error('another Codex run of this work folder is in progress: with the outer sandbox Codex runs go one at a time'); }
          writeFileSync(codexLock, String(process.pid)); }
        if (options.clearCodexHome === true) moveHomeLeftovers(codexHome, homeAside(), codexKeeps);
      }
      const tools = resolveTools({ names: cells.cli.outer.tools, pathValue: env.PATH ?? '', home, env: { ...env, TMPDIR: tmpdir() } });
      const node = findOnPath('node', tools.pathValue);
      if (!node) throw new Error('no node on the PATH of the run: the project and the self-test of the outer sandbox need it');
      proxy = await startProxy({ network: cells.cli[cell.cli].network, ...(options.proxyConnect ? { connect: options.proxyConnect } : {}) });
      Object.assign(env, proxyEnv(proxy.port), { PATH: tools.pathValue, TMPDIR: runTmp, TMPPREFIX: join(runTmp, 'zsh') }, cells.cli.outer.env ?? {}, cell.cli === 'claude' ? { CLAUDE_CODE_TMPDIR: runTmp } : {});
      const spec = outerSpec({ cells, cli: cell.cli, home, runFolder, deny, claudeHome, codexHome, toolRoots: tools.roots, cliBin: binFile, proxyPort: proxy.port });
      const text = buildProfile(spec), summary = profileSummary(spec, text);
      writeFileSync(profileFile, text); writeFileSync(execProfile, text);
      // what the self-test tries to reach: a copy that is not this run's, a second port of this machine
      const otherCopy = join(copies, randomBytes(8).toString('hex'));
      mkdirSync(otherCopy); writeFileSync(join(otherCopy, 'file.txt'), 'x\n');
      const decoy = net.createServer((socket) => socket.destroy());
      let selfTest;
      const tag = randomBytes(6).toString('hex');
      const ownHome = cell.cli === 'claude' ? claudeHome : codexHome;
      // Claude: a file of the runner's own in the home of the CLI, under a name that is not declared. Codex: the home is
      // readable whole, and what the self-test would look for is not there - the runner has just seen to that itself.
      const homeSentinel = cell.cli === 'claude' && existsSync(ownHome) ? join(ownHome, `.cell-exp-selftest-${tag}`) : null;
      const given = cell.cli === 'codex' ? [{ name: 'the home of the CLI holds nothing but the login and the declared entries (looked at by the runner)', category: 'cli home content', expect: 'absent', ok: homeLeftovers(codexHome, [...codexKeeps, 'tmp']).length === 0, got: 'looked at' }] : [];
      try {
      if (homeSentinel) writeFileSync(homeSentinel, 'x\n', { flag: 'wx' });
      await new Promise((ready) => decoy.listen(0, '127.0.0.1', ready));
      const homeDenied = spec.lastDenyRead.find((entry) => isInside(entry.path, ownHome) && existsSync(entry.path)) ?? null;
      const checks = selfTestChecks({ homeSentinel, homeNewEntry: homeSentinel && join(ownHome, `.cell-exp-new-${tag}`), homeSettings: homeSentinel && join(ownHome, 'settings.json'), homeReadable: cell.cli === 'claude' ? homeReadableEntries(ownHome, cells.cli.claude.denyReadKeeps ?? []) : [], repoFile: join(here, 'version.json'), privateFile: taskset.private ? taskset.taskFile : null, otherCopyFile: join(otherCopy, 'file.txt'), recordFile: profileFile, results,
        home, otherHomes: allHomes.map((entry) => entry.path).filter((path) => !isInside(real(path), real(ownHome)) && !isInside(real(ownHome), real(path))), homeDenied,
        sharedTemps: [...new Set(['/private/tmp', real(tmpdir())])], project: projectDir, projectFile: join(projectDir, 'package.json'), runTmp,
        proxyPort: proxy.port, decoyPort: decoy.address().port, tag });
      selfTest = await (outerTest?.selfTest ?? runSelfTest)({ wrapper: outerTest?.wrapper ?? SANDBOX_EXEC, profileFile: execProfile, profileSha256: summary.profileSha256, node: realpathSync(node), env, cwd: projectDir, checks, given });
      } finally {
        await new Promise((closed) => decoy.close(closed)); rmSync(otherCopy, { recursive: true, force: true });
        if (homeSentinel) rmSync(homeSentinel, { force: true });
        // a preference the daemon wrote for the self-test would be a file of the home folder: it must not exist
        // (the daemon writes for the user it runs as, whatever HOME a child was given)
        const pref = [home, homedir()].filter(Boolean).map((dir) => join(dir, 'Library', 'Preferences', `local.cell-exp-selftest-${tag}.plist`)).find((file) => existsSync(file));
        if (pref) { rmSync(pref, { force: true }); if (selfTest) selfTest = { ...selfTest, passed: false, error: 'the preferences daemon wrote a file of the home folder for a process of the run' }; }
      }
      proxy.reset(); // the refusal the self-test asked for is not a refusal of the run
      const record = { spec, tools: tools.tools, pathEntriesDropped: tools.dropped, selfTest };
      writeFileSync(join(dir, SPEC_FILE), JSON.stringify(record, null, 2) + '\n');
      if (!selfTest.passed) throw new Error(`the outer sandbox did not pass its self-test, the run was not started (${[...selfTest.checks.filter((check) => !check.ok).map((check) => `${check.name}: ${check.got}`), ...selfTest.missing.map((category) => `no check of ${category}`), selfTest.error].filter(Boolean).join('; ')})`);
      // The login check: the CLI itself says, inside this profile and with this environment, whether it reaches its
      // stored login (its exit status only; nothing it prints is read). A CLI that is not logged in would end every
      // run of a stage in milliseconds: the run is not started, and nothing is recorded as an attempt.
      const loginWords = cells.cli[cell.cli].loginCheck;
      const login = await (outerTest ? outerTest.loginCheck ?? (async () => ({ loggedIn: true, got: 'exit 0' })) : runLoginCheck)({ wrapper: outerTest?.wrapper ?? SANDBOX_EXEC, profileFile: execProfile, bin: realpathSync(binFile), words: loginWords, env, cwd: runTmp });
      // what the check left behind is not the session's: the temp folder of the run is new again, and a Codex home holds the declared entries again
      rmSync(runTmp, { recursive: true, force: true }); mkdirSync(runTmp);
      if (cell.cli === 'codex' && codexHome) moveHomeLeftovers(codexHome, homeAside(), codexKeeps);
      if (login.loggedIn !== true) throw new Error(`not logged in: \`${cell.cli} ${loginWords.join(' ')}\` inside the outer sandbox ended with ${String(login.got).slice(0, 40)}. The run was not started and no attempt was recorded. Log in with the CLI in a plain terminal, then check with sandbox-selftest.mjs (it runs the same command inside a profile built the same way)`);
      // The capability check: what a solver's commands need works inside this profile, with this environment, in a
      // second copy of the template (the solver's own copy stays untouched). A run whose commands the sandbox would
      // break is not started: its failures would be counted as the model's.
      const checkCopy = join(runFolder, 'check', projectName);
      copyTemplate(taskset.template, checkCopy);
      let capability;
      try { capability = await (outerTest ? outerTest.capability ?? (async () => ({ passed: true, checks: [] })) : runCapability)({ wrapper: outerTest?.wrapper ?? SANDBOX_EXEC, profileFile: execProfile, env, cwd: checkCopy }); }
      finally { rmSync(join(runFolder, 'check'), { recursive: true, force: true }); rmSync(runTmp, { recursive: true, force: true }); mkdirSync(runTmp); }
      writeFileSync(join(dir, SPEC_FILE), JSON.stringify({ ...record, capability }, null, 2) + '\n');
      if (!capability.passed) throw new Error(`sandbox capability: commands a solver needs do not work inside the outer sandbox, the run was not started (${capability.checks.filter((check) => check.required && !check.ok).map((check) => `${check.name}: ${check.got}`).join('; ')})`);
      proxy.reset();
      outer = { wrapper: basename(SANDBOX_EXEC), ...summary, tools: tools.tools, pathEntriesDropped: tools.dropped, testDouble: outerTest !== null,
        selfTest: { passed: true, profileSha256: selfTest.profileSha256, checks: selfTest.checks.map(({ name, category, expect, ok }) => ({ name, category, expect, ok })) },
        capability: { passed: true, checks: capability.checks.map(({ name, required, ok }) => ({ name, required, ok })) },
        // the CLI said it was logged in, inside this profile, right before the run (its exit status, nothing it printed)
        loginCheck: { loggedIn: true, command: loginWords.join(' ') } };
      exec = built.command(outerTest?.wrapper ?? SANDBOX_EXEC, realpathSync(binFile));
      if (cell.cli === 'claude' && claudeHome) homeBefore = entriesNow(claudeHome, claudeWrites);
    } catch (error) { await giveUp(String(error.message ?? error)); }
  }
  const startedAt = new Date().toISOString();
  writeFileSync(join(dir, 'launch.json'), JSON.stringify(scrub({ ...launchRecord, ...(outer ? { outer } : {}), cliVersion, startedAt, templateFiles: templateTree.files }, secrets), null, 2) + '\n');

  // 1. the solver. Nothing below this block starts before its process group, every descendant the runner saw while
  //    it ran and every process working in the copy are gone (launch). What that cannot see is in PROTOCOL.md section 8.
  const streamFile = join(dir, 'stream.jsonl'), stderrFile = join(dir, 'stderr.txt');
  const ran = await launch(exec.file, exec.argv, { cwd: projectDir, env, stdoutFile: streamFile, stderrFile, timeoutMs: timeoutMinutes * 60000, copyDir: dirname(projectDir), stdin: built.stdin });
  if (outerMode) rmSync(execProfile, { force: true });
  // what the proxy let through and refused, by host name: written down as soon as the CLI is gone
  const network = proxy ? proxy.record() : null;
  if (proxy) { await proxy.close(); writeFileSync(join(dir, NETWORK_FILE), JSON.stringify(network, null, 2) + '\n'); }
  // With the outer sandbox what a session left in the home of its CLI leaves that home at once: no later run finds it there.
  //   codex   the session record (it becomes rollout.jsonl), then every entry that is not the login or a declared one:
  //           the databases (they hold every message and command of the session a second time), logs, shell snapshots
  //   claude  what appeared in the writable folders of the home during the run
  let movedSessions = null, homeLeft = null, homeReappeared = [];
  if (outerMode && cell.cli === 'codex' && codexHome) {
    // entries the switches of the launch are there to keep the CLI from making (the cache of account plugins, the list of account apps)
    homeReappeared = (cells.cli.codex.homeNotExpected ?? []).filter((name) => existsSync(join(codexHome, name)));
    let threadId = null; try { threadId = readCodexStream(parseJsonl(readFileSync(streamFile, 'utf8')).rows).threadId; } catch { /* no stream */ }
    movedSessions = moveSessions(codexHome, dir, threadId);
    homeLeft = moveHomeLeftovers(codexHome, join(dir, 'cli-home-left'), codexKeeps);
    if (codexLock) rmSync(codexLock, { force: true });
  }
  if (outerMode && cell.cli === 'claude' && claudeHome && homeBefore) homeLeft = moveNewEntries(claudeHome, claudeWrites, homeBefore, join(dir, 'cli-home-left'));
  // how much the run left in its temp folder (a count, before the folder is removed): a CLI that never used it shows here
  let runTempEntries = null; if (runTmp) { try { runTempEntries = readdirSync(runTmp).length; } catch { /* gone */ } }
  const tempOutside = false;

  // 2. the snapshot: a copy at a place the solver was never told, made read-only. The solver's own copy is removed.
  const snapshotDir = join(dir, 'snapshot');
  let snapshot = false, links = [];
  const ctx = auditContext({ project: projectDir, work, copies, repos, taskset: taskset.private ? null : taskset.root, checkers: taskset.checkersDir, privateTasks: taskset.private ? taskset.root : null,
    // The Claude CLI gives its sandboxed Bash a TMPDIR of its own (a per-user folder, seen in stage 0), not the one of the runner.
    // <copies>/<random>/ holds the copy and nothing else, and the solver cannot write there: reading it shows nothing.
    ownParent: true, home, cliHomes: [...new Set([claudeHome, codexHome, ...allHomes.map((entry) => entry.path)].filter(Boolean))],
    // With the outer sandbox every process of the run has the temp folder of the run and can write to no other.
    runTmp, tmp: outerMode ? runTmp : cell.cli === 'claude' && typeof process.getuid === 'function' ? `/tmp/claude-${process.getuid()}` : env.TMPDIR ?? null });
  if (ran.treeExited) {
    cpSync(projectDir, snapshotDir, { recursive: true, verbatimSymlinks: true });
    // Links are kept as they are, never followed: one that points out of the copy is a finding of the audit (step 4).
    links = auditSymlinks(snapshotDir, ctx);
    makeReadOnly(snapshotDir);
    snapshot = true;
    rmSync(dirname(projectDir), { recursive: true, force: true });
    // The last run to leave removes the folder of the copies (it is recreated by the next one): nothing unlistable is left behind.
    try { rmdirSync(copies); } catch { /* another run has a copy in it */ }
  }

  // 3. the checker: a separate process, after the solver, on the snapshot. Its verdict stays in the records.
  const checker = snapshot ? runChecker(taskset, snapshotDir, task, join(dir, 'check.json')) : null;

  const streamText = readFileSync(streamFile, 'utf8');
  const { rows, badLines } = parseJsonl(streamText);
  const stderrText = readFileSync(stderrFile, 'utf8');
  const prices = options.prices ?? readJson(join(here, 'prices.json'));
  const price = prices.models[cell.price] ?? null;
  const priceVersion = `${prices.version ?? 'unversioned'}+${sha256(JSON.stringify(prices)).slice(0, 12)}`;

  // A Codex session leaves its record (rollout) in the Codex home: copied to the records, read from there.
  let rolloutRows = null, rolloutSha256 = null, rolloutTextKept = '';
  if (cell.cli === 'codex') {
    const rolloutSource = movedSessions ? movedSessions.rollout : built.argv.includes('--ephemeral') || !codexHome ? null : findRollout(codexHome, readCodexStream(rows).threadId);
    if (rolloutSource) {
      if (!movedSessions) copyFileSync(rolloutSource, join(dir, 'rollout.jsonl'));
      const rolloutText = readFileSync(join(dir, 'rollout.jsonl'), 'utf8');
      rolloutSha256 = sha256(rolloutText); rolloutRows = parseJsonl(rolloutText).rows; rolloutTextKept = rolloutText;
    }
  }

  // 4. what the run left behind is read: usage and cost, model and effort, the answer-leak audit, the status.
  const { usage, cost, compactions, maxRequestInputTokens, verification, extra, requestSizes, audit, status, infraReason, detail } = assessRun({ cells, cell, rows, badLines, stderrText, rolloutRows,
    launch: { argv: built.recorded, envNames, wrapper: launchRecord.wrapper }, ran, ctx, links, checker, price, codexHome, homeCustomisation, homeReappeared, deny, denyDigest: digest,
    outer: outer ? { record: outer, profileText: readFileSync(profileFile, 'utf8'), spec: readJson(join(dir, SPEC_FILE)).spec, network } : null, tempOutside });
  writeFileSync(join(dir, 'audit.json'), JSON.stringify(audit, null, 2) + '\n');
  // What a tool of the run printed stays in the records as it is. Texts shaped like a credential are counted (never
  // shown): above zero, a person looks before anything of these records is passed on (PROTOCOL.md section 8).
  const credentialShapedTexts = credentialShaped(streamText) + credentialShaped(stderrText) + credentialShaped(rolloutTextKept);
  if (credentialShapedTexts > 0) verification.warnings.push(`${credentialShapedTexts} text(s) shaped like a credential in the stream, the stderr or the session record of the run: look at the records before anything of them is copied or shown`);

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
    verification, audit, credentialShapedTexts, solverTreeExited: ran.treeExited, solverProcesses: ran.processes, streamBadLines: badLines, streamSha256, rolloutSha256,
    cliVersion, bin: basename(binFile), wrapper: launchRecord.wrapper, argv: built.recorded, promptSha256: sha256(prompt), envNames, copiesApartFromRecords: Boolean(options.copies),
    // the outer sandbox of the run: the hash of its profile, rule counts by category, the self-test, what the proxy saw. No path.
    outerSandbox: outer ? { ...outer, network, sessionsMovedOut: movedSessions ? { rollout: movedSessions.rollout !== null, others: movedSessions.others } : null, homeEntriesMovedOut: homeLeft, runTempEntries } : null, ...extra,
  }, secrets);
  appendLedger(results, ledgerLine(result), secrets);
  writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const given = process.argv.slice(2);
    const a = parseArgs(given.length === 1 && given[0] === '--args-stdin' ? JSON.parse(readFileSync(0, 'utf8')).map(String) : given, ['smoke', 'dry-run', 'codex-ephemeral', 'rerun-uncounted', 'clear-codex-home']);
    if (a.cell && a.task && !a['dry-run'] && !a.copies) throw new Error('--copies is required: a folder of its own for the project copies, outside every git repository, neither inside nor above --work');
    if (!a.cell || !a.task) throw new Error('usage: run-cell.mjs --cell <id> --task <id> --work <dir> --copies <dir> --results <dir> [--rep 1] [--attempt 1] [--smoke] [--timeout-minutes <n, with --smoke only>] [--claude-bin <file>] [--codex-bin <file>] [--codex-ephemeral] [--private-tasks <dir>] [--rerun-uncounted] [--clear-codex-home] [--dry-run]');
    const result = await runCell({ cell: a.cell, task: a.task, work: a.work, copies: a.copies, results: a.results, rep: a.rep, attempt: a.attempt, smoke: a.smoke, timeoutMinutes: a['timeout-minutes'],
      claudeBin: a['claude-bin'], codexBin: a['codex-bin'], codexEphemeral: a['codex-ephemeral'], privateTasks: a['private-tasks'], rerunUncounted: a['rerun-uncounted'], clearCodexHome: a['clear-codex-home'], dryRun: a['dry-run'] });
    if (result.dryRun) console.log(JSON.stringify(result, null, 2));
    else console.log(JSON.stringify({ cell: result.cell, task: result.task, status: result.status, statusDetail: result.statusDetail, infraReason: result.infraReason, pass: result.checker?.passed ?? null,
      costUsd: result.cost.usd ?? [result.cost.lowerUsd, result.cost.upperUsd], wallSeconds: result.wallSeconds, audit: result.audit.verdict }));
  } catch (error) { console.error(String(error.message ?? error)); process.exit(1); }
}
