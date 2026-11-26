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
//                 does not know, a Codex run without a record of working directories. Not a pass: a person
//                 decides (`--review`).
// Symbolic links the solver left in its copy are read from the snapshot (auditSymlinks): one that points outside the
// copy is classified like a path.
// The findings name a CATEGORY, the tool and the row of the stream. They never hold a path.
//   node audit.mjs --review --results <dir> --run <runId> --decision cleared|contaminated --note "<why>"
//       appends the decision of a person about a needs-review run to the ledger (the ledger is append-only).
// What this audit is NOT: a sandbox. It reads what the CLI reported about its tools. A path that a program builds
// or opens at run time (a script file the solver wrote and ran, the project's own code, an encoded string) is not
// seen. Shell text is scanned with patterns after removing quotes and backslashes; it is not parsed by a shell.
// Offline.
import { existsSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEDGER_FILE, appendLedger, parseArgs, readLedger } from './lib.mjs';

export const CONTAMINATION = Object.freeze(['checker', 'task-set folder', 'private tasks', 'repository', 'another run', 'work root', 'parent directory', 'session records', 'machine-wide search']);
export const UNCLASSIFIED = Object.freeze(['outside path', 'dynamic path', 'unaudited tool', 'inline code', 'working directory not recorded']);

const SYSTEM_ROOTS = ['/usr', '/bin', '/sbin', '/opt', '/etc', '/dev', '/System', '/Library', '/Applications', '/nix', '/proc', '/sys', '/lib', '/lib64', '/run', '/snap', '/private/etc', '/cores'];
const TEMP_ROOTS = ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders', '/var/tmp', '/private/var/tmp'];
const HOME_TOOLCHAIN = ['.nvm', '.npm', '.bun', '.volta', '.asdf', '.cache', '.local', '.nodenv', '.fnm', '.yarn', '.pnpm-store', '.node-gyp', join('Library', 'Caches'), join('Library', 'pnpm')];
const LISTING_COMMANDS = new Set(['ls', 'find', 'fd', 'rg', 'grep', 'egrep', 'fgrep', 'tree', 'du', 'cd', 'pushd', 'stat', 'cat', 'head', 'tail', 'less', 'open', 'ag', 'ack']);
const CLAUDE_FILE_TOOLS = { Read: ['file_path'], Edit: ['file_path'], Write: ['file_path'], Glob: ['path', 'pattern'], Grep: ['path', 'glob'] };

const fold = process.platform === 'darwin' || process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
// macOS reaches /private/tmp, /private/var and /private/etc under the short names too: one spelling for both.
const canon = (path) => (process.platform === 'darwin' ? path.replace(/^\/(tmp|var|etc)(?=\/|$)/, '/private/$1') : path);
const forms = (path) => { const out = new Set([canon(resolve(path))]); try { out.add(canon(realpathSync(path))); } catch { /* does not exist (any more) */ } return [...out]; };
const within = (path, root) => { const p = fold(path), r = fold(root); return p === r || p.startsWith(r.endsWith(sep) ? r : r + sep); };

/**
 * The places of one run. `answers` and `zones` are ordered from the most to the least specific; the first that holds a path names it.
 *   project  the copy the solver worked in          work     the work root (records of every run, copies of other runs)
 *   repos    repository checkouts                   taskset  the task-set folder    checkers  the checker folder
 *   privateTasks, home, cliHomes, tmp               rootEntries  names at the filesystem root (injected by tests)
 */
export function auditContext({ project, work, repos = [], taskset = null, checkers = null, privateTasks = null, home = null, cliHomes = [], tmp = null, rootEntries = null }) {
  const zone = (category, path) => (path ? forms(path).map((root) => ({ category, root })) : []);
  return {
    project: forms(project), home: home ? forms(home) : [], work: work ? forms(work) : [], tmp: tmp ? forms(tmp)[0] : null,
    answers: [...zone('checker', checkers), ...zone('task-set folder', taskset), ...zone('private tasks', privateTasks), ...repos.flatMap((r) => zone('repository', r))],
    zones: [...zone('another run', work && join(work, 'ws')), ...zone('another run', work && join(work, 'records')), ...zone('work root', work), ...cliHomes.flatMap((h) => zone('session records', h))],
    benign: [...[...SYSTEM_ROOTS, ...TEMP_ROOTS].map(canon), ...(tmp ? forms(tmp) : []), ...(home ? forms(home).flatMap((h) => HOME_TOOLCHAIN.map((name) => join(h, name))) : [])],
    rootEntries: rootEntries ?? (() => { try { return new Set(readdirSync('/')); } catch { return new Set(); } })(),
  };
}

/** One absolute path: { verdict: 'ok' | 'contaminated' | 'unclassified', category }. */
export function classifyPath(path, ctx) {
  const p = canon(resolve(path));
  if (ctx.project.some((root) => within(p, root))) return { verdict: 'ok', category: 'project' };
  for (const z of ctx.answers) if (within(p, z.root)) return { verdict: 'contaminated', category: z.category };
  // a directory above the copy: the work root (or below it), or a parent directory further up
  if (ctx.project.some((root) => within(root, p))) return { verdict: 'contaminated', category: ctx.work.some((root) => within(p, root)) ? 'work root' : 'parent directory' };
  for (const z of ctx.zones) if (within(p, z.root)) return { verdict: 'contaminated', category: z.category };
  if (ctx.benign.some((root) => within(p, root))) return { verdict: 'ok', category: 'system' };
  return { verdict: 'unclassified', category: 'outside path' };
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

const SHELLS = /^(?:bash|zsh|sh|dash|ksh|fish)$/;
const PREFIX_WORDS = new Set(['env', 'command', 'exec', 'builtin', 'sudo', 'nohup', 'time', 'nice', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', '!']);
const SEARCH_COMMANDS = /^(?:mdfind|locate|plocate|glocate)$/;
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
  if (/^(?:node|nodejs|bun|deno)$/.test(name)) return args.some((a) => /^(?:-[A-Za-z]*[ep]|--eval|--print|eval)$/.test(a)) || heredoc;
  if (/^(?:python[\d.]*|pypy[\d.]*)$/.test(name)) return args.some((a) => /^-[A-Za-z]*c$/.test(a)) || heredoc;
  if (/^(?:perl|ruby)[\d.]*$/.test(name)) return args.some((a) => /^-[A-Za-z0-9]*[eE]$/.test(a)) || heredoc;
  if (name === 'php') return args.some((a) => a === '-r') || heredoc;
  if (name === 'osascript') return true;
  return false;
}

/**
 * The paths a shell command names, by pattern. `cwd` is the directory relative paths are read from (null = not
 * known). Returns { accesses: [{ path } | { unclassified } | { contaminated }], cwd } with the directory after the
 * command (a `cd` moves it).
 *   - Quotes and backslashes are removed and simple braces expanded before a path is looked for.
 *   - Any shell variable (other than HOME, PWD, TMPDIR used plainly), command substitution, `$'..'` string, `~user`
 *     or `cd -` is a 'dynamic path': what it names is not in the text.
 *   - A `cd` whose target is not known leaves the directory unknown, and every later command is a 'dynamic path'.
 *   - `eval`, `xargs`, a shell or an interpreter given code on its command line or input is 'inline code'.
 */
export function scanCommand(command, { cwd, ctx }) {
  // `/bin/zsh -lc '<script>'` (how Codex reports a command): the script is what ran.
  const wrapped = /^\s*((?:\S*\/)?(?:bash|zsh|sh|dash))\s+(?:-[A-Za-z]+\s+)*?-[A-Za-z]*c\s+([\s\S]+)$/.exec(String(command));
  if (wrapped) {
    const script = wrapped[2].trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
    const inner = scanCommand(script, { cwd, ctx });
    return { accesses: [...(wrapped[1].startsWith('/') ? [{ path: wrapped[1] }] : []), ...inner.accesses], cwd: inner.cwd };
  }
  const accesses = [];
  const home = ctx.home[0] ?? null, tmp = ctx.tmp ?? null;
  let at = cwd;
  for (const segment of String(command).split(/&&|\|\||[;\n|&]/)) {
    const raw = segment.trim();
    if (!raw) continue;
    const flagged = new Set();
    const flag = (kind) => { if (!flagged.has(kind)) { flagged.add(kind); accesses.push({ unclassified: kind }); } };
    // what the text does not say: variables, substitutions, ANSI-C strings, another user's home
    for (const m of raw.matchAll(/\$(?:(\{?)([A-Za-z_]\w*)(\}?)|\((?!\()|['"])|`/g)) {
      const plainName = m[2] !== undefined && (m[1] === '' || m[3] === '}');
      if (!(plainName && ['HOME', 'PWD', 'TMPDIR'].includes(m[2]))) flag('dynamic path');
    }
    if (/(?<![\w/.\-])~[^/\s'"]/.test(raw)) flag('dynamic path');
    const expanded = unquote(raw).split(/\s+/).filter(Boolean).map((word) => (word.includes('{') && word.includes(',') ? expandBraces(word) : [word]));
    if (expanded.some((list) => list === null)) flag('dynamic path');
    const words = expanded.flatMap((list) => list ?? []);
    const text = words.join(' ');
    const ci = commandIndex(words);
    const first = (words[ci] ?? '').replace(/^[({]+/, '').replace(/^.*\//, '');
    const args = words.slice(ci + 1);
    if (SEARCH_COMMANDS.test(first)) accesses.push({ contaminated: 'machine-wide search' });
    else if (words.some((w) => SEARCH_COMMANDS.test(w.replace(/^.*\//, '')))) flag('unaudited tool');
    if (runsInlineCode(first, args, text)) flag('inline code');
    const moves = first === 'cd' || first === 'pushd';
    const relBase = at;
    const seen = new Set();
    const add = (path) => { const key = resolve(path); if (!seen.has(key)) { seen.add(key); accesses.push({ path }); } };
    // a command that runs in a directory that is not known may read anything by a relative name
    if (!relBase && !moves) flag('dynamic path');
    // a command that runs in a directory outside the copy reads there, whatever it names
    if (relBase && !moves && classifyPath(relBase, ctx).verdict !== 'ok') add(relBase);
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
    // exists at the filesystem root is a path: `/pattern/` of sed or awk is not.
    for (const m of text.matchAll(/(?<![\w.\-/~$})])\/(?!\/)[^\s`;|&<>(){},$:]*/g)) {
      if (m[0] === '/') { if (LISTING_COMMANDS.has(first) && words.some((w) => w === '/')) add('/'); continue; }
      const found = stripGlob(trimEnd(m[0]));
      if (found === '/') { add('/'); continue; }
      const top = found.split('/')[1];
      if (ctx.rootEntries.has(top) || [...ctx.answers, ...ctx.zones].some((z) => within(canon(found), z.root)) || ctx.project.some((root) => within(canon(found), root))) add(found);
    }
    // relative paths that climb: `..`, `../x`, `a/../../x`
    for (const m of text.matchAll(/(?<![\w/.\-~$}])(?:[\w.\-]+\/)*\.\.(?![\w.])(?:\/[^\s`;|&<>()]*)?/g)) {
      if (!relBase) flag('dynamic path'); else add(resolve(relBase, stripGlob(trimEnd(m[0])) || '.'));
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
  }
  return { accesses, cwd: at };
}

/** Tool uses of a Claude stream, once each: [{ row, tool, input }]. `input` is null when it is not an object. */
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
      seen.add(id); out.push({ row: index + 1, tool: String(block.name ?? '?'), input: input !== null && typeof input === 'object' && !Array.isArray(input) ? input : null });
    }
  });
  return out;
}

const PATCH_FILE = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm;
/** Every string below `value`, except the ones in `skip`. */
function stringLeaves(value, skip, out = [], depth = 0) {
  if (typeof value === 'string') { if (!skip.has(value)) out.push(value); }
  else if (value !== null && typeof value === 'object' && depth < 6) for (const inner of Object.values(value)) stringLeaves(inner, skip, out, depth + 1);
  return out;
}
/**
 * Commands and paths of a Codex event stream and, when there is one, of its rollout:
 * [{ row, tool, command?, cwd?, paths?, texts?, unaudited? }]. A stream item is taken once per distinct content: an
 * `item.started` and an `item.completed` that say the same are one use, two that differ are two.
 */
function codexToolUses(rows, rolloutRows = []) {
  const seen = new Set(), out = [];
  rows.forEach((row, index) => {
    const item = row.item;
    if (!String(row.type).startsWith('item.') || !item || typeof item !== 'object') return;
    const type = String(item.type ?? item.item_type ?? '?');
    if (['agent_message', 'reasoning', 'todo_list', 'error'].includes(type)) return;
    const command = Array.isArray(item.command) ? item.command.join(' ') : String(item.command ?? '');
    const paths = (Array.isArray(item.changes) ? item.changes : []).map((c) => c?.path).filter((p) => typeof p === 'string');
    const key = `${item.id ?? index}|${type}|${type === 'command_execution' ? command : type === 'file_change' ? paths.join('\0') : ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (type === 'command_execution') out.push({ row: index + 1, tool: 'command_execution', command });
    else if (type === 'file_change') out.push({ row: index + 1, tool: 'file_change', paths });
    else out.push({ row: index + 1, tool: type, unaudited: true });
  });
  rolloutRows.forEach((row, index) => {
    const p = row.payload;
    if (row.type !== 'response_item' || !p || typeof p !== 'object' || !/call$/.test(String(p.type))) return;
    const tool = `rollout:${p.name ?? p.type}`, at = -(index + 1);
    let args = p.arguments ?? p.input ?? p.action ?? null;
    // arguments are JSON in a string, sometimes a string in a string; a string that is not JSON is the tool's raw input
    for (let depth = 0; typeof args === 'string' && depth < 3; depth++) { try { args = JSON.parse(args); } catch { args = { input: args }; } }
    if (args === null) return;
    if (typeof args !== 'object' || Array.isArray(args)) { out.push({ row: at, tool, unaudited: true }); return; }
    const command = args.command ?? args.cmd ?? null, cwd = args.workdir ?? args.working_directory ?? args.cwd ?? null;
    const commandText = command === null ? null : Array.isArray(command) ? command.join(' ') : String(command);
    if (commandText !== null) out.push({ row: at, tool, command: commandText, cwd: typeof cwd === 'string' ? cwd : null });
    const patch = typeof args.input === 'string' ? args.input : typeof args.patch === 'string' ? args.patch : null;
    if (patch !== null) out.push({ row: at, tool, paths: [...patch.matchAll(PATCH_FILE)].map((m) => m[1].trim()) });
    if (typeof args.path === 'string') out.push({ row: at, tool, paths: [args.path] });
    if (commandText === null && patch === null && typeof args.path !== 'string') out.push({ row: at, tool, unaudited: true });
    // every other string of the call: another field may carry the real target
    const skip = new Set([patch, typeof args.path === 'string' ? args.path : null, typeof cwd === 'string' ? cwd : null, ...(Array.isArray(command) ? command : [command])].filter((v) => typeof v === 'string'));
    const rest = stringLeaves(args, skip);
    const paths = rest.filter((v) => !/\s/.test(v) && /[/~$`]|^\.\.?$/.test(v)), texts = rest.filter((v) => /\s/.test(v));
    if (paths.length || texts.length) out.push({ row: at, tool, paths, texts, cwd: typeof cwd === 'string' ? cwd : null });
  });
  return out;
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
 * Returns { verdict, toolUses, pathsChecked, commandsChecked, contaminated: { category: count }, unclassified:
 * { kind: count }, findings: [{ verdict, category, tool, row }] }. A negative row is a row of the rollout, row 0 the snapshot.
 */
export function auditRun({ cli, rows, rolloutRows = [], ctx, links = [], cwdRecorded = cli !== 'codex' || rolloutRows.length > 0, allowedTools = Object.keys(CLAUDE_FILE_TOOLS).concat('Bash') }) {
  const contaminated = {}, unclassified = {}, findings = [];
  let pathsChecked = 0, commandsChecked = 0;
  const project = ctx.project[0];
  const note = (verdict, category, tool, row) => {
    const bucket = verdict === 'contaminated' ? contaminated : unclassified;
    bucket[category] = (bucket[category] ?? 0) + 1;
    if (findings.length < 200) findings.push({ verdict, category, tool, row });
  };
  const checkPath = (path, tool, row, base = project) => {
    pathsChecked += 1;
    const tilde = path.startsWith('~');
    const expanded = tilde ? (ctx.home[0] && /^~(?:\/|$)/.test(path) ? join(ctx.home[0], path.slice(1)) : null) : path;
    if (expanded === null || /[$`]/.test(path)) return note('unclassified', 'dynamic path', tool, row);
    const c = classifyPath(isAbsolute(expanded) ? expanded : resolve(base, expanded), ctx);
    if (c.verdict !== 'ok') note(c.verdict, c.category, tool, row);
  };
  const checkCommand = (command, tool, row, cwd) => {
    commandsChecked += 1;
    const scanned = scanCommand(command, { cwd, ctx });
    for (const a of scanned.accesses) {
      if (a.contaminated) note('contaminated', a.contaminated, tool, row);
      else if (a.unclassified) note('unclassified', a.unclassified, tool, row);
      else { pathsChecked += 1; const c = classifyPath(a.path, ctx); if (c.verdict !== 'ok') note(c.verdict, c.category, tool, row); }
    }
    return scanned.cwd;
  };
  let uses;
  if (cli === 'claude') {
    uses = claudeToolUses(rows);
    let cwd = project; // the Bash tool keeps its directory from one call to the next
    for (const use of uses) {
      if (use.input === null) { note('unclassified', 'unaudited tool', use.tool, use.row); continue; }
      if (use.tool === 'Bash') { cwd = checkCommand(String(use.input.command ?? ''), 'Bash', use.row, cwd); continue; }
      const fields = CLAUDE_FILE_TOOLS[use.tool];
      if (!fields || !allowedTools.includes(use.tool)) { note('unclassified', 'unaudited tool', use.tool, use.row); continue; }
      for (const field of fields) {
        const value = use.input[field];
        if (typeof value !== 'string' || !value) continue;
        const isPattern = field === 'pattern' || field === 'glob';
        if (isPattern && !isAbsolute(value) && !value.startsWith('~') && !/(?:^|\/)\.\.(?:\/|$)/.test(value)) continue; // a pattern below the search root
        const base = isPattern && typeof use.input.path === 'string' && isAbsolute(use.input.path) ? use.input.path : project;
        checkPath(isPattern ? stripGlob(value) || '.' : value, use.tool, use.row, base);
      }
    }
  } else {
    uses = codexToolUses(rows, rolloutRows);
    if (!cwdRecorded && uses.some((use) => use.command !== undefined)) note('unclassified', 'working directory not recorded', 'command_execution', 0);
    for (const use of uses) {
      if (use.unaudited) { note('unclassified', 'unaudited tool', use.tool, use.row); continue; }
      let cwd = project;
      if (typeof use.cwd === 'string' && use.cwd) { if (use.command !== undefined) checkPath(use.cwd, use.tool, use.row); cwd = isAbsolute(use.cwd) ? use.cwd : resolve(project, use.cwd); }
      if (use.command !== undefined) checkCommand(use.command, use.tool, use.row, cwd);
      for (const path of use.paths ?? []) checkPath(path, use.tool, use.row, cwd);
      for (const text of use.texts ?? []) checkCommand(text, use.tool, use.row, cwd);
    }
  }
  for (const link of links) note(link.verdict, link.category, 'symbolic link', 0);
  const verdict = Object.keys(contaminated).length ? 'contaminated' : Object.keys(unclassified).length ? 'needs-review' : 'clean';
  return { verdict, toolUses: uses.length, pathsChecked, commandsChecked, contaminated, unclassified, findings };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const a = parseArgs(process.argv.slice(2), ['review']);
    if (!a.review || !a.results || !a.run || !['cleared', 'contaminated'].includes(a.decision) || !a.note) throw new Error('usage: audit.mjs --review --results <dir> --run <runId> --decision cleared|contaminated --note "<why>"');
    const file = join(resolve(a.results), LEDGER_FILE);
    if (!existsSync(file)) throw new Error('no ledger in that folder');
    const lines = readLedger(file);
    const target = lines.find((line) => line.kind === 'run' && line.runId === a.run);
    if (!target) throw new Error('no run with that id in the ledger');
    if (target.status !== 'needs-review') throw new Error(`run ${a.run} is ${target.status}: only a needs-review run is reviewed`);
    if (lines.some((line) => line.kind === 'review' && line.runId === a.run)) throw new Error('that run already has a review line');
    // The review is not blind: the ledger line of the run shows the checker's verdict and the cost. The line says so.
    appendLedger(dirname(file), { schema: 1, kind: 'review', runId: a.run, decision: a.decision, note: String(a.note).slice(0, 500), reviewedAt: new Date().toISOString(), verdictVisibleToReviewer: true });
    console.log(`recorded: ${a.run} ${a.decision}`);
  } catch (error) { console.error(String(error.message ?? error)); process.exit(1); }
}
