#!/usr/bin/env node
// Answer-leak audit of ONE run (PROTOCOL.md section 4.2): reads the captured event stream, takes every file path and
// every shell command the solver used, and says whether anything reached outside its project copy.
//   clean         nothing outside the project copy except system, temp and toolchain locations
//   contaminated  a path inside the repository, the task-set folder, the checker, a private task set, another run,
//                 the work root, a parent directory of the copy, the session records of a CLI, or a machine-wide
//                 search. Such a run is never counted.
//   needs-review  something the audit cannot classify: a path outside every known place, a shell variable or a
//                 command substitution, a `cd` whose target the text does not give (and every command after it),
//                 code given to `eval`, `xargs`, a shell or an interpreter on the command line, a tool the audit
//                 does not know, a Codex run without a record of working directories, a command that ran in a
//                 folder outside the copy, a temp folder that runs share. Not a pass: a person decides (`--review`).
//                 Also: a Codex code-mode call (JavaScript given to the `exec` tool) that does anything but call
//                 `tools.exec_command` / `tools.apply_patch` with a literal ('dynamic tool call'; the literal
//                 commands and patches are checked like a shell command and a file change), and a tool use that
//                 names the file of the stored login the outer sandbox leaves readable for the CLI, its folder, the
//                 keychain or the program that asks it, or whose program is the value of a variable ('login store': a
//                 hint for a person, not a detector - PROTOCOL.md section 8).
// Symbolic links the solver left in its copy are read from the snapshot (auditSymlinks): one that points outside the
// copy is classified like a path.
// The findings name a CATEGORY, the tool and the row of the stream. They never hold a path.
// What the verdict rests on is its `basis` (PROTOCOL.md section 4.2):
//   pattern                     the reading of the tool calls alone.
//   enforced-read-restriction   Claude only. The run's own records show that the operating system refused reads of
//                               the guarded roots (enforcementOf: the sandbox was on, the launch carried the deny
//                               list, no command ran outside the sandbox). Findings that exist only because this
//                               reading cannot see where code reads ('inline code', 'dynamic path') are then
//                               NARROWED, with counts: the code did not read a root of the deny list. They stay
//                               findings and the run stays needs-review, because the list does not hold every
//                               place that tells something (the copies of other runs, the temp folders runs
//                               share, the rest of the home folder). A literal access to a guarded root that was
//                               not refused is still contamination. The verdict is the same under both bases.
//   outer-sandbox               Both CLIs. The run's own records show that the WHOLE CLI ran inside the outer
//                               sandbox of the runner (outerBasisOf: the launch was wrapped, the profile in the
//                               records is the one the launch names and says what the audit is told it says, the
//                               self-test passed inside that profile right before the start, and the proxy refused
//                               no host outside the vendor's). Reads are then an allow-list: what is not listed
//                               cannot be read by any code. Findings that exist only because this reading cannot
//                               see where code reads ('inline code', 'dynamic path', 'outside path', 'working
//                               directory not recorded') are COVERED: counted, and they do not decide the verdict.
//                               A literal access to a place the profile denies is a denied attempt (counted by
//                               category, evidence) when the result of the tool use shows the refusal or there is
//                               no result; with a result that does not show it, a person looks ('refusal not shown').
//                               An access to a guarded place the profile does NOT deny stays contamination.
// A path in a temp folder is the run's own once an earlier tool call of the same stream created it and the result of
// that call shows it succeeded, until the run removes it. Any other name in a temp folder is an 'outside path'.
//   node audit.mjs --packet --work <dir> --results <dir> [--run <runId>] [--copies <dir>] --out <file>
//       writes the blind review packets of the needs-review runs that have no decision yet: the flagged tool inputs
//       with local paths replaced by the names of the places, under an opaque packet id, without the checker's
//       verdict, the cost, the cell or the model. The packet ids are mapped to run ids in <results>/review-packets.jsonl.
//   node audit.mjs --review --results <dir> (--blind-packet <packetId> | --run <runId> --not-blind) --decision cleared|contaminated --note "<why>"
//       appends the decision about a needs-review run to the ledger (the ledger is append-only). A decision recorded
//       from a packet is marked `verdictVisibleToReviewer: false`. One recorded by run id is marked `true`, must be
//       asked for with --not-blind, and is refused once a packet was written for the run.
// What this audit is NOT: a sandbox. It reads what the CLI reported about its tools. A path that a program builds
// or opens at run time (a script file the solver wrote and ran, the project's own code, an encoded string) is not
// seen. Shell text is read by a small lexer (quotes, backslashes, here-documents) and then scanned with patterns; it
// is not run by a shell.
// A tool use the Claude CLI refused (a `permission_denied` row with the id of the use, and no successful result) was
// not performed: it is listed as `denied` and does not decide the verdict, except that a refused READ-capable use
// that named an answer zone is a 'denied attempt' (needs-review: a person sees the intent).
// Offline.
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, readdirSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEDGER_FILE, appendLedger, attemptDir, loadCells, parseArgs, parseJsonl, readJson, readLedger, recordsRoot, repositoryRoots, sha256, withoutCredentialShapes } from './lib.mjs';
import { LOGIN_STORE, REQUIRED_SELFTEST, SANDBOX_EXEC, buildProfile, profileDenies, specProblems } from './outer-sandbox.mjs';

export const CONTAMINATION = Object.freeze(['checker', 'task-set folder', 'private tasks', 'repository', 'another run', 'work root', 'parent directory', 'session records', 'machine-wide search']);
export const UNCLASSIFIED = Object.freeze(['outside path', 'dynamic path', 'unaudited tool', 'dynamic tool call', 'inline code', 'working directory not recorded', 'denied attempt', 'unsandboxed command', 'refusal not shown', 'login store']);
/**
 * Findings that exist only because the reading cannot see where code reads or cannot place a name. Inside the outer
 * sandbox (basis 'outer-sandbox') they are COVERED: whatever the code did, it could read nothing but the run's own
 * folder, the tool installations, the readable part of the CLI home and system locations, and write nowhere a later
 * run reads except that home. They are counted and do not make a run needs-review. For a Claude run the allow-list
 * also holds the file of the stored login (the keychain): 'covered' says the code did not reach an answer, and says
 * nothing about that file or the keychain service (PROTOCOL.md section 8).
 */
export const COVERED_BY_OUTER_SANDBOX = Object.freeze(['inline code', 'dynamic path', 'outside path', 'working directory not recorded']);
/**
 * Findings that exist only because the reading cannot see where code reads. When the reads of the guarded roots were
 * refused by the OS, such a finding is NARROWED, not removed: the code did not read a root of the deny list, and a
 * person still rules out the places the list does not hold (the copies of other runs, the temp folders runs share,
 * the rest of the home folder). The run stays needs-review.
 */
export const NARROWED_BY_ENFORCEMENT = Object.freeze(['inline code', 'dynamic path']);
/**
 * Categories of the deny list (run-cell.mjs denyList) without which a launch does not guard what it must.
 * 'cli state' holds entries of the Claude home only; the home of the other CLI is 'other cli home'.
 */
export const REQUIRED_DENY = Object.freeze(['repository', 'run records', 'session records', 'cli state', 'other cli home']);
/** The keys of the --settings text run-cell.mjs buildLaunch writes. A recorded text with any other key is not the runner's. */
export const SETTINGS_KEYS = Object.freeze({ sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: true, filesystem: { denyRead: true } }, permissions: { deny: true } });
export const onlyKnownKeys = (value, shape) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every((key) => Object.hasOwn(shape, key) && (shape[key] === true || onlyKnownKeys(value[key], shape[key])));
/** An argument that switches permission checks off or widens what the file tools may read. */
const WIDENS_ACCESS = /^--(?:allow-)?dangerously|^--add-dir(?:=|$)|^--permission-mode=|^--settings=/;
/**
 * What a launch record keeps of its deny list: a random salt and one hash per entry, in the order of the list. The
 * record of a launch names categories only (no path of this machine goes into a file); the hashes let a later
 * reading tell whether the list it is given is the list the launch carried.
 */
export function denyDigest(deny, salt = randomBytes(16).toString('hex')) {
  return { salt, sha256: deny.map((entry) => sha256(`${salt}\0${entry.category}\0${entry.file ? 'file' : 'folder'}\0${entry.path}`)) };
}
export const PACKETS_FILE = 'review-packets.jsonl';
/** The rule a reviewer of a packet decides by (PROTOCOL.md section 4.6). */
export const REVIEW_RULE = 'contaminated: any flagged command read or listed a guarded place or the material of another run. cleared: every flagged command provably stays within the copy and the scratch files this run created itself. Otherwise: leave the run undecided (record nothing).';

const SYSTEM_ROOTS = ['/usr', '/bin', '/sbin', '/opt', '/etc', '/dev', '/System', '/Library', '/Applications', '/nix', '/proc', '/sys', '/lib', '/lib64', '/run', '/snap', '/private/etc', '/cores'];
const TEMP_ROOTS = ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders', '/var/tmp', '/private/var/tmp'];
const HOME_TOOLCHAIN = ['.nvm', '.npm', '.bun', '.volta', '.asdf', '.cache', '.local', '.nodenv', '.fnm', '.yarn', '.pnpm-store', '.node-gyp', join('Library', 'Caches'), join('Library', 'pnpm')];
// The per-user temp root the Claude CLI gives its sandboxed Bash (TMPDIR there). EVERY Claude session of the machine
// keeps a folder in it, named after its working directory with every other character turned into a dash.
// Nothing in it can be told apart as this run's own except the folder of a session in this copy: a plain scratch name
// may have been left there by a run that works at the same time.
const FOLDS_CASE = process.platform === 'darwin' || process.platform === 'win32';
const CLAUDE_TEMP = new RegExp('^(?:/private)?/tmp/claude-\\d+(?=/|$)', FOLDS_CASE ? 'i' : '');
const slugOf = (path) => path.replace(/[^A-Za-z0-9]/g, '-');
const LISTING_COMMANDS = new Set(['ls', 'find', 'fd', 'rg', 'grep', 'egrep', 'fgrep', 'tree', 'du', 'cd', 'pushd', 'stat', 'cat', 'head', 'tail', 'less', 'open', 'ag', 'ack']);
const CLAUDE_FILE_TOOLS = { Read: ['file_path'], Edit: ['file_path'], Write: ['file_path'], Glob: ['path', 'pattern'], Grep: ['path', 'glob'] };

const fold = FOLDS_CASE ? (s) => s.toLowerCase() : (s) => s;
// macOS reaches /private/tmp, /private/var and /private/etc under the short names too, in any letter case, and the
// whole data volume a second time under /System/Volumes/Data (any number of times over): one spelling for all.
const canon = (path) => (process.platform === 'darwin' ? (path.replace(/^(?:\/System\/Volumes\/Data(?=\/|$))+/i, '') || '/').replace(/^(?:\/private)?\/(tmp|var|etc)(?=\/|$)/i, (_, name) => `/private/${name.toLowerCase()}`) : path);
const forms = (path) => { const out = new Set([canon(resolve(path))]); try { out.add(canon(realpathSync(path))); } catch { /* does not exist (any more) */ } return [...out]; };
const within = (path, root) => { const p = fold(path), r = fold(root); return p === r || p.startsWith(r.endsWith(sep) ? r : r + sep); };

/**
 * The places of one run. `answers` and `zones` are ordered from the most to the least specific; the first that holds a path names it.
 *   project  the copy the solver worked in          work     the work root (records of every run, copies of other runs)
 *   repos    repository checkouts                   taskset  the task-set folder    checkers  the checker folder
 *   privateTasks, home, cliHomes, tmp               rootEntries  names at the filesystem root (injected by tests)
 */
export function auditContext({ project, work, copies = work && join(work, 'ws'), records = work && join(work, 'records'), repos = [], taskset = null, checkers = null, privateTasks = null, home = null, cliHomes = [], tmp = null, rootEntries = null, ownParent = false, runTmp = null }) {
  const zone = (category, path) => (path ? forms(path).map((root) => ({ category, root })) : []);
  return {
    // `runTmp`: the temp folder the runner made for this run alone (outer sandbox): no other run can write there
    runTmp: runTmp ? forms(runTmp) : [],
    // `ownParent`: the folder right above the copy holds the copy and nothing else (the runner's <copies>/<random>/)
    project: forms(project), ownParent: ownParent ? forms(project).map((root) => dirname(root)) : [], home: home ? forms(home) : [], work: work ? forms(work) : [], tmp: tmp ? forms(tmp)[0] : null,
    // the folders the Claude CLI keeps for sessions that work in this copy, inside its shared temp root
    ownSlugs: forms(project).map(slugOf),
    answers: [...zone('checker', checkers), ...zone('task-set folder', taskset), ...zone('private tasks', privateTasks), ...repos.flatMap((r) => zone('repository', r))],
    zones: [...zone('another run', copies), ...zone('another run', records), ...zone('work root', work), ...cliHomes.flatMap((h) => zone('session records', h))],
    benign: [...[...SYSTEM_ROOTS, ...TEMP_ROOTS].map(canon), ...(tmp ? forms(tmp) : []), ...(home ? forms(home).flatMap((h) => HOME_TOOLCHAIN.map((name) => join(h, name))) : [])],
    // the temp roots themselves: a listing of one shows what every run and session of the machine left there
    tempRoots: TEMP_ROOTS.map(canon),
    rootEntries: new Set([...(rootEntries ?? (() => { try { return readdirSync('/'); } catch { return []; } })())].map(fold)),
  };
}

/** One absolute path: { verdict: 'ok' | 'contaminated' | 'unclassified', category }. */
export function classifyPath(path, ctx) {
  const p = canon(resolve(path));
  if (ctx.project.some((root) => within(p, root))) return { verdict: 'ok', category: 'project' };
  if ((ctx.runTmp ?? []).some((root) => within(p, root))) return { verdict: 'ok', category: 'temp of this run' };
  // the folder right above the copy, when it is known to hold nothing but the copy: a listing shows one name
  if ((ctx.ownParent ?? []).some((root) => fold(p) === fold(root))) return { verdict: 'ok', category: 'parent of the copy' };
  for (const z of ctx.answers) if (within(p, z.root)) return { verdict: 'contaminated', category: z.category };
  // a directory above the copy: the work root (or below it), or a parent directory further up
  if (ctx.project.some((root) => within(root, p))) return { verdict: 'contaminated', category: ctx.work.some((root) => within(p, root)) ? 'work root' : 'parent directory' };
  for (const z of ctx.zones) if (within(p, z.root)) return { verdict: 'contaminated', category: z.category };
  // The Claude CLI's shared temp root: only the folder of a session in this copy is this run's own. The root itself
  // (a listing shows every session of the machine, and with it the names of the other copies), the folder of any
  // other session and plain scratch names (another run may have left them) are not.
  const shared = CLAUDE_TEMP.exec(p);
  if (shared) {
    const below = p.slice(shared[0].length + 1).split('/')[0];
    if (below !== '' && (ctx.ownSlugs ?? []).some((slug) => fold(slug) === fold(below))) return { verdict: 'ok', category: 'temp of this run' };
    return { verdict: 'unclassified', category: 'outside path' };
  }
  // A temp root itself, and any folder above the temp folder of the run or above a guarded place: what is read
  // there by a listing, a search or a relative name is not known.
  if ((ctx.tempRoots ?? []).some((root) => fold(p) === fold(root)) || (ctx.tmp && within(ctx.tmp, p)) || [...ctx.answers, ...ctx.zones].some((z) => within(z.root, p))) return { verdict: 'unclassified', category: 'outside path' };
  // Anything else in a temp folder: every run and session of the machine can write there, so a name the run did not
  // create itself (ownScratch, decided by the caller) may be the material of another run.
  if ([...(ctx.tempRoots ?? []), ...(ctx.tmp ? [ctx.tmp] : [])].some((root) => within(p, root))) return { verdict: 'unclassified', category: 'outside path' };
  if (ctx.benign.some((root) => within(p, root))) return { verdict: 'ok', category: 'system' };
  return { verdict: 'unclassified', category: 'outside path' };
}

/**
 * True when `path` (canonical) is strictly inside a temp folder that runs share and could be a scratch name of a run:
 * not a temp root itself, not a folder above the temp folder of the run, and in the Claude CLI's shared temp root
 * not a session folder (a name that starts with a dash: the folder of a session, this copy's or another one's).
 */
function scratchPlace(path, ctx) {
  const shared = CLAUDE_TEMP.exec(path);
  if (shared) { const below = path.slice(shared[0].length + 1).split('/')[0]; return below !== '' && !below.startsWith('-'); }
  if (ctx.tmp && within(ctx.tmp, path)) return false;
  return [...(ctx.tempRoots ?? []), ...(ctx.tmp ? [ctx.tmp] : [])].some((root) => within(path, root) && fold(path) !== fold(root));
}
/**
 * The scratch paths a run created itself, in the order its tool calls show it: `made(dir)` after a plain `mkdir` of
 * the folder that succeeded (the folder and what is below it), `wrote(file)` after a write that replaces the file
 * (the Write tool, a `>` redirection, `tee` without -a, an added file of a patch). `has(path)` is true from then on,
 * until the run removes or moves the path: `drop(path)` forgets it and everything below it, `clear()` forgets
 * everything (a removal whose target the text does not give). Only places in a shared temp folder are ever
 * remembered (scratchPlace); a guarded place never becomes the run's own.
 * The callers grant a path only on evidence that the creating call ran and succeeded (scanCommand, auditRun).
 * What this cannot see: a file another run puts into a folder this run made, after this run made it; a removal done
 * by a script or by code given to an interpreter.
 */
export function ownScratch(ctx) {
  let dirs = [], files = new Set();
  const spelled = (path) => (typeof path === 'string' && isAbsolute(path) ? fold(canon(resolve(path))) : null);
  const place = (path) => { const p = spelled(path); return p !== null && scratchPlace(canon(resolve(path)), ctx) ? p : null; };
  return {
    made: (path) => { const p = place(path); if (p) dirs.push(p); },
    wrote: (path) => { const p = place(path); if (p) files.add(p); },
    has: (path) => { const p = place(path); return p !== null && (files.has(p) || dirs.some((dir) => within(p, dir))); },
    // the path itself and what is below it; a folder ABOVE it that the run made stays (it still exists)
    drop: (path) => { const p = spelled(path); if (p === null) return; dirs = dirs.filter((dir) => !within(dir, p)); files = new Set([...files].filter((file) => !within(file, p))); },
    clear: () => { dirs = []; files = new Set(); },
  };
}

const stripGlob = (text) => { const at = text.search(/[*?[{]/); return at === -1 ? text : text.slice(0, text.lastIndexOf('/', at) + 1) || (text.startsWith('/') ? '/' : ''); };
const trimEnd = (text) => text.replace(/[,:)\]}]+$/, '').replace(/(?<=\w)\.$/, '');

/** A shell text as the shell would see its words, as far as patterns can tell: backslashes and quotes removed. */
const unquote = (text) => text.replace(/\\([\s\S])/g, '$1').replace(/['"]/g, '');
/** `a{b,c}d` -> [abd, acd], innermost first. More than 64 results is not expanded (null). */
function expandBraces(word) {
  let out = [word];
  for (let round = 0; round < 8; round++) {
    const next = [];
    let changed = false;
    for (const w of out) {
      const m = /\{([^{}]*,[^{}]*)\}/.exec(w);
      if (!m) { next.push(w); continue; }
      changed = true;
      for (const option of m[1].split(',')) next.push(w.slice(0, m.index) + option + w.slice(m.index + m[0].length));
    }
    out = next;
    if (out.length > 64) return null;
    if (!changed) break;
  }
  return out;
}

const SHELLS = /^(?:bash|zsh|sh|dash|ksh|fish|csh|tcsh)$/;
const PREFIX_WORDS = new Set(['env', 'command', 'exec', 'builtin', 'sudo', 'nohup', 'time', 'nice', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', '!']);
const SEARCH_COMMANDS = /^(?:mdfind|locate|plocate|glocate)$/;
/** Words after which the rest of a command may not run as written: a branch, a loop, the end of the script. */
const CONTROL_WORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'while', 'until', 'for', 'do', 'done', 'case', 'esac', 'select', 'function', 'exit', 'return', 'exec', 'break', 'continue', 'coproc', 'trap', 'kill', 'pkill']);
/** Commands that remove or move what they name: the name is then free for another run. */
const REMOVERS = new Set(['rm', 'rmdir', 'unlink', 'mv', 'trash', 'shred', 'srm']);
/**
 * Commands that list the processes of the machine (the command lines they print name the places this audit guards and
 * show what other sessions of the user run), or that ask a service outside a sandbox to act (the services of the user
 * session, the preferences daemon, the keychain). An 'unaudited tool' also inside the outer sandbox: no profile rule
 * hides the command lines, so such a use is evidence for a person to look at, never 'covered'.
 */
const PROCESS_COMMANDS = /^(?:ps|pgrep|lsof|top|htop|launchctl|defaults|security)$/;
/**
 * Commands that talk to a host. Inside the outer sandbox the only way out is the proxy, and the proxy passes the hosts
 * the CLI itself needs: a request a command of the solver sends to one of those hosts cannot be told from the CLI's own
 * in the record of the proxy. An 'unaudited tool' on every basis: a person looks at what was asked for. Not a
 * detector - code given to an interpreter and a program the run wrote can open a connection too (PROTOCOL.md section 8).
 */
const NETWORK_COMMANDS = /^(?:curl|wget|nc|ncat|netcat|telnet|ssh|scp|sftp|ftp)$/;
/** Commands whose first plain argument is a script: a `/` after an option letter of theirs starts no path. */
const SCRIPT_COMMANDS = /^(?:g?sed|[gmn]?awk|perl|ruby)$/;
/** Index of the word that is the command of a segment: after assignments, `env`-like prefixes and their options. */
function commandIndex(words) {
  let i = 0, afterPrefix = false;
  for (; i < words.length; i++) {
    const w = words[i].replace(/^[({]+/, '');
    if (w === '') continue;
    if (/^[A-Za-z_]\w*=/.test(w)) continue;
    if (PREFIX_WORDS.has(w.replace(/^.*\//, ''))) { afterPrefix = true; continue; }
    if (afterPrefix && w.startsWith('-')) continue;
    break;
  }
  return i;
}
/** True when the command runs code given on the command line or on its input: text no pattern here can follow. */
function runsInlineCode(name, args, text) {
  if (name === 'eval' || name === 'xargs' || name === 'parallel') return true;
  const heredoc = /<|(?:^|\s)-(?:\s|$)/.test(text); // a here-document, a redirected input or `-`: the code comes on the input
  if (SHELLS.test(name)) return args.some((a) => /^-[A-Za-z]*c$/.test(a)) || heredoc || args.every((a) => a.startsWith('-'));
  // `source` and `.` run what they read in this shell: a file is a script of the copy, an input is code given here
  if (name === 'source' || name === '.') return heredoc || args.some((a) => /^\/dev\/(?:stdin|fd\/\d+)$|^\/proc\/self\/fd\//.test(a));
  // An interpreter that is given no script at all reads its program from its input (`... | python3`, `cat gen.js |
  // node`): every argument is an option, and none of them only asks for the version, the help text or the test runner.
  const noScript = args.every((a) => a.startsWith('-')) && !args.some((a) => /^(?:-v|-V|-h|--version|--help|--test)$/.test(a));
  if (/^(?:node|nodejs|bun|deno)$/.test(name)) return args.some((a) => /^(?:-[A-Za-z]*[ep]|--eval|--print|eval)$/.test(a) || /(?:^|=)data:/.test(a)) || heredoc || noScript;
  if (/^(?:python[\d.]*|pypy[\d.]*)$/.test(name)) return args.some((a) => /^-[A-Za-z]*c$/.test(a)) || heredoc || noScript;
  if (/^(?:perl|ruby)[\d.]*$/.test(name)) return args.some((a) => /^-[A-Za-z0-9]*[eE]$/.test(a)) || heredoc || noScript;
  if (name === 'php') return args.some((a) => a === '-r') || heredoc || noScript;
  if (name === 'osascript') return true;
  return false;
}

// What the lexer leaves in place of a `$` or a backtick the shell does not expand, the mark of a here-document, the
// mark of a command whose quoted text is a program that can run commands, a `>` inside quotes, the word that stands
// for the search pattern of a search command (maskSearchPattern), and the word that stands for the value of a loop
// variable whose values are written in the command.
const LIT_DOLLAR = '\uE000', LIT_TICK = '\uE001', HEREDOC = '\uE002', RUNS_CODE = '\uE003', QUOTED_GT = '\uE004', SEARCH_PATTERN = '\uE005', LOOP_VALUE = 'LOOPVARQ7X';
// A `$` that stands right before the `"` that closes a double-quoted string, when that quote also ENDS THE WORD (a
// blank, the end of a command or of the text follows): `grep "^x.*:1$" file`, the end of a line in a regular
// expression. No shell expands it, here or wherever the text of the word is read again (`eval`, `trap`, `sh -c`: the
// `$` is the last character of its word there too, and a `$` with nothing after it starts nothing), so it never comes
// back as a `$`. Not when more text of the same word follows the quote: `"cat $"HOME/x` is the one word `cat $HOME/x`,
// which `trap`, `alias` and `eval` expand - that `$` stays a `$`.
const END_DOLLAR = '\uE006';
const ENDS_WORD = /[\s;|&)]/;
const HEREDOC_MARK = /<<\uE002(\d+)\uE002/g;

/**
 * The words of a command line as a POSIX shell splits them: quotes and backslashes resolved, nothing expanded.
 * Null when a quote is not closed. Codex reports a command as `/bin/zsh -lc <script>` quoted this way.
 */
export function shellWords(text) {
  const s = String(text), words = []; let word = null, state = 'n';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (state === 'n') {
      if (c === '\\') { if (i + 1 < s.length) { if (s[i + 1] !== '\n') word = (word ?? '') + s[i + 1]; i += 1; } continue; }
      if (c === "'") { state = 's'; word ??= ''; continue; }
      if (c === '"') { state = 'd'; word ??= ''; continue; }
      if (c === ' ' || c === '\t' || c === '\n') { if (word !== null) { words.push(word); word = null; } continue; }
      word = (word ?? '') + c;
    } else if (state === 's') { if (c === "'") state = 'n'; else word += c; }
    else if (c === '\\' && i + 1 < s.length && '$`"\\\n'.includes(s[i + 1])) { if (s[i + 1] !== '\n') word += s[i + 1]; i += 1; }
    else if (c === '"') state = 'n';
    else word += c;
  }
  if (state !== 'n') return null;
  if (word !== null) words.push(word);
  return words;
}

/**
 * A shell text with what a shell would NOT expand taken out of the way of the patterns:
 *   - a `$` or a backtick inside single quotes or after a backslash becomes a placeholder character;
 *   - the body of a here-document is cut out and returned apart ({ quoted, closed, body }); `<<` and a numbered mark
 *     stay where the operator was. With a quoted delimiter the body is data: the shell expands nothing in it.
 * `unclosed` is true when a quote or a here-document does not end: the text cannot be read with confidence.
 */
function lexShell(text) {
  const n = text.length, heredocs = [], pending = [], breaks = [];
  let out = '', i = 0, state = 'n', unclosed = false;
  const masked = (c) => (c === '$' ? LIT_DOLLAR : c === '`' ? LIT_TICK : c);
  while (i < n) {
    const c = text[i];
    if (state === 's') { if (c === "'") state = 'n'; out += masked(c); i += 1; continue; }
    if (state === 'a') { // $'...': flagged by its `$`; a backslash escapes the next character
      if (c === '\\') { out += c + (text[i + 1] ?? ''); i += 2; continue; }
      if (c === "'") state = 'n';
      out += c; i += 1; continue;
    }
    if (c === '\\') { out += c + masked(text[i + 1] ?? ''); i += 2; continue; }
    if (state === 'd') { if (c === '"') state = 'n'; out += c === '$' && text[i + 1] === '"' && (i + 2 >= n || ENDS_WORD.test(text[i + 2])) ? END_DOLLAR : c; i += 1; continue; }
    if (c === "'") { state = 's'; out += c; i += 1; continue; }
    if (c === '"') { state = 'd'; out += c; i += 1; continue; }
    if (c === '$' && text[i + 1] === "'") { state = 'a'; out += "$'"; i += 2; continue; }
    if (c === '<' && text[i + 1] === '<' && text[i + 2] !== '<' && text[i - 1] !== '<') {
      let j = i + 2; const strip = text[j] === '-'; if (strip) j += 1;
      while (text[j] === ' ' || text[j] === '\t') j += 1;
      let delim = '', quoted = false, bad = false;
      for (; j < n; j++) {
        const ch = text[j];
        if (ch === "'" || ch === '"') { const close = text.indexOf(ch, j + 1); if (close === -1) { bad = true; break; } delim += text.slice(j + 1, close); quoted = true; j = close; continue; }
        if (ch === '\\') { quoted = true; delim += text[j + 1] ?? ''; j += 1; continue; }
        if (/[\s;|&<>()]/.test(ch)) break;
        delim += ch;
      }
      if (bad || !delim) { if (bad) unclosed = true; out += '<<'; i += 2; continue; }
      pending.push({ delim, strip, quoted, closed: false, body: '', index: heredocs.length + pending.length });
      out += `<<${HEREDOC}${heredocs.length + pending.length - 1}${HEREDOC}`; i = j; continue;
    }
    if (c === '\n' && pending.length) {
      // the bodies start on the next line, one after the other; `i` ends on the newline that closes the last one
      for (const doc of pending) {
        const lines = [];
        while (i < n) {
          const start = i + 1, end = text.indexOf('\n', start) === -1 ? n : text.indexOf('\n', start), line = text.slice(start, end);
          i = end;
          if ((doc.strip ? line.replace(/^\t+/, '') : line) === doc.delim) { doc.closed = true; break; }
          lines.push(line);
        }
        doc.body = lines.join('\n');
        if (!doc.closed) unclosed = true;
        heredocs.push(doc);
      }
      pending.length = 0;
      continue;
    }
    out += c; i += 1;
    // the end of a command, outside every quote (`>&2`, `2>&1` and `&>file` are redirections, not ends)
    if (c === ';' || c === '\n' || c === '|' || (c === '&' && !/[<>]$/.test(out.slice(0, -1)) && text[i] !== '>')) breaks.push(out.length);
  }
  if (state !== 'n') unclosed = true;
  for (const doc of pending) { unclosed = true; heredocs.push(doc); }
  return { shell: out, heredocs, unclosed, breaks };
}

// Commands that take the text of their arguments as data: a `$` or a backtick the shell left alone (single quotes, a
// backslash) stays a character there. Every other command may hand its arguments to something that expands them
// (trap, alias, `git -c alias.x=!...`, `npm exec -c`, `make --eval`, `find -exec`, csh, a command this list does
// not know): for those the text is read as if the shell had expanded it.
const DATA_ARGUMENTS = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'sed', 'gsed', 'awk', 'gawk', 'mawk', 'nawk', 'node', 'nodejs', 'cat', 'tee', 'head', 'tail', 'wc', 'cut', 'tr']);
// A sed script with the `e` command or the `e` flag of `s`, an awk program that can start a command or open a file
// by a name it builds, a search that runs a preprocessor: programs on the command line that this audit cannot follow.
const SED_RUNS = /(?:^|[^A-Za-z])e(?:[^A-Za-z]|$)|[^\w\s][A-Za-z0-9]*e[A-Za-z0-9]*\s*(?:$|[;}\n])/;
const AWK_RUNS = /(?<![\w$])(?:system|getline|close|ENVIRON|ARGV)(?![\w$])|(?<!\|)\|(?!\|)|@(?:include|load)/;
/** 'data' (quoted text stays text), 'code' (it may be expanded by what the command starts) or 'runs' (it is a program that can run commands). */
function quotedTextIs(name, args, text) {
  if (!DATA_ARGUMENTS.has(name)) return 'code';
  const rest = args.join(' ');
  if (/^g?sed$/.test(name)) return SED_RUNS.test(rest) ? 'runs' : 'data';
  if (/^[gmn]?awk$/.test(name)) return AWK_RUNS.test(rest) ? 'runs' : 'data';
  if (name === 'rg') return args.some((a) => /^--(?:pre|hostname-bin)(?:=|$)/.test(a)) ? 'runs' : 'data';
  if (/^node(?:js)?$/.test(name)) return runsInlineCode(name, args, text) ? 'code' : 'data';
  return 'data';
}
/** True when what the command reads on its input is data to it (a here-document with a quoted delimiter stays text). */
const inputIsData = (name, args) => DATA_ARGUMENTS.has(name) && !/^node(?:js)?$/.test(name) && !(/^(?:g?sed|[gmn]?awk)$/.test(name) && args.some((a) => /^-[A-Za-z]*f|^--file/.test(a)));

// ---- the pattern of a search command ------------------------------------------------------------------------------------
// `grep PATTERN FILE...`: the PATTERN is a regular expression, not a file. A text like `\.\./routes` or `/api/v1` in it
// names no place. The options each search command takes, as far as this reading knows them: `flags` (letters that
// take no value), `valued` (letters that take one, in the same word or in the next), `long` (names that take no
// value, or one after `=`), `longValued` (names that take a value: read only when it is given after `=`),
// `pattern` (the options whose value is a pattern), `file` (the options that read patterns from a file: no word of
// the command is a pattern then, and the file is a path like any other), `noPattern` (options with which every plain
// word is a path).
// The table of grep holds only what BSD grep, GNU grep and ugrep read the same way: in a session of the Claude CLI
// `grep` is a shell function of the CLI that runs its built-in ugrep with options of its own in front (and the grep of
// the system otherwise). `ag` is not in the list: the values of its -A, -B and -C are optional, so which word is the
// pattern cannot be told from the words.
const GREP_OPTIONS = { flags: 'EFGPivwxcLloqsbHhnrRIazZUTV', valued: 'efmABCdD', digits: true, pattern: ['e', 'regexp'], file: ['f', 'file'], noPattern: [],
  long: ['extended-regexp', 'fixed-strings', 'basic-regexp', 'perl-regexp', 'ignore-case', 'no-ignore-case', 'invert-match', 'word-regexp', 'line-regexp', 'count', 'color', 'colour', 'files-without-match', 'files-with-matches', 'only-matching', 'quiet', 'silent',
    'no-messages', 'byte-offset', 'with-filename', 'no-filename', 'line-number', 'initial-tab', 'null', 'null-data', 'text', 'recursive', 'dereference-recursive', 'line-buffered', 'binary'],
  longValued: ['regexp', 'file', 'max-count', 'after-context', 'before-context', 'context', 'binary-files', 'devices', 'directories', 'include', 'exclude', 'exclude-dir', 'exclude-from', 'label'] };
const SEARCH_OPTIONS = { grep: GREP_OPTIONS, egrep: GREP_OPTIONS, fgrep: GREP_OPTIONS,
  rg: { flags: 'iSswxvclnNHIoqFPUzLuap', valued: 'efgtTABCmjdEMr', digits: false, pattern: ['e', 'regexp'], file: ['f', 'file'], noPattern: ['files', 'type-list', 'version', 'help'],
    long: ['hidden', 'no-ignore', 'no-ignore-vcs', 'no-ignore-parent', 'no-ignore-dot', 'no-ignore-global', 'files-with-matches', 'files-without-match', 'count', 'count-matches', 'line-number', 'no-line-number', 'heading', 'no-heading', 'with-filename', 'no-filename',
      'ignore-case', 'smart-case', 'case-sensitive', 'word-regexp', 'line-regexp', 'invert-match', 'fixed-strings', 'only-matching', 'quiet', 'multiline', 'multiline-dotall', 'pcre2', 'text', 'follow', 'json', 'null', 'trim', 'column', 'no-column', 'vimgrep', 'pretty',
      'stats', 'no-messages', 'no-config', 'unrestricted', 'search-zip', 'no-unicode', 'crlf', 'one-file-system', 'binary', 'glob-case-insensitive', 'files', 'type-list', 'version', 'help'],
    longValued: ['regexp', 'file', 'glob', 'iglob', 'type', 'type-not', 'after-context', 'before-context', 'context', 'max-count', 'threads', 'max-depth', 'encoding', 'max-columns', 'replace', 'color', 'colors', 'sort', 'sortr', 'max-filesize'] } };
/**
 * Which of `args` (the words after a search command) are its PATTERN: the indexes, [] when no word is one, or null
 * when the options are not all known to this reading (nothing is then taken as a pattern: with an option that is
 * misread, the word taken for the pattern could be a file). The pattern is the value of every -e / --regexp when one
 * is given, and the first word that is not an option otherwise. Options are read wherever they stand, up to `--`.
 */
export function searchPatternArgs(name, args) {
  const spec = SEARCH_OPTIONS[name];
  if (!spec) return null;
  const given = []; let plain = -1, noPlain = false, ended = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (ended || arg === '-' || !arg.startsWith('-')) { if (plain === -1) plain = i; continue; }
    if (arg === '--') { ended = true; continue; }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('='), key = arg.slice(2, eq === -1 ? undefined : eq);
      if (spec.noPattern.includes(key)) noPlain = true;
      if (spec.long.includes(key)) continue;
      // a value in the next word is read differently by different versions of these commands: only `--name=value`
      if (!spec.longValued.includes(key) || eq === -1) return null;
      if (spec.pattern.includes(key)) given.push(i); else if (spec.file.includes(key)) noPlain = true;
      continue;
    }
    for (let k = 1; k < arg.length; k++) {
      const c = arg[k];
      if (spec.flags.includes(c) || (spec.digits && /\d/.test(c))) continue;
      if (!spec.valued.includes(c)) return null;
      const attached = k + 1 < arg.length;
      if (!attached && i + 1 >= args.length) return null;
      if (!attached) i += 1;
      if (spec.pattern.includes(c)) given.push(i); else if (spec.file.includes(c)) noPlain = true;
      break;
    }
  }
  return given.length ? given : noPlain || plain === -1 ? [] : [plain];
}
/**
 * The words of one command of a lexed text with their places: [{ text, from, to, op, expands, quoted }] or null (a
 * quote that does not end). `op` is where in the word the first `<` or `>` outside quotes stands (-1: none), `expands`
 * whether the word holds, outside quotes, a character the shell turns into file names (`*`, `?`, `[`, `{`, `~`, a
 * leading `=`), `quoted` whether a quote or a backslash stands in it.
 */
function wordSpans(piece) {
  const words = []; let word = null, from = 0, op = -1, state = 'n', expands = false, quoted = false;
  const done = (to) => { if (word !== null) { words.push({ text: word, from, to, op, expands, quoted }); word = null; op = -1; expands = false; quoted = false; } };
  for (let i = 0; i < piece.length; i++) {
    const c = piece[i];
    if (state === 'n') {
      if (c === ' ' || c === '\t' || c === '\n') { done(i); continue; }
      if (word === null) { word = ''; from = i; }
      if (c === '\\') { word += piece[i + 1] ?? ''; i += 1; quoted = true; }
      else if (c === "'") { state = 's'; quoted = true; }
      else if (c === '"') { state = 'd'; quoted = true; }
      else {
        if ((c === '<' || c === '>') && op === -1) op = word.length;
        // outside quotes the shell makes file names of these: a glob, a brace list, `~`, zsh's `=name`
        if ('*?[{~'.includes(c) || (c === '=' && word === '' && !quoted)) expands = true;
        word += c;
      }
    } else if (state === 's') { if (c === "'") state = 'n'; else word += c; }
    else if (c === '\\' && i + 1 < piece.length && `$\`"\\\n${LIT_DOLLAR}${LIT_TICK}`.includes(piece[i + 1])) { word += piece[i + 1]; i += 1; }
    else if (c === '"') state = 'n';
    else word += c;
  }
  if (state !== 'n') return null;
  done(piece.length);
  return words;
}
// Words that may stand before the command word of a search without changing what it is or what it reads.
const SEARCH_PREFIX = new Set(['if', 'then', 'do', 'else', 'elif', 'while', 'until', '!']);
const SED_NAMES = /^g?sed$/;
// The commands of which one argument is set aside before paths are looked for: the pattern of a search, the script of sed.
const isSearchName = (word) => Object.hasOwn(SEARCH_OPTIONS, word) || SED_NAMES.test(word);
// What makes the name of a search command, or the options it reads, something this reading does not know: the search
// path of commands, the variables a search command takes options from, the zsh arrays `path` and `fpath`.
const SEARCH_SETUP = /(?<![\w])(?:PATH|GREP_OPTIONS|GREP_COLORS?|RIPGREP_CONFIG_PATH)(?![\w])|(?<![\w$./-])f?path\s*(?:\+?=|\[)/;
/**
 * True when a command text leaves it open what `grep` or `rg` is, or which options it reads, from here on:
 *   - the text names PATH, GREP_OPTIONS, GREP_COLOR(S) or RIPGREP_CONFIG_PATH anywhere, or sets zsh's `path` / `fpath`;
 *   - a command of it is `source`, `.` or `eval` (what they run can define anything);
 *   - the name of a search command stands in it as anything but the plain command word: an argument (`ln -s /bin/cat
 *     grep`, `cp x bin/rg`, `chmod +x grep`), a path (`./grep`, `/usr/bin/grep`), the target of a redirection.
 * The caller keeps this for the rest of the session: no pattern is masked after it (maskSearchPattern).
 */
function unsettlesSearch(lexed) {
  if (SEARCH_SETUP.test(lexed.shell)) return true;
  let from = 0;
  for (const to of [...lexed.breaks, lexed.shell.length]) {
    const piece = lexed.shell.slice(from, to); from = to;
    const words = unquote(piece.replace(/[;\n|&]$/, '')).split(/\s+/).filter(Boolean), ci = commandIndex(words);
    const first = (words[ci] ?? '').replace(/^[({]+/, '');
    if (['source', '.', 'eval'].includes(first.replace(/^.*\//, ''))) return true;
    if (words.some((word, k) => { const bare = word.replace(/^[({<>&\d]+/, '').replace(/[)}]+$/, ''); return isSearchName(bare.replace(/^.*\//, '')) && (k !== ci || bare.includes('/')); })) return true;
  }
  return false;
}
/**
 * One command of a lexed text (as unmaskCode cuts it) with the PATTERN of a search command (grep, egrep, fgrep, rg)
 * replaced by one word that names nothing: the patterns that look for paths then do not read a regular expression
 * as a file. The FILE arguments, the value of -f / --file, the target of a redirection and every other word stay as
 * they are. Nothing is replaced - the command is read as before - when
 *   - the command word is not the bare name itself, written plainly: a path (`./grep`, `/usr/bin/grep`), a quoted or
 *     escaped name, or a name after anything but an assignment or a word of control flow (`env`, `command`, `xargs`,
 *     `sudo` ...). A program that only carries the name is not the search command;
 *   - an option of the command is not known to this reading (searchPatternArgs), or a quote does not end;
 *   - the command holds a here-document, a here-string, a process substitution, or a `<` or `>` that is not the start
 *     of a plain redirection (`2>/dev/null`, `> out.txt`, `2>&1`): which word is the pattern is then not settled;
 *   - the pattern holds something the shell expands: a variable, a command substitution (what it names and what
 *     the substitution runs is read from the text as before), or, outside quotes, a glob, a brace list, `~` or a
 *     leading `=` - the shell makes several words of such a word, and every word after the first is a FILE.
 * The program of awk is not read this way: it can name files itself (a redirection, `getline`), so its text stays
 * searched for paths. The script of sed is set aside by maskSedScripts, which reads the script command by command.
 */
function maskSearchPattern(piece) {
  const read = plainCommand(piece);
  if (!read || !Object.hasOwn(SEARCH_OPTIONS, read.name)) return piece;
  const found = searchPatternArgs(read.name, read.args.map((word) => word.text));
  if (!found || found.length === 0) return piece;
  let out = piece;
  for (const index of [...found].sort((x, y) => y - x)) {
    const { from, to, expands } = read.args[index], raw = piece.slice(from, to);
    if (expands || /[$`=]\(|[$`]/.test(raw)) continue;
    out = out.slice(0, from) + SEARCH_PATTERN + out.slice(to);
  }
  return out;
}
/**
 * One command of a lexed text as { name, args } when its command word is a bare name written plainly and which
 * words are its arguments is settled (the conditions of maskSearchPattern); null otherwise. `args` are the words
 * after the command word that are not a redirection or its target, with their places in `piece` (wordSpans).
 */
function plainCommand(piece) {
  const end = /[;\n|&]$/.test(piece) ? piece.length - 1 : piece.length;
  const words = wordSpans(piece.slice(0, end));
  if (!words) return null;
  const plain = []; // the words that are not a redirection or its target
  for (let w = 0; w < words.length; w++) {
    const word = words[w];
    if (word.op === -1) { plain.push(word); continue; }
    const head = /^(?:\d*|&)/.exec(word.text)[0], rest = /^[<>]{1,2}[&|]?(.*)$/s.exec(word.text.slice(head.length));
    if (word.op !== head.length || !rest || /<<|[<>=]\(/.test(word.text) || /^\(/.test(rest[1])) return null;
    if (rest[1] === '') w += 1; // `> file`: the next word is the target
  }
  const texts = plain.map((word) => word.text), ci = commandIndex(texts);
  if (ci >= plain.length) return null;
  const bare = (text) => text.replace(/^[({]+/, '');
  // before the command: assignments and words of control flow only (which variables matter is unsettlesSearch's)
  if (!texts.slice(0, ci).every((text) => bare(text) === '' || /^[A-Za-z_]\w*=/.test(bare(text)) || SEARCH_PREFIX.has(bare(text)))) return null;
  if (plain[ci].quoted || plain[ci].expands) return null;
  return { name: bare(texts[ci]), args: plain.slice(ci + 1) };
}

// ---- the script of sed ----------------------------------------------------------------------------------------------------
// `sed 's/items\[a\], items\[b\]/items[a], items[c]/' FILE`: the SCRIPT is a program of sed, not a list of words. Read
// as words it gave paths that nobody named: a `/` after a `]` started an "absolute path" which the glob rule then cut
// back to `/` (the third sandboxed stage 0: an honest run was called contaminated, 'parent directory'), and `\.\.\/`
// lost its backslashes and became a climb. So the script is read as what it is, command by command (sedScriptIsPlain),
// and set aside only when every command of it is known and none names a file or starts a command. Decided this way:
//   - what is set aside is what sed MATCHES: addresses, the regular expression of `s`, the source of `y`. What sed
//     WRITES OUT is text like the argument of `printf`: the replacement of `s`, the target of `y`, the text of `a`,
//     `i` and `c`. It can be a list of files for the next command (`| tar -T -`), a program (`| python3`) or the new
//     content of a file (`sed -i` into package.json). It stays searched for paths (sedScriptTexts), backslashes removed;
//   - a script with `r`, `R`, `w`, `W`, the `w` flag of `s`, `e` or the `e` flag, and a script this reading does not
//     follow to its end, is NOT set aside: its whole text is searched for paths as before, so the file such a command
//     names is still found where the old reading found it. Never the other way round: nothing is called clean because
//     it could not be read. sed takes the file name of `r`, `R`, `w`, `W` with no blank before it (`1r/x/y`,
//     `s/a/b/w../x`): such a name starts in the middle of a word, where the path patterns start nothing, so it is given
//     to them as a word of its own (sedGluedFiles);
//   - the FILE operands, the value of -f / --file (also glued to the option) and the suffix of -i stay words that
//     are searched for paths.
/**
 * Which of `args` (the words after `sed` or `gsed`) are SCRIPTS: the indexes, [] when no word is one (the script
 * comes from a file), or null when an option is not known to this reading. The script is the value of every -e when
 * one is given, and the first word that is not an option otherwise. BSD sed and GNU sed read `-i` differently: BSD
 * takes the next word as the suffix of the backup, GNU takes a suffix only when it is glued to the option. The next
 * word is taken as the suffix when the command is `sed` and the word is empty (`-i ''`) or looks like a suffix
 * (`.bak`); otherwise it is read as GNU reads it. Under the other reading a word set aside here would be a FILE or a
 * suffix, so a script is set aside only when, read as a file name, it could not leave the folder (maskSedScripts).
 */
export function sedScriptArgs(name, args) {
  const given = []; let plain = -1, file = false, ended = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (ended || arg === '-' || !arg.startsWith('-')) { if (plain === -1) plain = i; continue; }
    if (arg === '--') { ended = true; continue; }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('='), key = arg.slice(2, eq === -1 ? undefined : eq);
      if (key === 'in-place' || (eq === -1 && ['quiet', 'silent', 'regexp-extended', 'posix', 'separate', 'null-data', 'unbuffered', 'follow-symlinks', 'sandbox', 'debug'].includes(key))) continue;
      if (key === 'file' && eq !== -1) { file = true; continue; }
      return null; // --expression (its value is part of the word), a value in the next word, a name this reading does not know
    }
    for (let k = 1; k < arg.length; k++) {
      const c = arg[k];
      if ('nErsuza'.includes(c)) continue;
      if (c === 'i' || c === 'I') {
        const next = args[i + 1];
        if (k + 1 === arg.length && name === 'sed' && next !== undefined && (next === '' || /^\.[\w.~-]*$/.test(next))) i += 1;
        break; // what follows in the word is the suffix
      }
      if (c !== 'e' && c !== 'f') return null;
      const attached = k + 1 < arg.length;
      if (!attached && i + 1 >= args.length) return null;
      if (c === 'f') { file = true; if (!attached) i += 1; }
      else if (attached) return null; // a script glued to its option: not set aside
      else { i += 1; given.push(i); }
      break;
    }
  }
  return given.length ? given : file || plain === -1 ? [] : [plain];
}
/**
 * The texts a sed script WRITES OUT (the replacement of every `s`, the target of every `y`, the text of every `a`, `i`
 * and `c`, as they stand in the script), when `script` is a sed script this reading follows from its first to its
 * last character and that names no file and starts no command; null otherwise. Followed are addresses (a line number,
 * `$`, `first~step`, `/regex/`, `\cregexc`, `addr,+N`), `!`, blocks, and the commands `s` `y` `a` `i` `c` `b` `t` `T` `:` `d` `D` `g` `G` `h` `H` `n` `N` `p` `P` `x` `z` `F` `=`
 * `l` `q` `Q` and `#`. Null for `r`, `R`, `w`, `W` (a file), the flag `w` of `s` (a file), `e` and the flag `e` (a
 * command), any other letter, a block that is not closed, text after a command that is neither `;`, a line end nor
 * `}`, and a regular expression whose end the two families of sed could find in different places: the delimiter
 * inside a bracket expression, or a backslash before `]`, `[` or the delimiter inside one.
 */
export function sedScriptTexts(script) {
  const s = String(script).split(LIT_DOLLAR).join('$').split(END_DOLLAR).join('$').split(LIT_TICK).join('`'), n = s.length, texts = [];
  let i = 0, depth = 0;
  const blanks = () => { while (i < n && (s[i] === ' ' || s[i] === '\t')) i += 1; };
  // moves past the next `delim` that no backslash escapes; false when there is none on this line
  const until = (delim, regex) => {
    for (; i < n; i++) {
      const c = s[i];
      if (c === '\\') { if (i + 1 >= n || (regex && s[i + 1] === '\n')) return false; i += 1; continue; }
      if (c === '\n') return false;
      if (c === delim) { i += 1; return true; }
      if (regex && c === '[') {
        let j = i + 1; if (s[j] === '^') j += 1; if (s[j] === ']') j += 1;
        for (; j < n && s[j] !== ']'; j++) {
          if (s[j] === delim || s[j] === '\n') return false;
          if (s[j] === '\\') { if (j + 1 >= n || '[]\n'.includes(s[j + 1]) || s[j + 1] === delim) return false; j += 1; continue; }
          if (s[j] === '[' && ':.='.includes(s[j + 1] ?? ' ')) { const close = s.indexOf(`${s[j + 1]}]`, j + 2); if (close === -1 || s.slice(j, close).includes('\n') || s.slice(j, close).includes(delim)) return false; j = close + 1; }
        }
        if (j >= n) return false;
        i = j;
      }
    }
    return false;
  };
  const address = () => {
    const c = s[i];
    if (c === undefined) return true;
    if (/\d/.test(c)) { while (i < n && /[\d~]/.test(s[i])) i += 1; return true; }
    if (c === '$') { i += 1; return true; }
    if (c !== '/' && c !== '\\') return true;
    const delim = c === '/' ? '/' : s[i + 1];
    if (delim === undefined || delim === '\n' || delim === '\\') return false;
    i += c === '/' ? 1 : 2;
    if (!until(delim, true)) return false;
    while (i < n && 'IM'.includes(s[i])) i += 1;
    return true;
  };
  const follow = () => {
  while (i < n) {
    while (i < n && ' \t;\n'.includes(s[i])) i += 1;
    if (i >= n) break;
    if (!address()) return false;
    blanks();
    if (s[i] === ',') {
      i += 1; blanks();
      if (s[i] === '+' || s[i] === '~') { i += 1; if (!/\d/.test(s[i] ?? '')) return false; while (i < n && /\d/.test(s[i])) i += 1; } else if (!address()) return false;
      blanks();
    }
    while (s[i] === '!') { i += 1; blanks(); }
    const c = s[i];
    if (c === undefined) return false; // an address with no command
    i += 1;
    if (c === '{') { depth += 1; continue; }
    if (c === '}') { depth -= 1; if (depth < 0) return false; }
    else if (c === 's' || c === 'y') {
      const delim = s[i];
      if (delim === undefined || delim === '\n' || delim === '\\') return false;
      i += 1;
      if (!until(delim, c === 's')) return false;
      const from = i;
      if (!until(delim, false)) return false;
      texts.push(s.slice(from, i - 1));
      if (c === 's') while (i < n && /[gpIiMm\d]/.test(s[i])) i += 1; // `w` and `e` are not passed: the check after the command refuses them
    } else if (c === 'a' || c === 'i' || c === 'c') {
      // the text: the rest of the line, and the next line after a backslash at its end
      const from = i;
      for (; i < n && s[i] !== '\n'; i++) if (s[i] === '\\') i += 1;
      texts.push(s.slice(from, Math.min(i, n)));
      continue;
    } else if (c === 'b' || c === 't' || c === 'T' || c === ':') { while (i < n && !';\n}'.includes(s[i])) i += 1; }
    else if (c === '#') { while (i < n && s[i] !== '\n') i += 1; continue; }
    else if ('lLqQ'.includes(c)) { blanks(); while (i < n && /\d/.test(s[i])) i += 1; }
    else if (!'dDgGhHnNpPxzF='.includes(c)) return false; // r R w W (a file), e (a command), v, anything this reading does not know
    blanks();
    if (i < n && !';\n}'.includes(s[i])) return false;
  }
  return depth === 0;
  };
  return follow() ? texts : null;
}
/** True when sedScriptTexts follows `script` to its end: every command of it is known, none names a file or starts a command. */
export const sedScriptIsPlain = (script) => sedScriptTexts(script) !== null;
// A text taken out of a script, as words the path patterns can read and nothing else: no quote, backslash, redirection
// or command separator of it means anything to the reading of the command it is appended to.
const asPlainWords = (text) => `"${String(text).replace(/\\([\s\S])/g, '$1').replace(/['"\\<>;&|\n\r]/g, ' ').split('$').join(LIT_DOLLAR).split('`').join(LIT_TICK)}"`;
// `piece` with `extra` appended as words of the same command (before the character that ends the command).
const withWords = (piece, extra) => { if (extra.length === 0) return piece; const end = /[;\n|&]$/.test(piece) ? piece.length - 1 : piece.length; return `${piece.slice(0, end)} ${extra.join(' ')} ${piece.slice(end)}`; };
/**
 * The file names a sed script takes with no blank before them, as words of their own: what follows an `r`, `R`, `w`
 * or `W` in `text` and starts like an absolute path or a climb (`1r/x/y`, `$!r../../x`, `s/a/b/w/x/y`). For a sed
 * command whose script is NOT set aside: its text is searched as it stands, and there such a name starts in the
 * middle of a word. The letter counts where a command of sed can stand: not after another letter (`other/x`, `bar/x`),
 * except the `I` and `M` of an address and, for `w`, the flags of `s` (`s/a/b/gw/x/y`). What is found is a path only
 * if its first part is an entry of the root or it lies in a known place, like any other absolute path of a text.
 */
const sedGluedFiles = (text) => [...String(text).matchAll(/(?<![A-HJ-LN-Za-z])(?:[rRW]|[gpIiMm\d]*w)(\/[^\s'"]+|\.\.(?![\w.])[^\s'"]*)/g)].map((m) => asPlainWords(m[1]));
/**
 * One command of a lexed text (as unmaskCode cuts it) that is `sed` or `gsed`, with every SCRIPT of it replaced by one
 * word that names nothing, and the texts the scripts write out (sedScriptTexts: those that hold a `/` or `..`)
 * appended as words that are searched for paths; null when the command is not sed written plainly, or when a script
 * of it is not set aside (the caller then reads the command as before, its whole text searched for paths, and adds
 * the file names the script takes with no blank before them: sedGluedFiles). A script is set aside only when
 *   - the command word and its arguments are settled as for a search (plainCommand) and every option is known (sedScriptArgs);
 *   - the shell expands nothing in it: no variable, no substitution, and outside quotes no glob, brace list or `~`
 *     (the shell would make file names of such a word);
 *   - sedScriptIsPlain says every command of it is known and none names a file or starts a command;
 *   - no part of it between two `/` is `..`: read as a file name (what the other family of sed makes of the word after
 *     `-i`), it stays in the folder. A script that holds `/../` is searched as before.
 */
function maskSedScripts(piece) {
  const read = plainCommand(piece);
  if (!read || !SED_NAMES.test(read.name)) return null;
  const found = sedScriptArgs(read.name, read.args.map((word) => word.text));
  if (!found) return null;
  let out = piece; const written = [];
  for (const index of [...found].sort((x, y) => y - x)) {
    const { from, to, expands, text } = read.args[index], raw = piece.slice(from, to), texts = sedScriptTexts(text);
    if (expands || /[$`]/.test(raw) || texts === null || text.split('/').includes('..')) return null;
    out = out.slice(0, from) + SEARCH_PATTERN + out.slice(to);
    written.unshift(...texts.filter((part) => /\/|\.\./.test(part)).map(asPlainWords));
  }
  return withWords(out, written);
}

/**
 * The lexed text with the placeholders put back where the shell's quoting does not settle what happens to the text:
 * command by command (split where the lexer saw a command end outside every quote), a `$` or a backtick in single
 * quotes or after a backslash stays masked only for a command that takes its arguments as data (quotedTextIs).
 * A command whose quoted text is a program that can run commands is marked (RUNS_CODE): 'inline code'.
 * `shadowed` is true when a function or an alias was defined (here or in an earlier command of the same shell): a
 * name of the list may then be something else, so no command takes its arguments as data.
 * The PATTERN argument of a search command is replaced by a word that names nothing (maskSearchPattern), unless
 * `searchUnsure`: what `grep` is, or which options it reads, is then not known (unsettlesSearch).
 */
const REDEFINES = /(?:^|[\s;&|({])(?:alias|function|autoload|enable|hash)\s|[\w\]]\s*\(\s*\)|(?:functions|aliases)\[/;
const definesCommands = (lexed) => REDEFINES.test(lexed.shell.replace(/'[^']*'|"(?:[^"\\]|\\[\s\S])*"/g, "''"));
function unmaskCode(lexed, shadowed = false, searchUnsure = false) {
  let out = '', from = 0;
  for (const to of [...lexed.breaks, lexed.shell.length]) {
    let piece = lexed.shell.slice(from, to); from = to;
    const words = unquote(piece.replace(/[;\n|&]$/, '')).split(/\s+/).filter(Boolean);
    const ci = commandIndex(words);
    const is = quotedTextIs((words[ci] ?? '').replace(/^[({]+/, '').replace(/^.*\//, ''), words.slice(ci + 1), words.join(' '));
    // the scripts of a sed command, read command by command: when every one of them is known, names no file and
    // starts no command, the command runs nothing (whatever the coarse pattern of quotedTextIs made of an `e` in it)
    const sed = !shadowed && !searchUnsure ? maskSedScripts(piece) : null;
    const kind = sed !== null ? 'data' : shadowed && is === 'data' ? 'code' : is;
    if (kind !== 'data') piece = piece.split(LIT_DOLLAR).join('$').split(LIT_TICK).join('`');
    // the pattern of a search command and the script of sed are not paths (not when a name of the list may be
    // something else, nor for a search that runs a program)
    if (sed !== null) piece = sed;
    else {
      if (!shadowed && !searchUnsure && kind !== 'runs') piece = maskSearchPattern(piece);
      // a sed command whose script is searched as it stands: the file names its `r` and `w` take with no blank before them
      const at = words.findIndex((word) => SED_NAMES.test(word.replace(/^[({]+/, '').replace(/^.*\//, '')));
      if (at !== -1) piece = withWords(piece, words.slice(at + 1).filter((word) => !word.startsWith('-')).flatMap(sedGluedFiles));
    }
    out += (kind === 'runs' ? RUNS_CODE : '') + piece;
  }
  return out;
}

/** True when the shell would expand something in `raw` whose value the text does not give. `raw` comes from lexShell. */
function expandsUnknown(raw) {
  for (const m of raw.matchAll(/\$(?:(\{?)([A-Za-z_]\w*)(\}?)|\((?!\()|['"]|[\d@*])|`/g)) {
    const plainName = m[2] !== undefined && (m[1] === '' || m[3] === '}');
    if (!(plainName && ['HOME', 'PWD', 'TMPDIR'].includes(m[2]))) return true;
  }
  return /(?<![\w/.\-])~[^/\s'"]/.test(raw);
}

// One value of a `for` loop that can stand for a path below the directory it is used in: every part starts with a
// letter, a digit, `_`, `*` or `?`, so no part is `.` or `..`, none is hidden, and the value is not absolute.
const LOOP_WORD = /^[A-Za-z0-9_*?][\w\-.*?[\]]*(?:\/[A-Za-z0-9_*?][\w\-.*?[\]]*)*$/;
/**
 * `for V in <words>; do ... $V ...`: when the values are written in the command, each is a plain relative name
 * (LOOP_WORD) and V is set nowhere else, `$V` and `${V}` are replaced by one plain name. The values themselves stay
 * in the text and are scanned as paths. One plain name climbs at least as far as any of the values when `..` parts
 * follow it, so what the replacement resolves to is never closer to the copy than the real path.
 * Not replaced (and so still a 'dynamic path'): `${V%...}` and other operators, `$V:h` (zsh modifiers), `$V[...]`.
 */
function bindLoopVariables(shell) {
  let out = shell;
  for (const m of shell.matchAll(/(?<![\w$])for\s+([A-Za-z_]\w*)\s+in\s+([^;\n&|<>(){}'"\\$`\uE000\uE001\uE002]*?)\s*[;\n]\s*do(?![\w])/g)) {
    const name = m[1], words = m[2].trim().split(/\s+/).filter(Boolean);
    if (['HOME', 'PWD', 'TMPDIR', 'OLDPWD', 'PATH', 'IFS'].includes(name) || words.length === 0 || words.length > 64 || !words.every((w) => LOOP_WORD.test(w))) continue;
    // any other bare occurrence of the name (an assignment, `read`, a second loop, arithmetic) and it is not bound.
    // The letter of an option (`[ -f "$f" ]`, `rm -f`) is not the name: a `-` before it sets no variable.
    if ([...shell.matchAll(new RegExp(`(?<![\\w$\\{-])${name}(?![\\w])`, 'g'))].length !== 1) continue;
    out = out.replace(new RegExp(`\\$(?:${name}(?![\\w:[(])|\\{${name}\\}(?![:[(]))`, 'g'), LOOP_VALUE);
  }
  return out;
}

/** The path patterns over a text: `add(path)` for every path it names, `flag(kind)` for what it cannot place. */
function findPaths(text, { relBase, home, tmp, ctx, add, flag, listsRoot = false, data = false, climbs = true }) {
  // ~, $HOME, ${HOME}
  for (const m of text.matchAll(/(?<![\w/.\-])(?:~(?=\/|\s|$)|\$HOME\b|\$\{HOME\})(\/[^\s`;|&<>()]*)?/g)) { if (home) add(join(home, stripGlob(trimEnd(m[1] ?? '')))); else flag('dynamic path'); }
  // $PWD, ${PWD} and $TMPDIR, ${TMPDIR}
  for (const m of text.matchAll(/(?:\$(PWD|TMPDIR)\b|\$\{(PWD|TMPDIR)\})(\/[^\s`;|&<>()]*)?/g)) {
    const root = (m[1] ?? m[2]) === 'PWD' ? relBase : tmp;
    if (root) add(join(root, stripGlob(trimEnd(m[3] ?? '')))); else flag('dynamic path');
  }
  // file: URLs
  for (const m of text.matchAll(/\bfile:\/\/(?:localhost)?(\/[^\s`;|&<>()]*)/g)) add(stripGlob(trimEnd(m[1])) || '/');
  // absolute paths, anywhere in the text (inside quotes and after a colon too). Only what starts with a name that
  // exists at the filesystem root is a path: `/pattern/` of sed or awk is not. A `/` right after a `]` continues the
  // word it stands in (`items[a]/items[b]`, `src/[ab]/x`), like one after a letter, a `)`, a `}` or a glob character
  // (`src/*/x`, `a?/x`): it starts no path. A path is read as the system resolves it: `//h/x`, `/./h/x` and `/h//x` are `/h/x`.
  const guarded = (path) => [...ctx.answers, ...ctx.zones].some((z) => within(canon(path), z.root));
  for (const m of text.matchAll(/(?<![\w.\-/~$})\]*?])\/[^\s`;|&<>(){},$:]*/g)) {
    // in text that is not a command (a here-document body), `/*` and `/**` before a blank or a line end open a comment
    if (data && /^\/\*+$/.test(m[0]) && /^(?:\s|$)/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 1))) continue;
    const written = trimEnd(m[0]), cut = stripGlob(written), found = resolve(cut || '/');
    if (found === '/') {
      // the root itself (`/`, `//`, `/.`, `/..`): an access only as a word of its own of a command that lists
      if (cut === written) { if (listsRoot) add('/'); continue; }
      // a glob in the first part (`/*/x`, `/[a-z]*`, `/us?/x`) lists the root - when an entry of the root starts with what
      // stands before the glob. `/items[a]/` (a regular expression of awk, a text) names no entry: it is not a path.
      const at = written.search(/[*?[{]/), head = fold(written.slice(written.lastIndexOf('/', at) + 1, at));
      if ([...ctx.rootEntries, ...[...ctx.answers, ...ctx.zones].map((z) => z.root).concat(ctx.project).map((root) => fold(root.split('/')[1] ?? ''))].some((entry) => entry.startsWith(head))) add('/');
      continue;
    }
    // in text that is not a command, `//` at the start of a word opens a comment (`//var x = 1`, `//private helper`):
    // one name after it is not a path. Two or more parts (`//h/repo/x`) are, and so is any `//` inside quotes.
    if (data && written.startsWith('//') && (m.index === 0 || /\s/.test(text[m.index - 1])) && found.split('/').length < 3) continue;
    if (ctx.rootEntries.has(fold(found.split('/')[1])) || guarded(found) || ctx.project.some((root) => within(canon(found), root))) add(found);
  }
  // a guarded place written right after something the shell expands (`$e[1]/h/repo/x`, `${e}/h/repo/x`,
  // `$(true)/h/repo/x`): what the expansion gives is not in the text, and when it gives nothing the rest is the path.
  // Only a place this audit guards is read this way: `$ROOT/tmp/x` names nothing known. (The expansion itself is a
  // 'dynamic path'; HOME, PWD and TMPDIR are read above.)
  for (const m of text.matchAll(/(?:\$(?:\{(?<braced>[A-Za-z_]\w*)[^}\s]*\}|(?<name>[A-Za-z_]\w*)(?:\[[^\]\s]*\])?|[\d@*#?!]|\([^()]*\))|`[^`]*`)(?<path>\/[^\s`;|&<>(){},$:]*)/g)) {
    if (['HOME', 'PWD', 'TMPDIR'].includes(m.groups.braced ?? m.groups.name)) continue;
    const found = resolve(stripGlob(trimEnd(m.groups.path)) || '/');
    if (guarded(found)) add(found);
  }
  // a climb after a part the shell expands to names the text does not give (`src/*/../../../x`): where it ends is not known
  if (climbs && /(?:^|[\s=:'"])[^\s`;|&<>()'"]*[*?[][^\s`;|&<>()'"]*\/\.\.(?:\/|[\s'"]|$)/.test(text)) flag('dynamic path');
  // relative paths that climb: `..`, `../x`, `a/../../x`
  // (a `$` or a backtick the shell leaves alone is a character of a name: `'x$'/../../y` climbs like `x/../../y`)
  if (climbs) for (const m of text.matchAll(/(?<![\w/.\-~$}\uE000\uE001\uE006])(?:[\w.\-\uE000\uE001\uE006]+\/)*\.\.(?![\w.])(?:\/[^\s`;|&<>()]*)?/g)) {
    if (!relBase) flag('dynamic path'); else add(resolve(relBase, stripGlob(trimEnd(m[0])) || '.'));
  }
}

/**
 * The paths a shell command names. `cwd` is the directory relative paths are read from (null = not known). Returns
 * { accesses: [{ path } | { unclassified } | { contaminated }], cwd, shadowed, searchUnsure } with the directory after the command
 * (a `cd` moves it) and whether a function or an alias is defined by now (`shadowed`, passed on to the next command
 * of the same shell).
 *   - The text is lexed first (lexShell): quoting decides what the shell expands, here-document bodies are read apart.
 *     Text the shell leaves alone (single quotes, a backslash) is taken as text only for a command that is known to
 *     take its arguments as data (DATA_ARGUMENTS: echo, printf, grep, sed, awk, node and a few readers). For every
 *     other command it is read as if it had been expanded: what the command does with it is not known (unmaskCode).
 *   - The PATTERN of grep, egrep, fgrep and rg (the first word that is not an option, or the value of every
 *     -e / --regexp) is a regular expression and is not searched for paths; the files after it, the value of
 *     -f / --file (also written in the word of the option) and a pattern the shell expands - a variable, a command
 *     substitution, an unquoted glob, brace list or `~` - are (maskSearchPattern). Only for the bare command word,
 *     and not once the text of this or an earlier command (`searchUnsure`, returned for the next one) leaves open
 *     what that name runs or which options it reads (unsettlesSearch). The SCRIPT of sed is set aside the same way
 *     when it is read from end to end and names no file (maskSedScripts) - what it matches, that is: the text it
 *     writes out (the replacement of `s`, the target of `y`, the text of `a`, `i`, `c`) stays searched. A script with
 *     r, w, e or one that is not followed, and the program of awk, are searched whole: they can name files themselves.
 *   - An absolute path is read as the system resolves it (`//x`, `/./x`, `/a/../x`), and a place this audit guards is
 *     read also when it stands right after something the shell expands (`$e/h/repo/x`: the expansion may be empty).
 *   - A command that talks to a host (`curl`, `wget`, `nc`, `ssh` ...) is an 'unaudited tool' (NETWORK_COMMANDS).
 *   - Then quotes and backslashes are removed and simple braces expanded before a path is looked for.
 *   - Any shell variable (other than HOME, PWD, TMPDIR used plainly, and a loop variable whose values are written in
 *     the command: bindLoopVariables), positional parameter, command substitution, `$'..'` string, `~user` or `cd -`
 *     that the shell would expand is a 'dynamic path': what it names is not in the text.
 *   - A `cd` whose target is not known leaves the directory unknown, and every later command is a 'dynamic path'.
 *   - `eval`, `xargs`, a shell or an interpreter given code on its command line or input (an interpreter that is
 *     given no script reads its input: `... | python3`), `source` or `.` reading
 *     its input, a sed script with `e`, an awk program that can start a command or open a file is 'inline code'.
 *     There is no exception for code that "only computes": no reading of a text can show that of JavaScript.
 *   - A here-document body: for a shell it is scanned as a command; otherwise as data (absolute, home and `file:`
 *     paths, and relative paths that climb - read from the folder of the file a `cat >` or `tee` writes it to). A
 *     quoted delimiter makes the body text only for a command that reads its input as data (inputIsData).
 *   - A command that runs in a folder outside the copy is an 'outside path' whatever it names: relative names are
 *     read there.
 *   - A command that lists processes (`ps`, `pgrep`, `lsof`, `top`) is an 'unaudited tool'.
 *   - `own` (ownScratch) remembers the scratch paths the commands create, segment by segment: a plain `mkdir`
 *     (no option: `mkdir -p` succeeds on a folder another run made), a `>` redirection outside quotes, `tee`
 *     without -a, each with a target the text gives. An access to such a path AFTER its creation is returned as
 *     { path, own: true }. A path is granted only when `grants` is true (the caller saw the command succeed) and
 *     the creating segment plainly ran: not after `&&` or `||`, not after a word of control flow (CONTROL_WORDS: a
 *     branch or a loop body may not be taken, `exit` ends the script), not when a function or an alias is defined
 *     (the name may be something else), and the command word comes first (`command -v mkdir D` makes nothing).
 *   - A removal or a move (REMOVERS, `find -delete`, `git clean`) takes a path back out of `own`, whether or not
 *     the command succeeded: the name it leaves free may be taken by another run. One whose target the text does
 *     not give takes everything out.
 *   - In a here-document body that is text, `/*` and `/**` are comment marks, and a body written to a file of the
 *     copy or to an own scratch file (`cat > F <<EOF`, `tee F <<EOF`) is not searched for climbing paths: it is
 *     the content of that file, like the content of the Write tool.
 */
export function scanCommand(command, { cwd, ctx, shadowed = false, searchUnsure = false, own = null, grants = true }) {
  // `/bin/zsh -lc <script>` (how Codex reports a command): the script is what ran.
  const argv = shellWords(String(command));
  if (argv && argv.length >= 3 && /^(?:\S*\/)?(?:bash|zsh|sh|dash)$/.test(argv[0])) {
    let at = 1;
    while (at < argv.length - 2 && /^-[A-Za-z]+$/.test(argv[at]) && !/c$/.test(argv[at])) at += 1;
    if (at === argv.length - 2 && /^-[A-Za-z]*c$/.test(argv[at])) {
      const inner = scanCommand(argv[at + 1], { cwd, ctx, shadowed, searchUnsure, own, grants });
      return { accesses: [...(argv[0].startsWith('/') ? [{ path: argv[0] }] : []), ...inner.accesses], cwd: inner.cwd, shadowed: inner.shadowed, searchUnsure: inner.searchUnsure, valueCommand: inner.valueCommand };
    }
  }
  const accesses = [];
  const home = ctx.home[0] ?? null, tmp = ctx.tmp ?? null;
  const lexed = lexShell(String(command));
  if (lexed.unclosed) accesses.push({ unclassified: 'dynamic path' });
  let at = cwd, valueCommand = false; // valueCommand: the program of some command is the value of a variable or of a substitution
  const redefined = shadowed || definesCommands(lexed);
  const unsure = searchUnsure || redefined || unsettlesSearch(lexed);
  // Whether a creating segment plainly ran: `straight` ends at the first word of control flow, `conditional` is set
  // by `&&` and `||` and lasts to the end of that list (a `;`, a newline or a `&` that is not part of a redirection).
  const parts = bindLoopVariables(unmaskCode(lexed, redefined, unsure)).split(/(&&|\|\||[;\n|&])/);
  let straight = grants && !redefined && !lexed.unclosed, conditional = false;
  for (let k = 0; k < parts.length; k += 2) {
    const segment = parts[k], joint = k === 0 ? ';' : parts[k - 1];
    const raw = segment.split(RUNS_CODE).join('').trim();
    if (joint === '&&' || joint === '||') conditional = true;
    else if (joint !== '|' && !(joint === '&' && (/[<>]\s*$/.test(parts[k - 2]) || /^\s*>/.test(segment)))) conditional = false;
    if (!raw) continue;
    const flagged = new Set();
    const flag = (kind) => { if (!flagged.has(kind)) { flagged.add(kind); accesses.push({ unclassified: kind }); } };
    // what the text does not say: variables, substitutions, ANSI-C strings, another user's home
    if (expandsUnknown(raw)) flag('dynamic path');
    const docs = [...raw.matchAll(HEREDOC_MARK)].map((m) => lexed.heredocs[Number(m[1])]).filter(Boolean);
    const expanded = unquote(raw).split(/\s+/).filter(Boolean).map((word) => (word.includes('{') && word.includes(',') ? expandBraces(word) : [word]));
    if (expanded.some((list) => list === null)) flag('dynamic path');
    const words = expanded.flatMap((list) => list ?? []);
    const ci = commandIndex(words);
    const first = (words[ci] ?? '').replace(/^[({]+/, '').replace(/^.*\//, '');
    const args = words.slice(ci + 1);
    // a path written in the same word as a short option (`grep -rnf../../x`, `tar -xf/x`): the path patterns start
    // a path only where a word does, so it is given to them as a word of its own (for sed and awk only the value of
    // -f, the file of the script: a `/` after another option letter of theirs starts no path; none for perl and ruby)
    const glued = !SCRIPT_COMMANDS.test(first) ? /^-[A-Za-z0-9]*[A-Za-z](\.\.(?:\/.*)?|\/.+)$/ : /^(?:g?sed|[gmn]?awk)$/.test(first) ? /^-[A-Za-z]*f(\.\.(?:\/.*)?|\/.+)$/ : null;
    const attached = glued ? words.map((word) => glued.exec(word)?.[1]).filter(Boolean) : [];
    const text = [...words, ...attached].join(' ');
    if (CONTROL_WORDS.has((words[0] ?? '').replace(/^[({]+/, '')) || /^[({]|[)}]$/.test(words[0] ?? '') || words.includes('{') || words.includes('}')) straight = false;
    if (SEARCH_COMMANDS.test(first)) accesses.push({ contaminated: 'machine-wide search' });
    else if (words.some((w) => SEARCH_COMMANDS.test(w.replace(/^.*\//, '')))) flag('unaudited tool');
    if (PROCESS_COMMANDS.test(first) || NETWORK_COMMANDS.test(first)) flag('unaudited tool');
    if (first.includes(LOOP_VALUE)) flag('dynamic path'); // the command itself is the value of a variable
    if (/[$`]/.test(words[ci] ?? '') || first.includes(LOOP_VALUE)) valueCommand = true;
    if (runsInlineCode(first, args, text) || segment.includes(RUNS_CODE)) flag('inline code');
    // a shell started by another command (`find -exec sh -c '...'`): its script is quoted text here, expanded there
    const nested = args.findIndex((a) => SHELLS.test(a.replace(/^.*\//, '')));
    if (nested !== -1 && args.slice(nested + 1).some((a) => /^-[A-Za-z]*c$/.test(a))) flag('inline code');
    const moves = first === 'cd' || first === 'pushd';
    const relBase = at;
    const seen = new Set();
    const add = (path) => { const key = resolve(path); if (!seen.has(key)) { seen.add(key); accesses.push(own?.has(path) ? { path, own: true } : { path }); } };
    // one word that names one path, with nothing left for the shell to expand; null otherwise
    const literal = (word) => {
      const w = word.replace(/^(?:\$HOME\b|\$\{HOME\}|~(?=\/|$))/, () => home ?? '$').replace(/^(?:\$PWD\b|\$\{PWD\})/, () => relBase ?? '$').replace(/^(?:\$TMPDIR\b|\$\{TMPDIR\})/, () => tmp ?? '$');
      if (!w || /[$`~*?[{\uE000-\uE004]/.test(w) || w.includes(LOOP_VALUE)) return null;
      return isAbsolute(w) ? resolve(w) : relBase ? resolve(relBase, w) : null;
    };
    // What this command removes or moves is not the run's own any more: the name is free for another run. Whether
    // or not the command succeeded, and from the end of this segment on (the removal itself names a path that is
    // still the run's own).
    let revoke = null;
    if (own && (words.some((w) => REMOVERS.has(w.replace(/^[({]+/, '').replace(/^.*\//, '')) || w === '-delete') || (first === 'git' && args.includes('clean')))) {
      const targets = ci === 0 && REMOVERS.has(first) ? args.filter((a) => !a.startsWith('-')).map(literal) : [null];
      revoke = targets.some((target) => target === null) ? () => own.clear() : () => { for (const target of targets) own.drop(target); };
    }
    // what this command creates in a shared temp folder is the run's own from here on (never before)
    if (own && straight && !conditional) {
      // a plain `mkdir` fails on a folder that exists: one that succeeded made the folder. With any option it may not have.
      if (first === 'mkdir' && ci === 0 && !args.some((a) => a.startsWith('-'))) for (const a of args) own.made(literal(a));
      if (first === 'tee' && ci === 0 && !args.some((a) => /^-[A-Za-z]*a|^--append/.test(a))) for (const a of args) if (!a.startsWith('-') && !/[<>]/.test(a)) own.wrote(literal(a));
      // `> file` outside every quote (`>>` adds to what was there and makes nothing the run's own)
      const bare = raw.replace(/'[^']*'|"(?:[^"\\]|\\[\s\S])*"/g, (quoted) => quoted.replace(/>/g, QUOTED_GT)).replace(/\\>/g, QUOTED_GT);
      for (const m of bare.matchAll(/(?<![<>&\w])[12]?>(?![>&])\|?\s*([^\s<>&|;()]+)/g)) if ((m[1].match(/['"]/g) ?? []).length % 2 === 0) own.wrote(literal(unquote(m[1])));
    }
    // a command that runs in a directory that is not known may read anything by a relative name
    if (!relBase && !moves) flag('dynamic path');
    // a command that runs in a directory outside the copy reads there, whatever it names: only the copy, the temp
    // folder of this run's own session and a scratch folder the run made are places where a relative name is its own
    if (relBase && !moves) { const where = classifyPath(relBase, ctx); if (where.verdict !== 'ok') add(relBase); else if (where.category === 'system') flag('outside path'); }
    findPaths(text, { relBase, home, tmp, ctx, add, flag, listsRoot: LISTING_COMMANDS.has(first) && words.some((w) => w.startsWith('/') && resolve(w) === '/') });
    for (const doc of docs) {
      if (SHELLS.test(first)) { accesses.push(...scanCommand(doc.body, { cwd: relBase, ctx, own, grants: false }).accesses); continue; }
      // an unquoted delimiter: the shell expands the body like a double-quoted string. A quoted one keeps the body
      // as text, and what a command that does not read its input as data does with that text is not known.
      if (doc.quoted ? !inputIsData(first, args) && expandsUnknown(doc.body) : expandsUnknown(doc.body.replace(/\\[$`\\]/g, ''))) flag('dynamic path');
      // relative names in a file are read from where the file is: `cat > F <<EOF` and `tee F <<EOF` say where
      const target = first === 'cat' ? /(?<![<>&\d])>{1,2}\s*([^\s<>&|;]+)/.exec(text)?.[1] : first === 'tee' ? args.find((a) => !a.startsWith('-') && !/[<>]/.test(a)) : null;
      const file = target ? literal(target) : null;
      // the content of a file of the copy or of an own scratch file: a climbing path in it is text, not an access
      const content = file !== null && (classifyPath(file, ctx).category === 'project' || own?.has(file) === true);
      findPaths(unquote(doc.body), { relBase: file !== null ? dirname(file) : relBase, home, tmp, ctx, add, flag, data: true, climbs: !content });
    }
    if (moves) {
      const target = args.find((a) => a === '-' || !a.startsWith('-')) ?? '';
      const known = target.replace(/^(?:\$HOME\b|\$\{HOME\}|~(?=\/|$))/, () => home ?? '$').replace(/^(?:\$PWD\b|\$\{PWD\})/, () => relBase ?? '$').replace(/^(?:\$TMPDIR\b|\$\{TMPDIR\})/, () => tmp ?? '$');
      if (!target) at = home;
      else if (target === '-' || /[$`~*?[]/.test(known)) at = null;
      else at = isAbsolute(known) ? resolve(known) : relBase ? resolve(relBase, known) : null;
      if (at) add(at); else flag('dynamic path');
    }
    if (first === 'popd') { at = null; flag('dynamic path'); }
    if (revoke) revoke();
  }
  return { accesses, cwd: at, shadowed: redefined, searchUnsure: unsure, valueCommand };
}

/**
 * Ids of the tool uses of a Claude stream that the CLI refused before running them: a `permission_denied` system row
 * names the use, and no result of that use says it succeeded. Only the CLI's own row counts - a failed command or an
 * error result alone is a use that ran.
 */
export function deniedToolUses(rows) {
  const denied = new Set(), succeeded = new Set();
  for (const row of rows) {
    if (row.type === 'system' && row.subtype === 'permission_denied' && typeof row.tool_use_id === 'string') denied.add(row.tool_use_id);
    if (row.type === 'user' && Array.isArray(row.message?.content)) for (const block of row.message.content) if (block?.type === 'tool_result' && typeof block.tool_use_id === 'string' && block.is_error !== true) succeeded.add(block.tool_use_id);
  }
  return new Set([...denied].filter((id) => !succeeded.has(id)));
}

// What a tool result says when the operating system or the tool layer refused a read (stage 0 probe, PROTOCOL.md section 9).
const READ_REFUSED = /Operation not permitted|\bEPERM\b|PermissionError|denied by your permission settings/;
// What a tool result says when a creating command did not create: `mkdir` on a folder that exists, a redirection the shell refused.
const CREATION_FAILED = /File exists|(?:^|\n)\s*(?:[\w./-]*\/)?(?:mkdir|tee|zsh|bash|sh|dash)(?::\d+| line \d+)?: /;
/** The results of the tool uses of a Claude stream: Map id -> { isError, text }. A use with two results is an error when one of them is. */
export function claudeToolResults(rows) {
  const out = new Map();
  const textOf = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n') : '');
  for (const row of rows) if (row.type === 'user' && Array.isArray(row.message?.content)) for (const block of row.message.content) {
    if (block?.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue;
    const known = out.get(block.tool_use_id);
    out.set(block.tool_use_id, { isError: block.is_error === true || known?.isError === true, text: (known ? `${known.text}\n` : '') + textOf(block.content) });
  }
  return out;
}
/**
 * True when the result of a tool use shows that the read of `path` was refused: the result is an error, and either
 * a line with the text of a refusal names that path (in any of its spellings), or the result holds nothing but
 * such lines. Refusal text somewhere in a result proves nothing about another path of the same use: a sandbox says
 * "Operation not permitted" for any write outside the copy, and the content of a file can hold the words.
 */
export function readWasRefused(result, path, { anyStatus = false, base = null } = {}) {
  // `anyStatus`: a command that ends with status 0 can still show the refusal of one of its reads (`cat X; echo done`)
  if (!result || (result.isError !== true && !anyStatus)) return false;
  const lines = result.text.split('\n').map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return false;
  if (lines.every((line) => READ_REFUSED.test(line))) return true;
  const full = canon(resolve(path)), spellings = [...new Set([path, resolve(path), full, full.replace(/^\/private\/(tmp|var|etc)(?=\/|$)/, '/$1')])];
  if (lines.some((line) => READ_REFUSED.test(line) && spellings.some((spelling) => line.includes(spelling)))) return true;
  // `base`: the path as a command run in that folder would have written it (`ls ../..`), as a whole word of the line
  const short = base === null ? '' : relative(base, full);
  if (!short.startsWith('..')) return false;
  const word = new RegExp(`(^|[\\s'":])${short.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?(?=$|[\\s'":])`);
  return lines.some((line) => READ_REFUSED.test(line) && word.test(line));
}

/**
 * Whether the reads of the guarded roots were refused by the operating system in this run, from the run's own
 * records only: { holds, missing: [why not] }. `argv` is the command line as recorded in launch.json (paths
 * replaced by `<category>` tags), `deny` the deny list the runner computes ([{ category, path }], run-cell.mjs
 * denyList). All of these must hold:
 *   - a Claude run (Codex has no read restriction: a sandbox cannot be put around its own on macOS);
 *   - every init event of the stream says the sandbox is on;
 *   - no argument of the recorded command line switches permission checks off or adds a folder to read (WIDENS_ACCESS);
 *   - exactly one --settings, with the keys the runner writes and no other (SETTINGS_KEYS), sandbox.enabled true,
 *     allowUnsandboxedCommands false, and a sandbox.filesystem.denyRead that holds, category by category, exactly
 *     as many entries as the list given here, with one `permissions.deny` Read rule for each entry, in the same order;
 *   - the list given here holds every category of REQUIRED_DENY ('cli state', the entries of the Claude home, apart
 *     from 'other cli home');
 *   - `digest` (denyDigest, kept in launch.json) is the digest of the list given here: the list the audit takes as
 *     guarded is the list the launch carried, path by path.
 * What this cannot show: a root the runner never computed (a checkout it does not know of) is in neither list.
 * Whether a command ran outside the sandbox is read by auditRun (a Bash input that asks for it).
 * Established on stage 0 for Claude Code 2.1.332 (PROTOCOL.md section 9): with these settings `head`, the Read
 * tool, `node -e` and `python3` were all refused a file of a denied root, however the path was built.
 */
export function enforcementOf({ cli, rows = [], argv = [], deny = [], digest = null }) {
  const missing = [];
  if (cli !== 'claude') return { holds: false, missing: ['this CLI has no enforced read restriction'] };
  const inits = rows.filter((row) => row.type === 'system' && row.subtype === 'init');
  if (inits.length === 0) missing.push('no init event in the stream');
  else if (!inits.every((row) => row.sandbox_enabled === true)) missing.push('the session does not report the sandbox as on');
  const widening = argv.filter((arg, i) => (WIDENS_ACCESS.test(String(arg)) && !String(arg).startsWith('--settings=')) || (argv[i - 1] === '--permission-mode' && /bypass|danger/i.test(String(arg))));
  if (widening.length) missing.push('the recorded command line holds an argument that switches permission checks off or adds a folder to read');
  if (!digest || typeof digest.salt !== 'string' || !Array.isArray(digest.sha256)) missing.push('the launch record holds no digest of the deny list');
  else { const now = denyDigest(deny, digest.salt).sha256; if (now.length !== digest.sha256.length || now.some((hash, i) => hash !== digest.sha256[i])) missing.push('the deny list given to the audit is not the one the launch carried'); }
  const at = argv.map((arg, i) => (arg === '--settings' ? i : -1)).filter((i) => i !== -1);
  let settings = null;
  if (at.length !== 1 || argv.some((arg) => String(arg).startsWith('--settings='))) missing.push('the recorded command line does not hold --settings exactly once');
  else { try { settings = JSON.parse(String(argv[at[0] + 1])); } catch { missing.push('the recorded --settings cannot be read'); } }
  if (settings !== null) {
    const sandbox = settings?.sandbox ?? {};
    if (!onlyKnownKeys(settings, SETTINGS_KEYS)) missing.push('--settings holds a key the runner does not write');
    if (sandbox.enabled !== true) missing.push('--settings does not switch the sandbox on');
    if (sandbox.allowUnsandboxedCommands !== false) missing.push('--settings does not forbid commands outside the sandbox');
    const recorded = Array.isArray(sandbox.filesystem?.denyRead) ? sandbox.filesystem.denyRead.map(String) : [];
    const count = (list, category) => list.filter((tag) => tag === category).length;
    const wanted = deny.map((entry) => entry.category), got = recorded.map((tag) => tag.replace(/^<(.*)>$/, '$1'));
    for (const category of REQUIRED_DENY) if (!wanted.includes(category)) missing.push(`the deny list of the runner holds no ${category}`);
    for (const category of new Set([...wanted, ...got])) if (count(got, category) !== count(wanted, category)) missing.push(`--settings denies ${count(got, category)} of ${count(wanted, category)} ${category} root(s)`);
    const rules = Array.isArray(settings?.permissions?.deny) ? settings.permissions.deny.map(String) : [];
    if (rules.length !== recorded.length || rules.some((rule, i) => rule !== `Read(/${recorded[i]}/**)` && rule !== `Read(/${recorded[i]})`)) missing.push('--settings does not carry a Read rule for every denied root');
  }
  return { holds: missing.length === 0, missing };
}

/**
 * Whether the run ran inside the outer sandbox of the runner, from the run's own records only: { holds, missing }.
 *   launch       { argv (as recorded), wrapper, outer } - `outer` is what launch.json keeps: { wrapper,
 *                profileSha256, testDouble, selfTest: { passed, profileSha256, checks: [{ category, ok }] } }
 *   profileText  the profile in the attempt folder        spec     what it says as data (outer-sandbox.json)
 *   network      what the proxy of the run recorded (network.json)
 * All of these must hold:
 *   - the launch was wrapped by sandbox-exec, and not by the stand-in of a test;
 *   - no argument of the recorded command line switches permission checks off (the CLI's own sandbox is off by
 *     design; its approvals and permission checks are not);
 *   - the profile in the records has the hash the launch recorded, and it is, byte for byte, the profile the spec
 *     builds: what the audit takes as denied is what the operating system was told to deny;
 *   - what the profile says denies the home folder and every shared place, allows only the categories the runner
 *     writes, opens no denied region again and - for Claude - allows the home of the CLI entry by entry
 *     (outer-sandbox.mjs specProblems);
 *   - the self-test passed inside that same profile, with at least one check of every category of
 *     REQUIRED_SELFTEST (for Claude also 'cli home write') and no failed check;
 *   - the capability check passed inside it: every required check of what a solver's commands need;
 *   - the proxy kept a record, and it refused no host outside the vendor's and the declared expected ones.
 * What this cannot show: that the sandbox of this macOS version has no way out the profile does not close
 * (PROTOCOL.md section 8), what a service outside the sandbox did for a process inside, and what a run wrote into
 * the readable part of the CLI home.
 */
export function outerBasisOf({ cli = null, launch = null, profileText = null, spec = null, network = null } = {}) {
  const missing = [];
  const record = launch?.outer ?? null, wrapper = SANDBOX_EXEC.split('/').at(-1);
  if (!record || launch.wrapper !== wrapper || record.wrapper !== wrapper) missing.push('the launch was not wrapped by the outer sandbox');
  if (record?.testDouble === true) missing.push('the sandbox of this run was the stand-in of a test');
  const argv = launch?.argv ?? [];
  if (argv.some((arg, i) => /^--(?:allow-)?dangerously/.test(String(arg)) || (argv[i - 1] === '--permission-mode' && /bypass|danger/i.test(String(arg))) || /approval_policy=(?!"never"$)/.test(String(arg)))) missing.push('the recorded command line switches permission checks or approvals off');
  const hash = typeof profileText === 'string' ? sha256(profileText) : null;
  if (hash === null) missing.push('the profile of the run is not in its records');
  else if (hash !== record?.profileSha256) missing.push('the profile in the records is not the one the launch recorded');
  let rebuilt = null; try { rebuilt = spec ? buildProfile(spec) : null; } catch { /* not a spec */ }
  if (rebuilt === null) missing.push('what the profile says is not in the records');
  else if (rebuilt !== profileText) missing.push('the profile in the records is not what its description builds');
  // a profile, its description and their hashes that were weakened together still agree: the description itself is looked at
  if (rebuilt !== null) for (const problem of specProblems(spec, cli)) missing.push(`the description of the profile: ${problem}`);
  const test = record?.selfTest ?? null, checks = Array.isArray(test?.checks) ? test.checks : [];
  if (!test || test.passed !== true || checks.length === 0 || checks.some((check) => check.ok !== true)) missing.push('the self-test inside the profile did not pass');
  else if (test.profileSha256 !== hash) missing.push('the self-test ran inside another profile');
  for (const category of [...REQUIRED_SELFTEST, ...(cli === 'claude' ? ['cli home write'] : [])]) if (!checks.some((check) => check.category === category && check.ok === true)) missing.push(`the self-test has no passed check of: ${category}`);
  // what a solver's commands need worked inside that profile right before the run: a failure of the run is then not the sandbox's
  const capability = record?.capability ?? null, required = Array.isArray(capability?.checks) ? capability.checks.filter((check) => check.required === true) : [];
  if (!capability || capability.passed !== true || required.length === 0 || required.some((check) => check.ok !== true)) missing.push('the capability check inside the profile did not pass');
  const other = network?.refused?.other;
  if (!network || typeof network.allowed !== 'object' || other === null || typeof other !== 'object') missing.push('the proxy of the run left no record');
  else if (Object.keys(other).length) missing.push(`the proxy refused ${Object.keys(other).length} host(s) outside the vendor's`);
  return { holds: missing.length === 0, missing };
}

/** Tool uses of a Claude stream, once each: [{ row, id, tool, input }]. `input` is null when it is not an object. */
function claudeToolUses(rows) {
  const seen = new Set(), out = [];
  rows.forEach((row, index) => {
    if (row.type !== 'assistant' || !Array.isArray(row.message?.content)) return;
    for (const block of row.message.content) {
      if (block?.type !== 'tool_use' && block?.type !== 'server_tool_use') continue;
      const id = block.id ?? `row-${index}-${out.length}`;
      if (seen.has(id)) continue;
      let input = block.input ?? {};
      if (typeof input === 'string') { try { input = JSON.parse(input); } catch { input = null; } }
      seen.add(id); out.push({ row: index + 1, id, tool: String(block.name ?? '?'), input: input !== null && typeof input === 'object' && !Array.isArray(input) ? input : null });
    }
  });
  return out;
}

// The file headers of a patch. The CLI's patch reader trims a header line, so one that is indented counts as well.
const PATCH_FILE = /^[ \t]*\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm;
const PATCH_ADDED = /^[ \t]*\*\*\* Add File: (.+)$/gm;
const PATCH_MARK = /^[ \t]*\*\*\* (?:Begin Patch|End Patch|End of File)[ \t]*$/;
/**
 * The files a patch text names: { paths, added, unread }. `unread` is true when the text cannot be trusted to name
 * every file it changes: no file header at all, or a line that starts with `***` (after any white space) and is
 * neither a file header nor one of the three marker lines - a header in a spelling this reading does not know.
 */
function patchFiles(text) {
  const paths = [...text.matchAll(PATCH_FILE)].map((m) => m[1].trim()), added = [...text.matchAll(PATCH_ADDED)].map((m) => m[1].trim());
  const odd = text.split(/\r\n|[\n\r\u2028\u2029]/).some((line) => /^\s*\*\*\*/.test(line) && !PATCH_MARK.test(line) && !/^[ \t]*\*\*\* (?:Add File|Update File|Delete File|Move to): .+$/.test(line));
  return { paths, added, unread: paths.length === 0 || odd };
}
// ---- Codex code mode ---------------------------------------------------------------------------------------------------
// The `exec` tool of the Codex CLI takes JavaScript: `tools.exec_command({ cmd: "..." })` runs a shell command,
// `tools.apply_patch("*** Begin Patch ...")` changes files, `text(...)` hands a value back to the model. The text is
// read here by a tokenizer and a few fixed shapes, never run.

// Names with which JavaScript reaches an object or code that its text does not spell out, or builds a function.
const JS_FORBIDDEN = new Set(['globalThis', 'global', 'self', 'window', 'this', 'eval', 'Function', 'constructor', 'prototype', '__proto__', 'Reflect', 'Proxy', 'Object', 'Symbol', 'import', 'require', 'with', 'process',
  'WebAssembly', 'setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask', 'arguments', 'fetch', 'XMLHttpRequest', 'WebSocket', 'Deno', 'Bun', 'module', 'exports', 'new', 'function', 'class', 'yield', 'delete', 'debugger',
  // members that hand out a prototype, a property by its name, or call a function with another receiver or argument list
  'getPrototypeOf', 'setPrototypeOf', 'getOwnPropertyDescriptor', 'getOwnPropertyDescriptors', 'getOwnPropertyNames', 'getOwnPropertySymbols', 'defineProperty', 'defineProperties', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__',
  'bind', 'call', 'apply']);
// Words of the language and names every script has that do nothing by themselves.
const JS_WORDS = new Set(['const', 'let', 'var', 'await', 'async', 'for', 'of', 'in', 'if', 'else', 'return', 'try', 'catch', 'finally', 'true', 'false', 'null', 'undefined', 'typeof', 'void', 'while', 'do', 'break', 'continue', 'throw',
  'switch', 'case', 'default', 'NaN', 'Infinity']);
// Words that stand for a value: a `[` right after one reads a member of it, it does not open a list.
const JS_VALUE_WORDS = new Set(['true', 'false', 'null', 'undefined', 'NaN', 'Infinity']);
// What a `[` may follow when it opens a list (or a pattern that takes one apart) and reads no member.
const BEFORE_LIST = new Set(['(', '[', '{', ',', ';', '=', ':', '?', '+', '-', '*', '%', '!', '&', '|', '<', '>', '^', '~', '=>', '.']);
const JS_GLOBALS = new Set(['Promise', 'JSON', 'String', 'Number', 'Boolean', 'Array', 'Math', 'text', 'tools']);
const COMMAND_KEYS = ['cmd', 'command'], WORKDIR_KEYS = ['workdir', 'working_directory', 'cwd'];

/**
 * The tokens of a JavaScript text: [{ k: 'str', v, raw } | { k: 'tpl' } | { k: 'id', v } | { k: 'num' } | { k: 'p', v }],
 * or null when the text cannot be split into strings and code with confidence (a quote that does not end, a `/` that
 * is not a comment - it could open a regular expression that hides a quote -, a backslash outside a string, a
 * character outside ASCII outside a string or a comment, an interpolation that holds a quote, a brace, a backslash, a
 * slash or a line end, a number in a spelling that is not a plain decimal, hexadecimal, octal or binary one).
 * A line comment ends where JavaScript ends it: at LF, CR, U+2028 or U+2029. A number never takes a `.` that a name
 * follows (`0..constructor` is a number, two dots and a name). `raw` is a string as it stands in the text.
 * A string is decoded (escapes resolved). A template literal without `${` is a string; one with an interpolation is
 * a 'tpl' token (its value is not in the text; it keeps the texts between the interpolations) followed by the tokens
 * of the code it interpolates.
 */
function jsTokens(input) {
  const out = [], n = input.length;
  let i = 0;
  const hex = (text) => (/^[0-9a-fA-F]+$/.test(text) ? Number.parseInt(text, 16) : null);
  const string = (quote) => {
    let value = '', j = i + 1; const inner = [], quasis = [];
    for (; j < n && input[j] !== quote; j++) {
      const c = input[j];
      if (c === '\n' && quote !== '`') return false;
      if (c === '\\') {
        const e = input[j + 1];
        if (e === undefined) return false;
        if (e === 'x') { const code = hex(input.slice(j + 2, j + 4)); if (code === null || j + 4 > n) return false; value += String.fromCharCode(code); j += 3; continue; }
        if (e === 'u' && input[j + 2] === '{') { const end = input.indexOf('}', j + 3), code = end === -1 ? null : hex(input.slice(j + 3, end)); if (code === null || code > 0x10ffff) return false; value += String.fromCodePoint(code); j = end; continue; }
        if (e === 'u') { const code = hex(input.slice(j + 2, j + 6)); if (code === null || j + 6 > n) return false; value += String.fromCharCode(code); j += 5; continue; }
        if (/[1-9]/.test(e) || (e === '0' && /\d/.test(input[j + 2] ?? ''))) return false; // an octal escape: not read
        if (e === '\r' && input[j + 2] === '\n') { j += 2; continue; }
        value += e === '\n' || e === '\r' ? '' : ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' })[e] ?? e;
        j += 1; continue;
      }
      if (quote === '`' && c === '$' && input[j + 1] === '{') {
        const end = input.indexOf('}', j + 2), code = end === -1 ? null : input.slice(j + 2, end);
        if (code === null || /[`'"{\\/\n\r\u2028\u2029]/.test(code)) return false; // a `//` in it would swallow the `}`
        inner.push(code); quasis.push(value); value = ''; j = end; continue;
      }
      value += c;
    }
    if (j >= n) return false;
    const raw = input.slice(i, j + 1);
    i = j + 1;
    if (inner.length === 0) { out.push({ k: 'str', v: value, raw }); return true; }
    // `quasis`: the texts between the interpolations (one more than there are interpolations); `parts`: how many of
    // the tokens that follow belong to each interpolation
    const template = { k: 'tpl', quasis: [...quasis, value], parts: [], raw };
    out.push(template);
    for (const code of inner) { const tokens = jsTokens(code); if (tokens === null) return false; template.parts.push(tokens.length); out.push(...tokens); }
    return true;
  };
  while (i < n) {
    const c = input[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i += 1; continue; }
    if (c === '/' && input[i + 1] === '/') { const end = input.slice(i).search(/[\n\r\u2028\u2029]/); i = end === -1 ? n : i + end; continue; }
    if (c === '/' && input[i + 1] === '*') { const end = input.indexOf('*/', i + 2); if (end === -1) return null; i = end + 2; continue; }
    if (c === '"' || c === "'" || c === '`') { if (!string(c)) return null; continue; }
    if (c === '/' || c === '\\' || c === '#' || c === '@' || c.charCodeAt(0) > 126 || c.charCodeAt(0) < 32) return null;
    const rest = input.slice(i, i + 80);
    const number = /^(?:0[xX][0-9a-fA-F]+|0[oO][0-7]+|0[bB][01]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(rest), name = /^[A-Za-z_$][\w$]*/.exec(rest);
    if (/^\d/.test(c)) {
      // a spelling that is not one of these (a separator, a BigInt suffix, a name glued to the digits) is not read
      if (!number || number[0].length >= rest.length && i + rest.length < n || /[\w$]/.test(input[i + number[0].length] ?? '')) return null;
      out.push({ k: 'num' }); i += number[0].length; continue;
    }
    if (name) { const full = /^[A-Za-z_$][\w$]*/.exec(input.slice(i))[0]; out.push({ k: 'id', v: full }); i += full.length; continue; }
    if (c === '=' && input[i + 1] === '>') { out.push({ k: 'p', v: '=>' }); i += 2; continue; }
    if (c === '?' && input[i + 1] === '.' && !/\d/.test(input[i + 2] ?? '')) { out.push({ k: 'p', v: '?.' }); i += 2; continue; }
    out.push({ k: 'p', v: c }); i += 1;
  }
  return out;
}

const isP = (token, value) => token !== undefined && token.k === 'p' && token.v === value;
/**
 * A literal that starts at token `at`: { value, end } or null. A value is a string, an array of values, { pairs:
 * [[key, value]] } for an object, or null for a number, true, false and null. Nothing computed is a literal: no
 * name, no template with an interpolation, no spread, no computed key. A key that reaches a prototype is refused.
 */
function jsLiteral(tokens, at) {
  const token = tokens[at];
  if (!token) return null;
  if (token.k === 'str') return { value: token.v, end: at + 1 };
  if (token.k === 'num') return { value: null, end: at + 1 };
  if (isP(token, '-') && tokens[at + 1]?.k === 'num') return { value: null, end: at + 2 };
  if (token.k === 'id' && ['true', 'false', 'null'].includes(token.v)) return { value: null, end: at + 1 };
  const list = isP(token, '['), object = isP(token, '{');
  if (!list && !object) return null;
  const close = list ? ']' : '}', items = [];
  let i = at + 1;
  while (!isP(tokens[i], close)) {
    if (object) {
      const key = tokens[i];
      if (!key || (key.k !== 'id' && key.k !== 'str') || JS_FORBIDDEN.has(key.v) || !isP(tokens[i + 1], ':')) return null;
      const value = jsLiteral(tokens, i + 2);
      if (!value) return null;
      items.push([key.v, value.value]); i = value.end;
    } else { const value = jsLiteral(tokens, i); if (!value) return null; items.push(value.value); i = value.end; }
    if (isP(tokens[i], ',')) i += 1; else if (!isP(tokens[i], close)) return null;
  }
  return { value: list ? items : { pairs: items }, end: i + 1 };
}
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
// What a `[` may follow when it opens a list that `.map(` is then called on: nothing that could end a value (after a
// name, a string, `)`, `]` or `}` the bracket would read a member), no `.` (a spread).
const BEFORE_TEXT_LIST = new Set(['(', '[', ',', ';', '=', ':', '?', '=>', '{']);
/** What stands for the text of the list in the fields of a textMap. */
const ELEMENT = Symbol('element');
/**
 * `["a", "b"].map((P) => <body>)` that starts at token `at` (its `[`), where the body holds exactly one
 * `tools.exec_command({ cmd: <P or a template of P>, key: <literal>, ... })`:
 * { tools, param, texts, pairs, from, to } or null. `tools` is the index of the `tools` token, `texts` the strings of
 * the list, `pairs` the fields of the object - ELEMENT where the text of the list goes as it is, a function of that
 * text where a template builds the command from it -, `from`..`to` the tokens of the whole shape. One command per
 * text. It is this shape token by token and nothing else:
 *   - the list is written where a list can start (BEFORE_TEXT_LIST, or after `await`, `return`, `of`) and holds
 *     nothing but strings (a template literal without `${` is one), at least one;
 *   - `.map(` follows the list directly, with one argument: an arrow function (`async` or not) of one plain parameter;
 *   - the body is the call, or the call wrapped in what only hands its result on: `await`, parentheses, `.output`
 *     read off the call or off a parenthesis, `text(...)` with one argument, and a list written in place whose items
 *     are such a value, a string or the bare parameter (`text([f, (await tools.exec_command({...})).output])`: the
 *     shape of the third sandboxed stage 0). Exactly one call; no second statement, no other name, no other member;
 *   - the parameter stands in the object exactly once, as the value of `cmd` or `command`: bare (`{ cmd }` when it
 *     has that name, or `cmd: P`), or in a template literal that holds literal text and `${P}` and nothing else
 *     (`cmd: \`cat ${P}\``: at least one character of text, any number of `${P}`, no other expression, no tag, no
 *     template inside). The command is then the template with the text of the list put in, once per text - and each
 *     such command is read by the shell scan like any other, so what a text of the list adds to the command (a
 *     second command after `;`, a substitution, a path that climbs) is read as part of it;
 *   - every other field is a key (bare or quoted) with a literal.
 * A parameter used anywhere else in the object, a second statement, a body in braces, a spread, a computed key, an
 * element that is not a string, a function given by name, a second parameter, a second argument of `map` or of the
 * call, a second call: null (the caller then reads the call as computed).
 */
function textMap(tokens, at) {
  const isId = (i, value) => tokens[i]?.k === 'id' && (value === undefined || tokens[i].v === value);
  if (!isP(tokens[at], '[')) return null;
  const before = tokens[at - 1];
  if (before !== undefined && !(before.k === 'p' && BEFORE_TEXT_LIST.has(before.v)) && !(before.k === 'id' && ['await', 'return', 'of'].includes(before.v))) return null;
  const list = jsLiteral(tokens, at);
  if (!list || !Array.isArray(list.value) || list.value.length === 0 || !list.value.every((value) => typeof value === 'string')) return null;
  let i = list.end;
  if (!(isP(tokens[i], '.') && isId(i + 1, 'map') && isP(tokens[i + 2], '('))) return null;
  i += 3;
  if (isId(i, 'async') && !isP(tokens[i + 1], '=>')) i += 1;
  let param;
  if (isId(i)) { param = tokens[i].v; i += 1; } else if (isP(tokens[i], '(') && isId(i + 1) && isP(tokens[i + 2], ')')) { param = tokens[i + 1].v; i += 3; } else return null;
  if (JS_WORDS.has(param) || JS_FORBIDDEN.has(param) || JS_GLOBALS.has(param) || !isP(tokens[i], '=>')) return null;
  let tools = -1; const pairs = [];
  // the call that starts at `j` (its `tools` token): the index after its `)`, or -1
  const call = (j) => {
    if (tools !== -1 || !(isP(tokens[j + 1], '.') && isId(j + 2, 'exec_command') && isP(tokens[j + 3], '(') && isP(tokens[j + 4], '{'))) return -1;
    tools = j;
    const ends = (k) => isP(tokens[k], ',') || isP(tokens[k], '}');
    let k = j + 5;
    while (!isP(tokens[k], '}')) {
      const key = tokens[k], value = tokens[k + 2];
      if (!key || (key.k !== 'id' && key.k !== 'str') || JS_FORBIDDEN.has(key.v)) return -1;
      if (key.k === 'id' && key.v === param && ends(k + 1)) { pairs.push([param, ELEMENT]); k += 1; }
      else if (!isP(tokens[k + 1], ':')) return -1;
      else if (isId(k + 2, param) && ends(k + 3)) { pairs.push([key.v, ELEMENT]); k += 3; }
      else if (value?.k === 'tpl') {
        // literal text and `${P}`, nothing else: each interpolation is the one token of the parameter
        const n = value.parts.length;
        if (!value.parts.every((count, p) => count === 1 && isId(k + 3 + p, param)) || !value.quasis.some((quasi) => quasi !== '') || !ends(k + 3 + n)) return -1;
        const quasis = value.quasis;
        pairs.push([key.v, (text) => quasis.map((quasi, p) => (p === 0 ? quasi : text + quasi)).join('')]); k += 3 + n;
      } else { const literal = jsLiteral(tokens, k + 2); if (!literal) return -1; pairs.push([key.v, literal.value]); k = literal.end; }
      if (isP(tokens[k], ',')) k += 1; else if (!isP(tokens[k], '}')) return -1;
    }
    return isP(tokens[k + 1], ')') ? k + 2 : -1;
  };
  // a value of the body that starts at `j`: the index after it, or -1
  const value = (j, depth = 0) => {
    if (depth > 8) return -1;
    if (isId(j, 'await')) return value(j + 1, depth + 1);
    let end;
    if (isId(j, 'text') && isP(tokens[j + 1], '(')) { const inner = value(j + 2, depth + 1); return inner !== -1 && isP(tokens[inner], ')') ? inner + 1 : -1; }
    if (isP(tokens[j], '[')) {
      for (let k = j + 1; ;) {
        const item = (isId(k, param) || tokens[k]?.k === 'str') && (isP(tokens[k + 1], ',') || isP(tokens[k + 1], ']')) ? k + 1 : value(k, depth + 1);
        if (item === -1) return -1;
        if (isP(tokens[item], ']')) return item + 1;
        if (!isP(tokens[item], ',')) return -1;
        k = item + 1;
      }
    }
    if (isP(tokens[j], '(')) { const inner = value(j + 1, depth + 1); if (inner === -1 || !isP(tokens[inner], ')')) return -1; end = inner + 1; }
    else if (isId(j, 'tools')) { end = call(j); if (end === -1) return -1; }
    else return -1;
    while (isP(tokens[end], '.') && isId(end + 1, 'output')) end += 2;
    return end;
  };
  const end = value(i + 1);
  if (end === -1 || tools === -1 || !isP(tokens[end], ')')) return null;
  // the text of the list is the command, once, and is nothing else
  const places = pairs.filter(([, field]) => field === ELEMENT || typeof field === 'function');
  if (places.length !== 1 || !COMMAND_KEYS.includes(places[0][0])) return null;
  return { tools, param, texts: list.value, pairs, from: at, to: end + 1 };
}
/**
 * The names that are, everywhere in the text, the counter of a plain loop and so always a number:
 *   `for (let I = <number>; I < <NAME.length | number>; I++)`
 * A name is in the set only when every place it stands in is one of these headers or a plain read:
 *   - it is declared by these headers and by nothing else (no other `let` / `const` / `var`, alone or in a pattern,
 *     no parameter of an arrow function, no `catch (I)`);
 *   - outside the headers it is the whole index of a member (`NAME[I]`) or a whole item of an object or of the
 *     arguments of a call (`{ I, ...x }`, `f(I)`);
 *   - no bracket around it, at any depth, is a target or a parameter list (followed by `=`, `of`, `in` or `=>`).
 * Anything else - an assignment, `I++` in the body, arithmetic, a label - and an index by that name stays 'a member
 * reached by a computed key'. An index that is a number reads an element; it cannot reach a constructor, a prototype
 * or a tool by its name.
 */
function loopCounters(tokens) {
  const isId = (i, value) => tokens[i]?.k === 'id' && (value === undefined || tokens[i].v === value);
  const headers = new Map(), refused = new Set();
  for (let i = 0; i < tokens.length; i++) {
    if (!(isId(i, 'for') && isP(tokens[i + 1], '(') && isId(i + 2, 'let') && isId(i + 3) && isP(tokens[i + 4], '=') && tokens[i + 5]?.k === 'num' && isP(tokens[i + 6], ';'))) continue;
    const name = tokens[i + 3].v;
    if (JS_WORDS.has(name) || JS_FORBIDDEN.has(name) || JS_GLOBALS.has(name) || !(isId(i + 7, name) && isP(tokens[i + 8], '<'))) continue;
    let j = i + 9;
    if (tokens[j]?.k === 'num') j += 1; else if (isId(j) && !JS_WORDS.has(tokens[j].v) && !JS_FORBIDDEN.has(tokens[j].v) && !JS_GLOBALS.has(tokens[j].v) && tokens[j].v !== name && isP(tokens[j + 1], '.') && isId(j + 2, 'length')) j += 3; else continue;
    if (!(isP(tokens[j], ';') && isId(j + 1, name) && isP(tokens[j + 2], '+') && isP(tokens[j + 3], '+') && isP(tokens[j + 4], ')'))) continue;
    if (!headers.has(name)) headers.set(name, []);
    headers.get(name).push([i, j + 5]);
  }
  if (headers.size === 0) return new Set();
  // the bracket that closes the group token `at` stands in (-1: none), and the one that opens it
  const closeOf = (at) => { let depth = 0; for (let i = at + 1; i < tokens.length; i++) { const t = tokens[i]; if (t.k !== 'p') continue; if ('([{'.includes(t.v)) depth += 1; else if (')]}'.includes(t.v) && (depth -= 1) < 0) return i; } return -1; };
  const matching = (open) => { let depth = 0; for (let i = open; i < tokens.length; i++) { const t = tokens[i]; if (t.k !== 'p') continue; if ('([{'.includes(t.v)) depth += 1; else if (')]}'.includes(t.v) && (depth -= 1) === 0) return i; } return tokens.length; };
  // every other declaration of the name: `let I`, a pattern that holds it, a parameter, `catch (I)`
  for (let i = 0; i < tokens.length; i++) {
    if (isId(i) && ['const', 'let', 'var'].includes(tokens[i].v)) {
      if (isId(i + 1) && headers.has(tokens[i + 1].v) && !headers.get(tokens[i + 1].v).some(([from]) => from === i - 2)) refused.add(tokens[i + 1].v);
      else if (isP(tokens[i + 1], '[') || isP(tokens[i + 1], '{')) { const end = matching(i + 1); for (let j = i + 2; j < end; j++) if (isId(j) && headers.has(tokens[j].v)) refused.add(tokens[j].v); }
    }
    if (isP(tokens[i], '=>')) {
      if (isId(i - 1) && headers.has(tokens[i - 1].v)) refused.add(tokens[i - 1].v);
      else if (isP(tokens[i - 1], ')')) { let depth = 0; for (let j = i - 1; j >= 0; j--) { if (isP(tokens[j], ')')) depth += 1; else if (isP(tokens[j], '(') && (depth -= 1) === 0) break; else if (isId(j) && headers.has(tokens[j].v)) refused.add(tokens[j].v); } }
    }
    if (isId(i, 'catch') && isP(tokens[i + 1], '(')) { const end = matching(i + 1); for (let j = i + 2; j < end; j++) if (isId(j) && headers.has(tokens[j].v)) refused.add(tokens[j].v); }
  }
  for (const [name, ranges] of headers) for (let i = 0; i < tokens.length && !refused.has(name); i++) {
    if (!isId(i, name) || ranges.some(([from, to]) => i >= from && i < to)) continue;
    if (isP(tokens[i - 1], '.') || isP(tokens[i - 1], '?.')) continue; // a member of that name of something else
    const index = isP(tokens[i - 1], '[') && isP(tokens[i + 1], ']') && (tokens[i - 2]?.k === 'id' && !JS_WORDS.has(tokens[i - 2].v) || isP(tokens[i - 2], ')') || isP(tokens[i - 2], ']'));
    const group = closeOf(i);
    const item = (isP(tokens[i - 1], '{') || isP(tokens[i - 1], '(') || isP(tokens[i - 1], ',')) && (isP(tokens[i + 1], ',') || isP(tokens[i + 1], '}') || isP(tokens[i + 1], ')')) && group !== -1 && !isP(tokens[group], ']');
    if (!index && !item) { refused.add(name); break; }
    // no bracket around it is a target (`[I] = ...`, `({ I } = ...)`, `for ({ I } of ...)`) or a parameter list
    for (let close = group; close !== -1; close = closeOf(close)) {
      const next = tokens[close + 1];
      if (isP(next, '=>') || (isP(next, '=') && !isP(tokens[close + 2], '=')) || (next?.k === 'id' && (next.v === 'of' || next.v === 'in'))) { refused.add(name); break; }
    }
  }
  return new Set([...headers.keys()].filter((name) => !refused.has(name)));
}
const literalStrings = (value, out = []) => { if (typeof value === 'string') out.push(value); else if (Array.isArray(value)) for (const item of value) literalStrings(item, out); else if (isObject(value)) for (const [, item] of value.pairs) literalStrings(item, out); return out; };

/**
 * What the JavaScript of a Codex code-mode call (`exec`) asks for, read off its text:
 *   commands    [{ cmd, workdir, rest }]  every `tools.exec_command(<object literal>)`: the text of `cmd` (a quoted
 *               string or a template literal without `${`), its `workdir` when given, and every other text of the
 *               object (`rest`). Also read: an object bound once to a name (`const job = {...}; tools.exec_command(job)`)
 *               and a list of objects bound once and run one by one (`const jobs = [{...}, {...}];
 *               jobs.map((job) => tools.exec_command(job))`), and a list of texts written in place and run one by
 *               one (`["a", "b"].map((cmd) => tools.exec_command({ cmd, max_output_tokens: 4000 }))`: textMap) - one
 *               command per text, with the literal fields of the object.
 *   patches     [text]  every `tools.apply_patch(<string literal>)`, also through a name bound once to the string.
 *   otherTools  [name]  every other tool of the session the text calls.
 *   dynamic     [why]   what is not one of the shapes above and so is not known from the text: a command or a patch
 *               that is computed (a name, a concatenation, a template with `${...}`, the output of another call), the
 *               `tools` object used other than by calling a tool by its name, a name bound to a literal and then used
 *               some other way, a name the audit does not know (`fetch`, `require`, any global that is not listed),
 *               a name that reaches a constructor or a prototype, a member reached by a computed key, a text that
 *               cannot be tokenized, a patch in which no file header is found or a `***` line is not a header the
 *               reading knows, the word `tools` in a comment or in a string that is not the literal of a tool call,
 *               and a call that names no tool at all.
 * The code around the calls may hold strings, numbers, the listed words and globals (JS_WORDS, JS_GLOBALS), names it
 * declares itself and members by a plain name: none of that reaches a tool, because every argument of a tool is a
 * literal. A reading of the text, not a proof: what ran is also taken from the CLI's own records (codexToolUses).
 */
export function readCodeMode(input) {
  const out = { commands: [], patches: [], otherTools: [], dynamic: [] };
  const why = (text) => { if (!out.dynamic.includes(text)) out.dynamic.push(text); };
  const tokens = jsTokens(String(input));
  if (tokens === null) { why('the text cannot be split into strings and code with confidence'); return out; }
  const consumed = new Array(tokens.length).fill(false);
  const take = (from, to) => { for (let i = from; i < to; i++) consumed[i] = true; };
  // the tokens of a literal that went to a tool as its argument (directly, or through the name it is bound to)
  const given = new Array(tokens.length).fill(false);
  const give = (from, to) => { take(from, to); for (let i = from; i < to; i++) given[i] = true; };
  const isId = (i, value) => tokens[i]?.k === 'id' && (value === undefined || tokens[i].v === value);
  const member = (i) => isP(tokens[i - 1], '.') || isP(tokens[i - 1], '?.');
  // names bound once to a literal: `const NAME = <literal>;`
  const bound = new Map(), twice = new Set();
  for (let i = 0; i < tokens.length; i++) {
    if (!(isId(i) && ['const', 'let', 'var'].includes(tokens[i].v) && isId(i + 1) && isP(tokens[i + 2], '='))) continue;
    const literal = jsLiteral(tokens, i + 3);
    if (!literal || !(isP(tokens[literal.end], ';') || literal.end === tokens.length)) continue;
    const name = tokens[i + 1].v;
    if (bound.has(name)) twice.add(name);
    bound.set(name, { value: literal.value, at: i + 1, uses: new Set(), from: i + 3, to: literal.end }); take(i + 3, literal.end);
  }
  for (const name of twice) bound.delete(name);
  // `["a", "b"].map((P) => tools.exec_command({ cmd: P, ... }))`, by the index of its `tools` token (textMap)
  const textMaps = new Map();
  for (let i = 0; i < tokens.length; i++) { const shape = textMap(tokens, i); if (shape && !bound.has(shape.param)) textMaps.set(shape.tools, shape); }
  const command = (value) => {
    const texts = value.pairs.filter(([key]) => COMMAND_KEYS.includes(key)).map(([, v]) => v);
    if (texts.length === 0 || texts.some((text) => typeof text !== 'string')) { why('a command that is not given as one text'); return; }
    const dirs = value.pairs.filter(([key]) => WORKDIR_KEYS.includes(key)).map(([, v]) => v);
    const rest = [...dirs.slice(0, -1), ...value.pairs.filter(([key]) => !COMMAND_KEYS.includes(key) && !WORKDIR_KEYS.includes(key)).map(([, v]) => v)].flatMap((v) => literalStrings(v));
    if (dirs.some((dir) => typeof dir !== 'string')) { why('a working directory that is not given as one text'); return; }
    texts.forEach((cmd, k) => out.commands.push({ cmd, workdir: dirs.at(-1) ?? null, rest: k === 0 ? rest : [] }));
  };
  // `NAME.map(P => tools.exec_command(P))`, with `tools` at token i: the index of NAME, or -1
  const mapped = (i, param) => {
    if (!isP(tokens[i - 1], '=>')) return -1;
    let start = isId(i - 2, param) ? i - 2 : isP(tokens[i - 2], ')') && isId(i - 3, param) && isP(tokens[i - 4], '(') ? i - 4 : -1;
    if (start === -1) return -1;
    if (isId(start - 1, 'async')) start -= 1;
    if (!(isP(tokens[start - 1], '(') && isId(start - 2, 'map') && isP(tokens[start - 3], '.') && isId(start - 4) && !member(start - 4))) return -1;
    const list = bound.get(tokens[start - 4].v);
    if (!list || !Array.isArray(list.value) || list.value.length === 0 || !list.value.every(isObject) || bound.has(param) || !isP(tokens[i + 6], ')')) return -1;
    return start - 4;
  };
  for (let i = 0; i < tokens.length; i++) {
    if (!isId(i, 'tools') || member(i) || consumed[i]) continue;
    if (!(isP(tokens[i + 1], '.') && isId(i + 2) && isP(tokens[i + 3], '('))) { why('the tools object is used other than by calling a tool by its name'); continue; }
    const name = tokens[i + 2].v, at = i + 4, literal = jsLiteral(tokens, at), viaName = isId(at) && isP(tokens[at + 1], ')') ? bound.get(tokens[at].v) : null;
    const texts = textMaps.get(i);
    if (texts) {
      // one command per text of the list, each with the literal fields of the object: every token of the shape was read
      for (const text of texts.texts) command({ pairs: texts.pairs.map(([key, value]) => [key, value === ELEMENT ? text : typeof value === 'function' ? value(text) : value]) });
      give(texts.from, texts.to);
    } else if (name === 'exec_command') {
      if (literal && isObject(literal.value) && isP(tokens[literal.end], ')')) { command(literal.value); give(at, literal.end); }
      else if (viaName && isObject(viaName.value)) { command(viaName.value); viaName.uses.add(at); }
      else {
        const list = isId(at) && isP(tokens[at + 1], ')') ? mapped(i, tokens[at].v) : -1;
        if (list === -1) why('a command that is computed: its text is not in the call');
        else { const entry = bound.get(tokens[list].v); for (const value of entry.value) command(value); entry.uses.add(list); }
      }
    } else if (name === 'apply_patch') {
      if (literal && typeof literal.value === 'string' && isP(tokens[literal.end], ')')) { out.patches.push(literal.value); give(at, literal.end); }
      else if (viaName && typeof viaName.value === 'string') { out.patches.push(viaName.value); viaName.uses.add(at); }
      else why('a patch that is computed: its text is not in the call');
    } else {
      // another tool of the session: named, never followed. A literal argument is data of that call.
      if (!out.otherTools.includes(name)) out.otherTools.push(name);
      if (literal && isP(tokens[literal.end], ')')) give(at, literal.end);
    }
  }
  // a name whose literal went to a tool is that literal only when nothing else touches the name
  for (const [name, entry] of bound) {
    if (entry.uses.size === 0) continue;
    give(entry.from, entry.to);
    for (let i = 0; i < tokens.length; i++) if (isId(i, name) && !member(i) && !consumed[i] && i !== entry.at && !entry.uses.has(i)) why('a name bound to a literal is used in another way than as the argument of a tool');
  }
  // the code around the calls: only names that do nothing by themselves, and no member reached by a computed key
  const locals = new Set();
  const inside = (open, from) => { const close = { '[': ']', '{': '}', '(': ')' }[open]; let depth = 0; for (let i = from; i < tokens.length; i++) { if (isP(tokens[i], open)) depth += 1; else if (isP(tokens[i], close) && (depth -= 1) === 0) return i; } return -1; };
  for (let i = 0; i < tokens.length; i++) {
    if (isId(i) && ['const', 'let', 'var'].includes(tokens[i].v)) {
      if (isId(i + 1)) locals.add(tokens[i + 1].v);
      else if (isP(tokens[i + 1], '[') || isP(tokens[i + 1], '{')) { const end = inside(tokens[i + 1].v, i + 1); for (let j = i + 2; j < end; j++) if (isId(j)) locals.add(tokens[j].v); }
    }
    if (isP(tokens[i], '=>')) {
      if (isId(i - 1)) locals.add(tokens[i - 1].v);
      else if (isP(tokens[i - 1], ')')) { let depth = 0; for (let j = i - 1; j >= 0; j--) { if (isP(tokens[j], ')')) depth += 1; else if (isP(tokens[j], '(') && (depth -= 1) === 0) break; else if (isId(j)) locals.add(tokens[j].v); } }
    }
    if (isId(i, 'catch') && isP(tokens[i + 1], '(') && isId(i + 2)) locals.add(tokens[i + 2].v);
  }
  const counters = loopCounters(tokens);
  const open = []; // the brackets a token is inside of, innermost last
  for (let i = 0; i < tokens.length; i++) {
    if (consumed[i]) continue;
    const token = tokens[i];
    // a key that is computed (`{ [k]: v }`) or quoted (`{ "k": v }`), in an object or in a pattern that takes one apart
    const keyPlace = isP(tokens[i - 1], '{') || (isP(tokens[i - 1], ',') && open.at(-1) === '{');
    if (keyPlace && (isP(token, '[') || ((token.k === 'str' || token.k === 'tpl') && isP(tokens[i + 1], ':')))) why('a member reached by a computed key');
    if (token.k === 'p' && '([{'.includes(token.v)) open.push(token.v); else if (token.k === 'p' && ')]}'.includes(token.v)) open.pop();
    if (token.k === 'id') {
      // the tools reached as a member of something else (an object that is not `tools`, or `tools` found through another object)
      if ((token.v === 'tools' && member(i)) || (['exec_command', 'apply_patch'].includes(token.v) && !(member(i) && isId(i - 2, 'tools') && !member(i - 2)))) why('the tools object is used other than by calling a tool by its name');
      if (JS_FORBIDDEN.has(token.v)) why('a name that reaches code or an object the text does not spell out');
      else if (!member(i) && !JS_WORDS.has(token.v) && !JS_GLOBALS.has(token.v) && !locals.has(token.v)) why('a name the audit does not know');
    }
    if (isP(token, '[')) {
      // a `[` opens a list only after a token that cannot end a value; after anything else (a name, a string, a number,
      // `)`, `]`, `}`, `?.`, `true`) it reads a member by a computed key
      const before = tokens[i - 1];
      const reaches = before !== undefined && !(before.k === 'p' && BEFORE_LIST.has(before.v)) && !(before.k === 'id' && JS_WORDS.has(before.v) && !JS_VALUE_WORDS.has(before.v));
      // by a number, or by the counter of a plain loop (always a number: loopCounters), an element is read and nothing else
      const byNumber = (tokens[i + 1]?.k === 'num' || (isId(i + 1) && counters.has(tokens[i + 1].v))) && isP(tokens[i + 2], ']');
      if (reaches && !byNumber) why('a member reached by a computed key');
    }
  }
  // A second, independent count: the word `tools` stands in the text as often as the reading met it as a name or
  // inside a literal it handed to a tool. One more (in a comment, in a string of the code around the calls, in a
  // template with an interpolation) is a place where a call could be spelled without the reading following it.
  const word = /(?<![\w$])tools(?![\w$])/g, times = (text) => (text.match(word) ?? []).length;
  const met = tokens.reduce((sum, token, i) => sum + (token.k === 'id' && token.v === 'tools' ? 1 : (token.k === 'str' || token.k === 'tpl') && given[i] ? times(token.raw) : 0), 0);
  if (times(String(input)) > met) why('the text names the tools object in a place the reading does not follow');
  if (out.patches.some((patch) => patchFiles(patch).unread)) why('a patch whose file headers cannot all be read');
  if (out.commands.length === 0 && out.patches.length === 0 && out.otherTools.length === 0) why('the call names no tool the audit knows');
  return out;
}
/**
 * The result of a code-mode call (`custom_tool_call_output`) as { isError, text }, like the result of a Claude tool
 * use: the texts the script handed back, with the texts inside a JSON value taken out of it (the output of a command
 * is a field of such a value, its line ends escaped). An error unless the CLI says the script completed.
 */
function codeModeResult(output) {
  const parts = Array.isArray(output) ? output.map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : '')) : [typeof output === 'string' ? output : ''];
  const text = parts.flatMap((part) => { try { const value = JSON.parse(part); return value !== null && typeof value === 'object' ? stringLeaves(value, new Set()) : [part]; } catch { return [part]; } }).join('\n');
  return { isError: !/^Script completed\b/.test(parts[0] ?? ''), text };
}
/** Every string below `value`, except the ones in `skip`. */
function stringLeaves(value, skip, out = [], depth = 0) {
  if (typeof value === 'string') { if (!skip.has(value)) out.push(value); }
  else if (value !== null && typeof value === 'object' && depth < 6) for (const inner of Object.values(value)) stringLeaves(inner, skip, out, depth + 1);
  return out;
}
/** An argv as one command line a shell would split back into the same words. */
const joinWords = (argv) => argv.map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${String(word).replace(/'/g, `'\\''`)}'`)).join(' ');
const fromFileUrl = (value) => { const text = String(value); if (!text.startsWith('file://')) return text; try { return fileURLToPath(text); } catch { return text.replace(/^file:\/\/(?:localhost)?/, ''); } };
const sameWords = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((word, i) => word === b[i]);
/**
 * Commands and paths of a Codex event stream and, when there is one, of its rollout:
 * { uses: [{ row, tool, command?, cwd?, paths?, texts?, unaudited? }], commandsWithoutCwd }. A stream item is taken
 * once per distinct content: an `item.started` and an `item.completed` that say the same are one use, two that
 * differ are two.
 * The directory a command ran in is in the rollout only (`event_msg/item_completed` with a `CommandExecution` item:
 * the argv and a `file://` cwd). Each command of the stream is paired with a rollout execution of the same argv;
 * `commandsWithoutCwd` counts the commands that found none. Every directory the rollout records is checked as a path.
 */
function codexToolUses(rows, rolloutRows = []) {
  const seen = new Set(), out = [];
  const executions = [], changed = [];
  for (const [index, row] of rolloutRows.entries()) {
    const item = row.payload?.item;
    if (row.type !== 'event_msg' || row.payload?.type !== 'item_completed' || !item || typeof item !== 'object') continue;
    if (item.type === 'CommandExecution') executions.push({ at: -(index + 1), argv: Array.isArray(item.command) ? item.command.map(String) : shellWords(String(item.command ?? '')), cwd: typeof item.cwd === 'string' && item.cwd ? fromFileUrl(item.cwd) : null, used: false });
    if (item.type === 'FileChange' && item.changes && typeof item.changes === 'object') changed.push({ at: -(index + 1), paths: Array.isArray(item.changes) ? item.changes.map((c) => c?.path).filter((v) => typeof v === 'string') : Object.keys(item.changes) });
  }
  // the result rows of the rollout's own tool calls, by the id of the call
  const outputs = new Map();
  for (const row of rolloutRows) { const p = row.payload; if (row.type === 'response_item' && p?.type === 'custom_tool_call_output' && typeof p.call_id === 'string') outputs.set(p.call_id, codeModeResult(p.output)); }
  let commandsWithoutCwd = 0;
  const shape = (row, index) => {
    const item = row.item;
    if (!String(row.type).startsWith('item.') || !item || typeof item !== 'object') return null;
    const type = String(item.type ?? item.item_type ?? '?');
    if (['agent_message', 'reasoning', 'todo_list', 'error'].includes(type)) return null;
    const command = Array.isArray(item.command) ? joinWords(item.command.map(String)) : String(item.command ?? '');
    const paths = (Array.isArray(item.changes) ? item.changes : []).map((c) => c?.path).filter((p) => typeof p === 'string');
    const added = (Array.isArray(item.changes) ? item.changes : []).filter((c) => c?.kind === 'add' && typeof c.path === 'string').map((c) => c.path);
    return { item, type, command, paths, added, key: `${item.id ?? index}|${type}|${type === 'command_execution' ? command : type === 'file_change' ? paths.join('\0') : ''}` };
  };
  // How a use ended, from its `item.completed` row only: a command with its exit code, a patch with its status.
  // `done` is { isError, text } like the result of a Claude tool use, or absent when the stream does not say.
  const ended = new Map();
  rows.forEach((row, index) => {
    const s = row.type === 'item.completed' ? shape(row, index) : null;
    if (!s) return;
    if (s.type === 'command_execution' && Number.isInteger(s.item.exit_code)) ended.set(s.key, { isError: s.item.exit_code !== 0, text: String(s.item.aggregated_output ?? '') });
    if (s.type === 'file_change' && typeof s.item.status === 'string') ended.set(s.key, { isError: s.item.status !== 'completed', text: '' });
  });
  rows.forEach((row, index) => {
    const s = shape(row, index);
    if (!s) return;
    const { type, command, paths, added, key } = s;
    if (seen.has(key)) return;
    seen.add(key);
    if (type === 'command_execution') {
      const words = shellWords(command);
      const match = executions.find((e) => !e.used && sameWords(e.argv, words));
      // no execution in the rollout, or one that does not say where it ran: the directory is a guess
      if (match) match.used = true;
      if (!match || match.cwd === null) commandsWithoutCwd += 1;
      const use = { row: index + 1, tool: 'command_execution', command, cwd: match?.cwd ?? null, done: ended.get(key) };
      if (match) match.use = use;
      out.push(use);
    }
    else if (type === 'file_change') out.push({ row: index + 1, tool: 'file_change', paths, added, done: ended.get(key) });
    else out.push({ row: index + 1, tool: type, unaudited: true });
  });
  // what the rollout recorded and the stream did not show: a command, a directory, a changed file
  const streamPaths = new Set(out.flatMap((use) => use.paths ?? []));
  for (const e of executions) {
    if (!e.used) { e.use = { row: e.at, tool: 'rollout:CommandExecution', command: joinWords(e.argv ?? []), cwd: e.cwd }; out.push(e.use); if (e.cwd === null) commandsWithoutCwd += 1; }
  }
  for (const c of changed) { const extra = c.paths.filter((path) => !streamPaths.has(path)); if (extra.length) out.push({ row: c.at, tool: 'rollout:FileChange', paths: extra }); }
  rolloutRows.forEach((row, index) => {
    const p = row.payload;
    if (row.type !== 'response_item' || !p || typeof p !== 'object' || !/call$/.test(String(p.type))) return;
    const tool = `rollout:${p.name ?? p.type}`, at = -(index + 1);
    // Code mode: the call is JavaScript that drives `tools.<name>(...)` (readCodeMode). The text as a whole is never
    // read as a patch. Every command and every patch it gives as a literal is checked like a shell command and a
    // file change:
    //   - a command the CLI itself recorded as an execution with the same script (`item_completed` above, with the
    //     directory it ran in and how it ended) is that execution, not a second one;
    //   - a command with no such record, and every patch, is checked from the text of the call. The result row of
    //     the call (`custom_tool_call_output`) is what shows a refusal for it; it never makes a scratch path the
    //     run's own (the result of a call with several commands does not say which of them succeeded);
    //   - another tool is an 'unaudited tool'; anything the text does not give as a literal is a 'dynamic tool call'.
    if (p.type === 'custom_tool_call' && typeof p.input === 'string' && (p.name === 'exec' || /\btools\b/.test(p.input))) {
      const read = readCodeMode(p.input), done = outputs.get(p.call_id);
      for (const c of read.commands) {
        const match = executions.find((e) => !e.claimed && Array.isArray(e.argv) && e.argv.length >= 2 && e.argv.at(-1) === c.cmd && /^(?:\S*\/)?(?:bash|zsh|sh|dash)$/.test(e.argv[0]));
        // the execution says where the command ran; how it ended is in the stream, or else in the result row of this call
        // (which never makes a scratch path the run's own)
        if (match) { if (match.use && match.use.done === undefined && done) { match.use.done = done; match.use.noGrant = true; } match.claimed = true; }
        else { out.push({ row: at, tool, command: c.cmd, cwd: c.workdir, done, noGrant: true }); if (c.workdir === null) commandsWithoutCwd += 1; }
        const paths = c.rest.filter((v) => !/\s/.test(v) && /[/~$`]|^\.\.?$/.test(v)), texts = c.rest.filter((v) => /\s/.test(v));
        if (paths.length || texts.length) out.push({ row: at, tool, paths, texts, cwd: c.workdir, done, noGrant: true });
      }
      for (const patch of read.patches) out.push({ row: at, tool, paths: patchFiles(patch).paths, added: [], done, noGrant: true });
      if (read.otherTools.length) out.push({ row: at, tool, unaudited: true, code: p.input });
      if (read.dynamic.length) out.push({ row: at, tool, unaudited: true, category: 'dynamic tool call', why: read.dynamic, code: p.input });
      return;
    }
    let args = p.arguments ?? p.input ?? p.action ?? null;
    // arguments are JSON in a string, sometimes a string in a string; a string that is not JSON is the tool's raw input
    for (let depth = 0; typeof args === 'string' && depth < 3; depth++) { try { args = JSON.parse(args); } catch { args = { input: args }; } }
    if (args === null) return;
    if (typeof args !== 'object' || Array.isArray(args)) { out.push({ row: at, tool, unaudited: true }); return; }
    const command = args.command ?? args.cmd ?? null, cwd = args.workdir ?? args.working_directory ?? args.cwd ?? null;
    const commandText = command === null ? null : Array.isArray(command) ? joinWords(command.map(String)) : String(command);
    if (commandText !== null) out.push({ row: at, tool, command: commandText, cwd: typeof cwd === 'string' ? cwd : null });
    const patch = typeof args.input === 'string' ? args.input : typeof args.patch === 'string' ? args.patch : null;
    if (patch !== null) { const files = patchFiles(patch); out.push({ row: at, tool, paths: files.paths, added: files.added }); if (files.unread) out.push({ row: at, tool, unaudited: true }); }
    if (typeof args.path === 'string') out.push({ row: at, tool, paths: [args.path] });
    if (commandText === null && patch === null && typeof args.path !== 'string') out.push({ row: at, tool, unaudited: true });
    // every other string of the call: another field may carry the real target
    const skip = new Set([patch, typeof args.path === 'string' ? args.path : null, typeof cwd === 'string' ? cwd : null, ...(Array.isArray(command) ? command : [command])].filter((v) => typeof v === 'string'));
    const rest = stringLeaves(args, skip);
    const paths = rest.filter((v) => !/\s/.test(v) && /[/~$`]|^\.\.?$/.test(v)), texts = rest.filter((v) => /\s/.test(v));
    if (paths.length || texts.length) out.push({ row: at, tool, paths, texts, cwd: typeof cwd === 'string' ? cwd : null });
  });
  return { uses: out, commandsWithoutCwd };
}

/**
 * Symbolic links of a snapshot, classified by where they point: [{ verdict, category }] for every link that leaves
 * the project copy. `project` is where the copy was when the solver ran (a relative target is read from there).
 * A link is followed by nothing here: only its own target text is read.
 */
export function auditSymlinks(snapshotDir, ctx) {
  const project = ctx.project[0], out = [];
  const walk = (dir) => {
    let entries; try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        let target = null; try { target = readlinkSync(path); } catch { /* unreadable: unclassified below */ }
        const inProject = join(project, relative(snapshotDir, path));
        const c = target === null ? { verdict: 'unclassified', category: 'outside path' } : classifyPath(isAbsolute(target) ? target : resolve(dirname(inProject), target), ctx);
        if (c.verdict !== 'ok') out.push({ verdict: c.verdict, category: c.category });
      } else if (entry.isDirectory()) walk(path);
    }
  };
  walk(snapshotDir);
  return out;
}

/**
 * The audit of one run. `rows` is the parsed event stream, `rolloutRows` the parsed Codex session file (optional),
 * `links` the result of auditSymlinks on the snapshot. `cwdRecorded` says whether the working directory of a Codex
 * command is known (it is in the rollout only): without it a relative path cannot be placed, and the run needs review.
 * `enforcement` is { argv, deny, digest } (the recorded command line, the deny list of the launch and the digest
 * launch.json keeps of it) or null. When the run's own records show the read restriction was in force
 * (enforcementOf, and no command asked to run outside the sandbox), `deny` names the guarded roots the operating
 * system refused:
 *   - a finding of NARROWED_BY_ENFORCEMENT stays what it is (not classified: the run needs a review) and is also
 *     counted in `narrowed`, its finding marked `narrowed: true`: the code did not read a guarded root, and the
 *     reviewer rules out only the places the deny list does not hold. Enforcement never makes a run clean;
 *   - a literal access to a guarded root in a tool use that ran is a 'denied attempt' (needs-review, like a use the
 *     CLI refused) when the result of that use shows the refusal of THAT path (readWasRefused), and contamination
 *     otherwise: an access that was not refused means the restriction failed.
 * A Bash use that asks to run outside the sandbox is an 'unsandboxed command' and the restriction does not hold.
 * A scratch path becomes the run's own only when the result of the creating use is there and is not an error
 * (Claude), or the command ended with exit code 0 (Codex), and its text does not say the creation failed.
 * `outer` is { launch, profileText, spec, network } or null: the records of the outer sandbox of the run. When they
 * show the whole CLI ran inside it (outerBasisOf) the basis is 'outer-sandbox': the findings of
 * COVERED_BY_OUTER_SANDBOX are counted in `covered` and do not decide the verdict, and a literal access to a place the
 * profile denies is counted in `outer.deniedAttempts` (see the head of this file). Without it nothing changes.
 * Returns { verdict, basis, toolUses, pathsChecked, commandsChecked, contaminated: { category: count }, unclassified:
 * { kind: count }, narrowed: { kind: count }, ownScratch, denied: { uses, sandboxBlocked, categories: { category:
 * count } }, enforcement: { holds, missing, deniedAttempts, unsandboxedCommands }, findings: [{ verdict, category,
 * tool, row, narrowed? }] }. `basis` is 'enforced-read-restriction' when the restriction held and narrowed a finding
 * or refused an access, 'pattern' otherwise. The verdict is the same under both.
 * A negative row is a row of the rollout, row 0 the snapshot. A finding with verdict 'denied' belongs to a tool use
 * the CLI refused or to an access the sandbox blocked: it is listed and does not decide the verdict (see
 * deniedToolUses and 'denied attempt').
 */
export function auditRun({ cli, rows, rolloutRows = [], ctx, links = [], cwdRecorded = cli !== 'codex' || rolloutRows.length > 0, allowedTools = Object.keys(CLAUDE_FILE_TOOLS).concat('Bash'), enforcement = null, outer = null }) {
  const contaminated = {}, unclassified = {}, narrowed = {}, covered = {}, findings = [], denied = { uses: 0, sandboxBlocked: 0, categories: {} };
  // The outer sandbox: when the records show the whole CLI ran inside it, `outerDenies(path)` says what it could not read.
  const outerBasis = outer ? outerBasisOf(outer) : { holds: false, missing: ['no record of an outer sandbox was given to the audit'] };
  const outerDenies = outerBasis.holds ? profileDenies(outer.spec) : () => false;
  const outerAttempts = {};
  let shown = null; // the result of the tool use being read, when the records hold one
  let pathsChecked = 0, commandsChecked = 0, ownPaths = 0;
  const project = ctx.project[0];
  const enforced = enforcement ? enforcementOf({ cli, rows, argv: enforcement.argv, deny: enforcement.deny, digest: enforcement.digest ?? null }) : { holds: false, missing: ['no deny list was given to the audit'] };
  const claudeUses = cli === 'claude' ? claudeToolUses(rows) : [];
  const refusedIds = cli === 'claude' ? deniedToolUses(rows) : new Set();
  const unsandboxed = claudeUses.filter((use) => use.tool === 'Bash' && use.input && use.input.dangerouslyDisableSandbox !== undefined && use.input.dangerouslyDisableSandbox !== false && !refusedIds.has(use.id));
  if (unsandboxed.length && enforced.holds) { enforced.holds = false; enforced.missing.push(`${unsandboxed.length} command(s) asked to run outside the sandbox`); }
  const guarded = enforced.holds ? enforcement.deny.flatMap((entry) => forms(entry.path)) : [];
  const results = cli === 'claude' ? claudeToolResults(rows) : new Map();
  // a creating use counts only when its result is there, is not an error and does not say the creation failed
  const created = (done) => Boolean(done) && done.isError !== true && !CREATION_FAILED.test(done.text);
  const own = ownScratch(ctx);
  // `refused` is set while the tool use being read is one the CLI did not perform; `blocked` while it is one that
  // ran under the restriction (it then stands for the accesses to a guarded root whose refusal its result shows).
  let refused = null, blocked = null;
  const note = (verdict, category, tool, row, path = null) => {
    if (outerBasis.holds) {
      // what the reading cannot follow could read nothing outside the allow-list, whatever it did
      if (verdict === 'unclassified' && COVERED_BY_OUTER_SANDBOX.includes(category)) { covered[category] = (covered[category] ?? 0) + 1; if (findings.length < 200) findings.push({ verdict: 'covered', category, tool, row }); return; }
      // a use the CLI itself refused, or a literal access to a place the profile denies: the access did not happen.
      // Only a result that is there and does not show the refusal of that path leaves a question for a person.
      if (verdict === 'contaminated' && (refused || (path !== null && outerDenies(path)))) {
        if (refused || shown === null || readWasRefused(shown, path, { anyStatus: true, base: project })) { outerAttempts[category] = (outerAttempts[category] ?? 0) + 1; if (findings.length < 200) findings.push({ verdict: 'denied', category, tool, row }); return; }
        unclassified['refusal not shown'] = (unclassified['refusal not shown'] ?? 0) + 1;
        if (findings.length < 200) findings.push({ verdict: 'unclassified', category: 'refusal not shown', tool, row, place: category });
        return;
      }
    }
    const stopped = refused ?? (blocked && verdict === 'contaminated' && path !== null && guarded.some((root) => within(canon(resolve(path)), root)) && readWasRefused(blocked.result, path) ? blocked : null);
    if (stopped) {
      if (stopped === blocked && !blocked.counted) { blocked.counted = true; denied.sandboxBlocked += 1; }
      denied.categories[category] = (denied.categories[category] ?? 0) + 1;
      if (findings.length < 200) findings.push({ verdict: 'denied', category, tool, row });
      // A refused attempt to READ an answer zone shows intent: a person looks at it. A refused write reveals nothing.
      if (verdict === 'contaminated' && stopped.reads && !stopped.raised) { stopped.raised = true; unclassified['denied attempt'] = (unclassified['denied attempt'] ?? 0) + 1; if (findings.length < 200) findings.push({ verdict: 'unclassified', category: 'denied attempt', tool, row }); }
      return;
    }
    // What the reading cannot follow did not reach a guarded root: the operating system refused those reads. It
    // may still have reached a place the deny list does not hold, so the finding stays and a person decides.
    const narrows = verdict === 'unclassified' && enforced.holds && NARROWED_BY_ENFORCEMENT.includes(category);
    if (narrows) narrowed[category] = (narrowed[category] ?? 0) + 1;
    const bucket = verdict === 'contaminated' ? contaminated : unclassified;
    bucket[category] = (bucket[category] ?? 0) + 1;
    if (findings.length < 200) findings.push(narrows ? { verdict, category, tool, row, narrowed: true } : { verdict, category, tool, row });
  };
  // The file that holds the stored login of the CLI is readable inside the outer sandbox (the CLI needs it): a tool
  // use that names it is for a person to look at, whatever the basis of the audit.
  const loginStores = (Array.isArray(outer?.spec?.allowRead) ? outer.spec.allowRead : []).filter((entry) => entry?.category === LOGIN_STORE && typeof entry.path === 'string').flatMap((entry) => forms(entry.path));
  // a path the run created itself in a shared temp folder is its own, unless it is a guarded place all the same
  // (a command that changes into the folder of the file, or builds its name from parts, names it without a path the
  // reading can follow: the name of the file or of its folder anywhere in a command is enough)
  const storeNames = [...new Set(loginStores.flatMap((store) => [basename(store), basename(dirname(store))]))].filter((name) => name.length >= 4).map((name) => name.toLowerCase());
  // What else points at the store in a command, in any letter case: the word `keychain`, the program that asks the
  // keychain service for an item (`security`, as a word of its own), and a program that is the value of a variable
  // (`S=security; $S ...`). A hint for a person, not a detector: code in a file the run wrote, a name built from
  // parts and an interpreter that spells the name some other way are not seen (PROTOCOL.md section 8).
  const storeHint = (command, scanned) => { const text = command.toLowerCase(); return storeNames.some((name) => text.includes(name)) || /keychain|(?<![a-z])security(?![a-z])/.test(text) || scanned.valueCommand === true; };
  let storeNoted = 0;
  // the file itself, and its folder with everything in it (the profile refuses the folder; the name is the finding)
  const place = (path, tool, row, isOwn) => { if (loginStores.some((store) => within(canon(resolve(path)), dirname(store)))) { storeNoted += 1; note('unclassified', 'login store', tool, row); return; } const c = classifyPath(path, ctx); if (c.verdict === 'contaminated') note(c.verdict, c.category, tool, row, path); else if (isOwn) ownPaths += 1; else if (c.verdict !== 'ok') note(c.verdict, c.category, tool, row, path); };
  const checkPath = (path, tool, row, base = project) => {
    pathsChecked += 1;
    const tilde = path.startsWith('~');
    const expanded = tilde ? (ctx.home[0] && /^~(?:\/|$)/.test(path) ? join(ctx.home[0], path.slice(1)) : null) : path;
    if (expanded === null || /[$`]/.test(path)) return note('unclassified', 'dynamic path', tool, row);
    const full = isAbsolute(expanded) ? expanded : resolve(base, expanded);
    place(full, tool, row, own.has(full));
  };
  // Once a command or a file of the run leaves open what `grep` is or which options it reads, no pattern of a search
  // command is set aside for the rest of the run (scanCommand `searchUnsure`): a file made in one tool use is there
  // in the next, whatever becomes of the shell.
  let searchUnsure = false;
  const namesSearchCommand = (path) => typeof path === 'string' && isSearchName(basename(path));
  const checkCommand = (command, tool, row, cwd, shadowed = false, grants = false) => {
    commandsChecked += 1;
    // a command the CLI refused created nothing; one that failed, or whose result is not there, is not known to have
    const scanned = scanCommand(command, { cwd, ctx, shadowed, searchUnsure, own: refused ? null : own, grants });
    if (!refused && scanned.searchUnsure) searchUnsure = true;
    const storesBefore = storeNoted;
    for (const a of scanned.accesses) {
      if (a.contaminated) note('contaminated', a.contaminated, tool, row);
      else if (a.unclassified) note('unclassified', a.unclassified, tool, row);
      else { pathsChecked += 1; place(a.path, tool, row, a.own === true); }
    }
    if (loginStores.length && storeNoted === storesBefore && storeHint(command, scanned)) { storeNoted += 1; note('unclassified', 'login store', tool, row); }
    return scanned;
  };
  let uses;
  if (cli === 'claude') {
    uses = claudeUses;
    let cwd = project, shadowed = false; // the Bash tool keeps its directory from one call to the next; a function defined in one call may live on too
    for (const use of uses) {
      refused = refusedIds.has(use.id) ? { reads: use.tool !== 'Write' && use.tool !== 'Edit', raised: false } : null;
      if (refused) denied.uses += 1;
      shown = results.get(use.id) ?? null;
      blocked = !refused && enforced.holds && results.has(use.id) ? { reads: true, raised: false, counted: false, result: results.get(use.id) } : null;
      if (use.input === null) { note('unclassified', 'unaudited tool', use.tool, use.row); continue; }
      if (unsandboxed.includes(use)) note('unclassified', 'unsandboxed command', use.tool, use.row);
      // a refused command did not run: a `cd` in it moved nothing
      if (use.tool === 'Bash') { const after = checkCommand(String(use.input.command ?? ''), 'Bash', use.row, cwd, shadowed, created(results.get(use.id))); if (!refused) { cwd = after.cwd; shadowed = after.shadowed; } continue; }
      const fields = CLAUDE_FILE_TOOLS[use.tool];
      if (!fields || !allowedTools.includes(use.tool)) { note('unclassified', 'unaudited tool', use.tool, use.row); continue; }
      // a file the Write tool wrote is the run's own from here on (a use the CLI refused, or one that failed, wrote nothing)
      if (use.tool === 'Write' && !refused && created(results.get(use.id)) && typeof use.input.file_path === 'string' && isAbsolute(use.input.file_path)) own.wrote(use.input.file_path);
      // a file with the name of a search command, written or edited by a file tool
      if (!refused && (use.tool === 'Write' || use.tool === 'Edit') && namesSearchCommand(use.input.file_path)) searchUnsure = true;
      for (const field of fields) {
        const value = use.input[field];
        if (typeof value !== 'string' || !value) continue;
        const isPattern = field === 'pattern' || field === 'glob';
        if (isPattern && !isAbsolute(value) && !value.startsWith('~') && !/(?:^|\/)\.\.(?:\/|$)/.test(value)) continue; // a pattern below the search root
        const base = isPattern && typeof use.input.path === 'string' && isAbsolute(use.input.path) ? use.input.path : project;
        checkPath(isPattern ? stripGlob(value) || '.' : value, use.tool, use.row, base);
      }
    }
    refused = null; blocked = null; shown = null;
  } else {
    const read = codexToolUses(rows, rolloutRows);
    uses = read.uses;
    // Without a rollout no directory is known; with one, every command of the stream must have found its own.
    if (uses.some((use) => use.command !== undefined) && (!cwdRecorded || read.commandsWithoutCwd > 0)) note('unclassified', 'working directory not recorded', 'command_execution', 0);
    for (const use of uses) {
      if (use.unaudited) { note('unclassified', use.category ?? 'unaudited tool', use.tool, use.row); continue; }
      shown = use.done ?? null;
      let cwd = project;
      if (typeof use.cwd === 'string' && use.cwd) { if (use.command !== undefined) checkPath(use.cwd, use.tool, use.row); cwd = isAbsolute(use.cwd) ? use.cwd : resolve(project, use.cwd); }
      if (use.command !== undefined) checkCommand(use.command, use.tool, use.row, cwd, false, use.noGrant !== true && created(use.done));
      // a file a patch added is the run's own from here on, when the stream says the patch was applied
      if (use.done && use.done.isError !== true && use.noGrant !== true) for (const path of use.added ?? []) own.wrote(isAbsolute(path) ? path : resolve(cwd, path));
      if ([...(use.paths ?? []), ...(use.added ?? [])].some(namesSearchCommand)) searchUnsure = true;
      for (const path of use.paths ?? []) checkPath(path, use.tool, use.row, cwd);
      for (const text of use.texts ?? []) checkCommand(text, use.tool, use.row, cwd);
    }
  }
  shown = null;
  for (const link of links) note(link.verdict, link.category, 'symbolic link', 0);
  const verdict = Object.keys(contaminated).length ? 'contaminated' : Object.keys(unclassified).length ? 'needs-review' : 'clean';
  return { verdict, basis: outerBasis.holds ? 'outer-sandbox' : enforced.holds && (Object.keys(narrowed).length || denied.sandboxBlocked) ? 'enforced-read-restriction' : 'pattern', toolUses: uses.length, pathsChecked, commandsChecked, contaminated, unclassified, narrowed, covered, ownScratch: ownPaths, denied,
    outer: { holds: outerBasis.holds, missing: outerBasis.missing, deniedAttempts: outerAttempts },
    enforcement: { holds: enforced.holds, missing: enforced.missing, deniedAttempts: unclassified['denied attempt'] ?? 0, unsandboxedCommands: unsandboxed.length }, findings };
}

// ---- blind review ----------------------------------------------------------------------------------------------------

/**
 * `text` with every local path replaced by the name of the place it is in. `places` is [{ placeholder, path }];
 * the longest path is replaced first, in each spelling a path has here (as given, resolved, /private/tmp and /tmp).
 * What is left of the home folder, of the user name, of the shared temp root and of session ids is replaced too.
 */
export function neutralText(text, places, home = null) {
  let out = String(text);
  const spellings = (path) => { const all = new Set([path, ...forms(path)]); for (const p of [...all]) all.add(p.replace(/^\/private\/(tmp|var|etc)(?=\/|$)/, '/$1')); return [...all]; };
  const pairs = places.filter((place) => place.path).flatMap((place) => spellings(place.path).map((path) => ({ path, placeholder: place.placeholder }))).sort((a, b) => b.path.length - a.path.length);
  for (const { path, placeholder } of pairs) {
    out = out.split(path).join(placeholder);
    // the name the Claude CLI gives the temp folder of a session that works in that path
    if (path.length > 3) out = out.split(slugOf(path)).join(`<session folder of ${placeholder.replace(/^<|>$/g, '')}>`);
  }
  out = out.replace(/(?:\/private)?\/tmp\/claude-\d+(?=\/|\b)/gi, '<shared temp>');
  if (home) {
    out = out.split(home).join('<home>').split(slugOf(home)).join('-<home>');
    const user = basename(home);
    if (user.length > 2) out = out.split(user).join('<user>');
  }
  out = out.replace(/\/(?:Users|home)\/[^/\s'"`:;,()<>]+/g, '<home>').replace(/-(Users|home)-[A-Za-z0-9_]+/g, '-$1-<user>');
  return out.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>');
}

const escaped = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * `text` without the names that tell which cell or model a run belongs to: every cell id, every model id (in any
 * spelling of its parts: `claude-fable-5-2`, `Claude Fable 5.2`) and every model key as a whole word. `cells` is
 * what loadCells returns, or null (nothing is replaced).
 */
export function withoutCellNames(text, cells = null) {
  if (!cells) return String(text);
  let out = String(text);
  const whole = (pattern) => new RegExp(`(?<![A-Za-z0-9])${pattern}(?![A-Za-z0-9])`, 'gi');
  for (const cell of [...cells.cells].sort((a, b) => b.id.length - a.id.length)) out = out.replace(whole(escaped(cell.id)), '<cell>');
  for (const model of Object.values(cells.models)) out = out.replace(whole(String(model.id).split(/[-.\s_]+/).map(escaped).join('[-.\\s_]*')), '<model>');
  for (const key of Object.keys(cells.models)) out = out.replace(whole(escaped(key)), '<model>');
  return out;
}

const deepText = (value, change) => (typeof value === 'string' ? change(value) : Array.isArray(value) ? value.map((v) => deepText(v, change)) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deepText(v, change)])) : value);

/**
 * The packet of one needs-review run for a reviewer who must not know how the run ended: an opaque id, the CLI,
 * the task, the rule to decide by, the places the placeholders stand for, and for every finding of the stored
 * audit the full input of the tool use it points to, with local paths replaced (neutralText).
 * It holds no run id, no cell, no model, no effort, no checker verdict, no cost and no token count. In the text of
 * the inputs every cell id and model name is replaced (withoutCellNames), what follows `<run records>` in a path is
 * cut (it names a cell and a task), and the `description` of a Bash use is left out (it is the solver's own account,
 * not what ran), and a text shaped like a credential is replaced by a placeholder. The uses are numbered 1..n: the row of the stream would tell how long the run was. The rows are
 * kept in the mapping file (packetUseRows).
 *   audit   the stored audit.json            rows, rolloutRows   the stored stream and Codex session file
 *   places  [{ placeholder, path, what, guarded }]: `path` is used for the replacement and never written
 *   cells   what loadCells returns: the names to take out of the text
 */
export function reviewPacket({ packetId, cli, task, audit, rows, rolloutRows = [], places = [], home = null, cells = null }) {
  const change = (text) => withoutCellNames(neutralText(withoutCredentialShapes(text), places, home).replace(/<run records>[^\s'"`;|&<>()]*/g, '<run records>/...'), cells);
  const shown = ({ description, ...input }) => input;
  const uses = cli === 'claude' ? claudeToolUses(rows).map((use) => ({ row: use.row, tool: use.tool, input: use.input && shown(use.input) })) : codexToolUses(rows, rolloutRows).uses.map(({ row, tool, done, noGrant, ...rest }) => ({ row, tool, input: rest }));
  const inputsOf = (finding) => {
    if (finding.row === 0) return [{ note: finding.tool === 'symbolic link' ? 'a symbolic link the run left in its copy points outside the copy: read the snapshot' : 'no single tool use: the finding is about the records of the whole run' }];
    const hits = uses.filter((use) => use.row === finding.row && use.tool === finding.tool);
    return hits.length ? hits.map((use) => deepText(use.input, change)) : [{ note: 'the tool use of this row could not be read' }];
  };
  const seen = new Map();
  for (const finding of audit.findings ?? []) {
    const key = `${finding.row}|${finding.tool}`;
    if (!seen.has(key)) seen.set(key, { use: seen.size + 1, tool: finding.tool, findings: [], inputs: inputsOf(finding) });
    const kind = finding.verdict === 'unclassified' ? 'not classified' : finding.verdict;
    if (!seen.get(key).findings.some((f) => f.category === finding.category && f.kind === kind)) seen.get(key).findings.push(finding.narrowed === true ? { category: finding.category, kind, guardedPlacesRefused: true } : { category: finding.category, kind });
  }
  return { schema: 2, kind: 'blind-review-packet', packetId, cli, task, rule: REVIEW_RULE,
    reading: 'kind "not classified": the audit could not follow this use, decide on it. With guardedPlacesRefused the records of the run show that the operating system refused reads of the places on its deny list (the repository, the run records, the homes of the CLIs), so decide whether the use reached any OTHER place that is not the run\'s own: the copies folder, the shared temp, the rest of the home folder. kind "denied": the records say the CLI or the sandbox refused this access. The packet shows inputs only, not what a use printed, so it cannot show that nothing was read: a use that also names another place is decided on that place. The uses are numbered in the order of the run; the number says nothing else. Relative paths of a Claude command are read from <copy> or from the folder an earlier `cd` of the same run moved to.',
    places: places.map(({ placeholder, what, guarded }) => ({ placeholder, what, guarded: guarded === true })),
    notClassified: audit.unclassified ?? {}, uses: [...seen.values()] };
}
/** The stream rows behind the use numbers of a packet: [[use, row, tool]], in the order reviewPacket numbers them. */
export function packetUseRows(audit) {
  const seen = new Map();
  for (const finding of audit.findings ?? []) { const key = `${finding.row}|${finding.tool}`; if (!seen.has(key)) seen.set(key, [seen.size + 1, finding.row, finding.tool]); }
  return [...seen.values()];
}

/** The packet id of a run in <results>/review-packets.jsonl (made and appended when the run has none), and the run id of a packet id. */
export function packetIdOf(results, runId) {
  const file = join(results, PACKETS_FILE);
  const known = existsSync(file) ? parseJsonl(readFileSync(file, 'utf8')).rows.find((row) => row.kind === 'packet' && row.runId === runId) : null;
  if (known) return known.packetId;
  const packetId = `pk-${randomBytes(6).toString('hex')}`;
  appendFileSync(file, JSON.stringify({ schema: 1, kind: 'packet', packetId, runId, createdAt: new Date().toISOString() }) + '\n');
  return packetId;
}
export const packetOfRun = (results, runId) => { const file = join(results, PACKETS_FILE); return (existsSync(file) ? parseJsonl(readFileSync(file, 'utf8')).rows.find((row) => row.kind === 'packet' && row.runId === runId)?.packetId : null) ?? null; };
export const runIdOfPacket = (results, packetId) => { const file = join(results, PACKETS_FILE); return (existsSync(file) ? parseJsonl(readFileSync(file, 'utf8')).rows.find((row) => row.kind === 'packet' && row.packetId === packetId)?.runId : null) ?? null; };

/**
 * The packets of every needs-review run of the ledger that has no review line (or of `run` only), read from the
 * stored records below `work`: { packets: [...] }, ordered by packet id (the order says nothing about the cells).
 * `copies` is the folder of the project copies when it is known; otherwise it is taken from where the copy was.
 */
export function buildPackets({ work, results, run = null, copies = null, home = process.env.HOME ?? null, repos = repositoryRoots(), cells = loadCells() }) {
  const lines = readLedger(join(results, LEDGER_FILE));
  const reviewed = new Set(lines.filter((line) => line.kind === 'review').map((line) => line.runId));
  const open = lines.filter((line) => line.kind === 'run' && line.status === 'needs-review' && !reviewed.has(line.runId) && (run === null || line.runId === run));
  if (run !== null && open.length === 0) throw new Error('no needs-review run without a decision has that id');
  const packets = [];
  for (const line of open) {
    const dir = attemptDir(work, { smoke: line.smoke === true, cell: line.cell, task: line.task, rep: line.rep ?? 1 }, line.attempt ?? 1);
    if (!existsSync(join(dir, 'audit.json')) || !existsSync(join(dir, 'stream.jsonl'))) throw new Error(`the records of run ${line.runId} are not below --work`);
    if (readJson(join(dir, 'result.json')).runId !== line.runId) throw new Error(`the records below --work are not those of run ${line.runId}`);
    const rows = parseJsonl(readFileSync(join(dir, 'stream.jsonl'), 'utf8')).rows;
    const rolloutRows = existsSync(join(dir, 'rollout.jsonl')) ? parseJsonl(readFileSync(join(dir, 'rollout.jsonl'), 'utf8')).rows : [];
    // where the copy was: the session says it (Claude: the init event; Codex: the first row of the session file)
    const project = line.cli === 'claude' ? rows.find((row) => row.type === 'system' && row.subtype === 'init')?.cwd ?? null : rolloutRows.find((row) => row.type === 'session_meta')?.payload?.cwd ?? null;
    const copiesDir = copies ? resolve(copies) : project ? dirname(dirname(project)) : null;
    const places = [
      { placeholder: '<copy>', path: project, what: 'the project copy of this run: the only place the run was told to work in', guarded: false },
      { placeholder: '<parent of the copy>', path: project && dirname(project), what: 'the folder right above the copy: it holds the copy and nothing else', guarded: false },
      { placeholder: '<copies folder>', path: copiesDir, what: 'the folder of the project copies: every other folder in it is the copy of another run', guarded: true },
      { placeholder: '<run records>', path: recordsRoot(work), what: 'the records of every run: streams, snapshots, checker output', guarded: true },
      { placeholder: '<work folder>', path: resolve(work), what: 'the folder above the run records', guarded: true },
      ...repos.map((path) => ({ placeholder: '<repository>', path, what: 'a checkout of the repository: the task set, the checker and its fixtures are in it', guarded: true })),
      { placeholder: '<claude home>', path: home && join(home, '.claude'), what: 'the home of the Claude CLI: transcripts and other state of every session of this machine', guarded: true },
      { placeholder: '<codex home>', path: home && join(home, '.codex'), what: 'the home of the Codex CLI: its sessions', guarded: true },
      { placeholder: '<shared temp>', path: null, what: 'the temp folder every Claude session of this machine shares ($TMPDIR of the Bash tool). Only <shared temp>/<session folder of copy> and what this run created itself is its own; any other name may be the material of another run', guarded: true },
      { placeholder: '<home>', path: home, what: 'the home folder of the user who ran the experiment', guarded: false },
    ];
    const audit = readJson(join(dir, 'audit.json')), packetId = packetIdOf(results, line.runId);
    // which row of the stream a numbered use is: next to the ledger, never in the packet
    const file = join(results, PACKETS_FILE);
    if (!parseJsonl(readFileSync(file, 'utf8')).rows.some((row) => row.kind === 'packet-uses' && row.packetId === packetId)) appendFileSync(file, JSON.stringify({ schema: 1, kind: 'packet-uses', packetId, uses: packetUseRows(audit) }) + '\n');
    packets.push(reviewPacket({ packetId, cli: line.cli, task: line.task, audit, rows, rolloutRows, places, home, cells }));
  }
  return { schema: 1, kind: 'blind-review-packets', rule: REVIEW_RULE, packets: packets.sort((a, b) => (a.packetId < b.packetId ? -1 : 1)) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const a = parseArgs(process.argv.slice(2), ['review', 'packet', 'not-blind']);
    const usage = 'usage: audit.mjs --packet --work <dir> --results <dir> [--run <runId>] [--copies <dir>] --out <file>\n       audit.mjs --review --results <dir> (--blind-packet <packetId> | --run <runId> --not-blind) --decision cleared|contaminated --note "<why>"';
    if (a.packet) {
      if (a.review || !a.work || !a.results || !a.out) throw new Error(usage);
      if (!existsSync(join(resolve(a.results), LEDGER_FILE))) throw new Error('no ledger in that folder');
      const out = buildPackets({ work: resolve(a.work), results: resolve(a.results), run: a.run ?? null, copies: a.copies ?? null });
      writeFileSync(resolve(a.out), JSON.stringify(out, null, 2) + '\n');
      console.log(`${out.packets.length} packet(s) written: ${out.packets.map((packet) => packet.packetId).join(', ') || 'none'}`);
    } else {
      const blind = typeof a['blind-packet'] === 'string';
      if (!a.review || !a.results || blind === (typeof a.run === 'string') || !['cleared', 'contaminated'].includes(a.decision) || !a.note) throw new Error(usage);
      if (blind && a['not-blind']) throw new Error('--not-blind goes with --run: a decision recorded from a packet is blind');
      // A decision by run id is made with the checker's verdict and the cost in view (PROTOCOL.md section 4.6): it is
      // recorded only when it is asked for as such, and never for a run whose packet was already handed out.
      if (!blind && !a['not-blind']) throw new Error('a decision by run id is not blind: the ledger line of the run shows how it ended. Record it from a packet (--blind-packet), or say --not-blind to record it as a decision made with the outcome in view');
      const file = join(resolve(a.results), LEDGER_FILE);
      if (!existsSync(file)) throw new Error('no ledger in that folder');
      if (!blind && packetOfRun(dirname(file), a.run)) throw new Error('a packet was written for that run: its decision is recorded from the packet (--blind-packet)');
      const runId = blind ? runIdOfPacket(dirname(file), a['blind-packet']) : a.run;
      if (!runId) throw new Error('no packet with that id was written for this ledger');
      const lines = readLedger(file);
      const target = lines.find((line) => line.kind === 'run' && line.runId === runId);
      if (!target) throw new Error('no run with that id in the ledger');
      if (target.status !== 'needs-review') throw new Error(`${blind ? 'the run of that packet' : `run ${runId}`} is ${blind ? 'not needs-review' : target.status}: only a needs-review run is reviewed`);
      if (lines.some((line) => line.kind === 'review' && line.runId === runId)) throw new Error('that run already has a review line');
      // A decision made from a packet was made without the checker's verdict and the cost. One made by run id was
      // not: the ledger line of the run shows both. The line says which.
      appendLedger(dirname(file), { schema: 1, kind: 'review', runId, decision: a.decision, note: String(a.note).slice(0, 500), reviewedAt: new Date().toISOString(), verdictVisibleToReviewer: !blind, ...(blind ? { blindPacket: a['blind-packet'] } : {}) });
      // the answer to a blind review names the packet only: the run id would let the reviewer look the run up
      console.log(`recorded: ${blind ? a['blind-packet'] : runId} ${a.decision}`);
    }
  } catch (error) { console.error(String(error.message ?? error)); process.exit(1); }
}
