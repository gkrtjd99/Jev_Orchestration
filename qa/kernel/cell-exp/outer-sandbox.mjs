// The outer sandbox of a run (PROTOCOL.md section 4.2): the WHOLE process of a CLI is started under macOS
// `sandbox-exec` with a profile generated for that one run, and reaches the network only through a small proxy of
// the runner that lets the declared hosts of the vendor through.
//   reads    an ALLOW-LIST in user space: the home folder, the temp folders, the other volumes and every guarded
//            root (repository, records, results, a private task set) are denied, and only the run's own folder (the
//            project copy and its temp folder), the tool installations, the installation and the home of the CLI are
//            allowed again. System locations outside the home stay readable.
//   writes   denied everywhere but the run's own folder, the declared part of the home of the CLI and /dev.
//   login    the stored login of a CLI that keeps it outside its home (macOS: the login keychain, read by Claude Code
//            through /usr/bin/security): that ONE file is readable, by name, for the CLI that declares it
//            (cells.json `cli.<name>.loginStore`). What that opens to a solver is in PROTOCOL.md section 8.
//   home of the CLI  an allow-list by entry name where the CLI allows it (Claude: the names cells.json keeps readable,
//            and of those the few a session writes); the whole home for Codex, whose home the runner keeps empty of
//            everything but the login between runs (run-cell.mjs homeLeftovers, moveHomeLeftovers).
//   network  denied but for the one loopback port of the runner's proxy (and unix sockets in the run's own folder).
//   ways out LaunchServices (`open`), AppleEvents and the preferences daemon are denied: each hands work to a process
//            outside the sandbox (the daemon reads and writes the preference files of the home folder for its callers).
//            NOT closed: other services of the user session answer a process inside (PROTOCOL.md section 8), and the
//            command lines of the user's processes can be listed.
// The profile is `(allow default)` with deny rules, not `(deny default)`: a rule later in the text wins over an
// earlier one, and every rule is exercised against the real sandbox by sandbox-selftest.mjs.
// macOS sandboxes cannot be nested, so a CLI inside this one runs with its own sandbox off (run-cell.mjs buildLaunch).
// Nothing here reads a key or an auth file. Offline but for the proxy, which connects to the declared hosts only.
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, closeSync, constants, existsSync, openSync, readSync, realpathSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path';
import { isHostName, sha256 } from './lib.mjs';

export const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
export const PROFILE_FILE = 'outer-sandbox.sb', SPEC_FILE = 'outer-sandbox.json', NETWORK_FILE = 'network.json';
/** What a self-test must have shown, by category, for the audit to take the sandbox as in force (audit.mjs outerBasisOf). */
export const REQUIRED_SELFTEST = Object.freeze(['repository', 'another copy', 'run records', 'home', 'other cli home', 'cli home content', 'shared temp', 'write outside', 'preferences daemon', 'direct network', 'proxy refusal', 'copy readable', 'temp writable']);
/** What the profile of a run may allow, by category: anything else in a spec is not the runner's (audit.mjs outerBasisOf). */
export const LOGIN_STORE = 'cli login store';
export const ALLOWED_CATEGORIES = Object.freeze({ allowRead: Object.freeze(['run folder', 'tool', 'cli install', 'cli home', LOGIN_STORE]), allowWrite: Object.freeze(['run folder', 'cli home']), prefixes: Object.freeze(['cli settings file']) });
/** Places every user of the machine (or every run) can write to, beside the home folder: never readable in a run. */
export const SHARED_PLACES = Object.freeze(['/Users', '/private/tmp', '/private/var/folders', '/private/var/tmp', '/Volumes', '/Library/Caches']);
const DATA_VOLUME = '/System/Volumes/Data';

/** { usable, why }: whether this process can start a sandbox. Inside a sandbox it cannot (they do not nest). */
export function sandboxUsable(wrapper = SANDBOX_EXEC) {
  if (process.platform !== 'darwin') return { usable: false, why: 'the outer sandbox is the macOS sandbox: this is not macOS' };
  if (!existsSync(wrapper)) return { usable: false, why: `${wrapper} does not exist` };
  const probe = spawnSync(wrapper, ['-p', '(version 1)(allow default)', '/usr/bin/true'], { timeout: 15000 });
  if (probe.status !== 0) return { usable: false, why: 'this shell is itself sandboxed (a sandbox cannot be started inside a sandbox): run the command from a plain terminal' };
  return { usable: true, why: null };
}

/** What a path really is, as far as it exists: the part that does not exist yet is kept as written. */
export function realAsFar(path) {
  let head = resolve(path), tail = '';
  while (!existsSync(head) && dirname(head) !== head) { tail = join(basename(head), tail); head = dirname(head); }
  try { return join(realpathSync(head), tail); } catch { return resolve(path); }
}
const forms = (path) => [...new Set([resolve(path), realAsFar(path)])];
// one spelling for a path of macOS: the data volume a second time under /System/Volumes/Data, /tmp for /private/tmp
const canon = (path) => (path.replace(/^(?:\/System\/Volumes\/Data(?=\/|$))+/i, '') || '/').replace(/^(?:\/private)?\/(tmp|var|etc)(?=\/|$)/i, (_, name) => `/private/${name.toLowerCase()}`);
const fold = (path) => canon(path).toLowerCase();
const insideOf = (path, entry) => { const p = fold(path), r = fold(entry.path); return p === r || (!entry.file && p.startsWith(r.endsWith('/') ? r : `${r}/`)); };

/** The places whose content a run must never read unless a later rule allows it: the home folder and what users share. */
export const deniedRegions = (home) => [...(home ? forms(home).map((path) => ({ category: 'home', path })) : []), ...SHARED_PLACES.map((path) => ({ category: 'shared place', path }))];

/**
 * The folder an installed program lives in, from the real path of its executable: the package (or the scope of the
 * package) below the last `node_modules`, the folder above `bin`, or the folder of the file.
 */
export function installRoot(realFile) {
  const parts = realFile.split(sep), at = parts.lastIndexOf('node_modules');
  if (at !== -1 && parts.length > at + 1) return parts.slice(0, at + 2).join(sep);
  const dir = dirname(realFile);
  return basename(dir) === 'bin' ? dirname(dir) : dir;
}

const onPath = (name, pathValue) => {
  for (const dir of String(pathValue ?? '').split(delimiter)) {
    if (!dir) continue;
    try { accessSync(join(dir, name), constants.X_OK); return join(dir, name); } catch { /* next */ }
  }
  return null;
};
const isScript = (file) => { try { const fd = openSync(file, 'r'); try { const head = Buffer.alloc(2); readSync(fd, head, 0, 2, 0); return head.toString() === '#!'; } finally { closeSync(fd); } } catch { return true; } };
// A version manager puts a script called `node` on PATH that starts the real one. The program itself says where it is.
const ASK = { node: ['-p', 'process.execPath'], python3: ['-c', 'import sys; print(sys.executable)'], python: ['-c', 'import sys; print(sys.executable)'] };

/**
 * The tool installations a solver needs to read, and the PATH it is given. `names` are the declared tools
 * (cells.json `cli.outer.tools`), `pathValue` the PATH of the child, `home` its home folder.
 * A tool whose file on PATH is inside a denied place (the home folder: a version manager, a user-level install) is
 * resolved to the real program - `node` and `python3` are asked themselves, the others are looked up again on the
 * new PATH - and the folder of that installation is allowed read-only. A tool outside (system, /opt) needs no rule.
 * The PATH of the child starts with the folders of the resolved programs; an entry inside a denied place that is
 * not one of the allowed installations is dropped (nothing in it could be read).
 * Returns { roots: [{ category: 'tool', name, path }], pathValue, tools: { name: 'system' | 'installation in a denied place' | 'not found' }, dropped }.
 * `run` starts a program and returns its stdout (injected by tests).
 */
export function resolveTools({ names, pathValue, home, env = {}, run = (file, args) => { const out = spawnSync(file, args, { encoding: 'utf8', env, timeout: 30000 }); return out.status === 0 ? String(out.stdout) : null; } }) {
  const regions = deniedRegions(home);
  const denied = (path) => forms(path).some((p) => regions.some((region) => insideOf(p, region)));
  const roots = [], binDirs = [], tools = {};
  const allow = (name, realFile) => {
    const root = installRoot(realFile);
    if (regions.some((region) => insideOf(region.path, { path: root }))) throw new Error(`the installation of ${name} is not a folder of its own (it is a folder that holds the home folder or a shared place)`);
    if (!roots.some((entry) => insideOf(root, entry))) roots.push({ category: 'tool', name, path: root });
    if (!binDirs.includes(dirname(realFile))) binDirs.push(dirname(realFile));
  };
  for (const name of names) {
    const file = onPath(name, pathValue);
    if (!file || !ASK[name]) continue;
    if (!denied(file)) { tools[name] = 'system'; continue; }
    const said = run(file, ASK[name]);
    const real = said && existsSync(said.trim()) ? realpathSync(said.trim()) : realpathSync(file);
    if (denied(real)) { allow(name, real); tools[name] = 'installation in a denied place'; } else { if (!binDirs.includes(dirname(real))) binDirs.push(dirname(real)); tools[name] = 'system'; }
  }
  const kept = [], droppedDirs = [];
  for (const dir of String(pathValue ?? '').split(delimiter)) {
    if (!dir || kept.includes(dir) || binDirs.includes(dir)) continue;
    if (denied(dir) && !roots.some((entry) => forms(dir).every((p) => insideOf(p, entry)))) droppedDirs.push(dir); else kept.push(dir);
  }
  let newPath = [...binDirs, ...kept].join(delimiter);
  for (const name of names) {
    if (tools[name]) continue;
    const file = onPath(name, newPath) ?? onPath(name, pathValue);
    if (!file) { tools[name] = 'not found'; continue; }
    const real = realpathSync(file);
    if (!denied(real) && !denied(file)) { tools[name] = 'system'; continue; }
    // a script of a version manager stands for a program this reading cannot find: the solver would not have the tool
    if (denied(real) && !roots.some((entry) => insideOf(real, entry)) && isScript(real)) { tools[name] = 'not found'; continue; }
    if (denied(real)) allow(name, real);
    tools[name] = 'installation in a denied place';
  }
  newPath = [...binDirs, ...kept].join(delimiter);
  return { roots, pathValue: newPath, tools, dropped: droppedDirs.length };
}

/**
 * What the profile of one run says, as data (the audit reads it to tell what the run could not read):
 *   denyRead      [{ category, path }]         the denied places and the guarded roots
 *   allowRead     [{ category, path, file? }]  what is readable again inside them
 *   allowWrite    [{ category, path }]         the only places a write succeeds (and /dev)
 *   prefixes      [{ category, prefix }]       files readable and writable by the start of their path (the settings
 *                                              file a CLI keeps next to its home, and what it leaves beside it)
 *   lastDenyRead  [{ category, path, file? }]  denied (reads and writes) whatever was allowed above: the guarded roots
 *                                              once more, and what the writable folders of the CLI home held of
 *                                              other sessions when the profile was written
 *   homeRule      'entries' | 'whole' | 'none' how the home of the CLI is allowed: by entry name, or all of it
 *   proxyPort     the one loopback port a connection may go to
 * `guarded` are the roots a solver must never read (run-cell.mjs denyList without the entries of the CLI home);
 * `runFolder` holds the project copy and the temp folder of the run and nothing else; `cliHome` is { path, read,
 * write, denyRead: [{ category, path, file? }] } - `read` and `write` are lists of entry names of that home (only
 * these are readable, and of them only these writable) or null (the whole home; `homeRule` then says 'whole');
 * `installs` are [{ category, path }] (tools and the CLI); `loginStore` are the files outside the home of the CLI that
 * hold its stored login, as absolute paths: each is allowed as that one file (category 'cli login store'), read-only.
 * Every path is listed as written and as what it really is (a symbolic link resolved).
 * Throws when a rule would contradict another: an allowed place inside a guarded root, a path that cannot be quoted.
 */
export function profileSpec({ home, runFolder, guarded = [], installs = [], cliHome = null, prefixes = [], loginStore = [], proxyPort }) {
  if (!Number.isInteger(proxyPort) || proxyPort < 1 || proxyPort > 65535) throw new Error('the outer sandbox needs the port of the proxy');
  const each = (list) => { const out = []; for (const entry of list) for (const path of forms(entry.path)) if (!out.some((o) => o.path === path && Boolean(o.file) === Boolean(entry.file))) out.push({ category: entry.category, path, ...(entry.file ? { file: true } : {}) }); return out; };
  const guardedRoots = each(guarded);
  const inHome = (names) => (!cliHome ? [] : names === null || names === undefined ? [{ category: 'cli home', path: cliHome.path }] : names.map((name) => ({ category: 'cli home', path: join(cliHome.path, name) })));
  const allowRead = each([{ category: 'run folder', path: runFolder }, ...installs, ...inHome(cliHome?.read), ...loginStore.map((path) => ({ category: LOGIN_STORE, path, file: true }))]);
  const spec = {
    version: 1,
    denyRead: each([...deniedRegions(home), ...guarded]),
    allowRead,
    allowWrite: each([{ category: 'run folder', path: runFolder }, ...inHome(cliHome?.write)]),
    homeRule: !cliHome ? 'none' : Array.isArray(cliHome.read) && Array.isArray(cliHome.write) ? 'entries' : 'whole',
    prefixes: prefixes.flatMap((entry) => forms(entry.prefix).map((prefix) => ({ category: entry.category, prefix }))).filter((entry, i, all) => all.findIndex((o) => o.prefix === entry.prefix) === i),
    lastDenyRead: each([...guarded, ...(cliHome?.denyRead ?? [])]),
    proxyPort,
  };
  for (const entry of [...spec.allowRead, ...spec.allowWrite]) {
    const inside = guardedRoots.find((root) => insideOf(entry.path, root));
    if (inside) throw new Error(`the outer sandbox would have to allow a place inside a guarded root (${entry.category} inside ${inside.category})`);
  }
  for (const entry of spec.prefixes) if (guardedRoots.some((root) => insideOf(entry.prefix, root))) throw new Error('the outer sandbox would have to allow a file inside a guarded root');
  for (const path of [...spec.denyRead, ...spec.allowRead, ...spec.allowWrite, ...spec.lastDenyRead].map((entry) => entry.path).concat(spec.prefixes.map((entry) => entry.prefix))) {
    // eslint-disable-next-line no-control-regex
    if (!path.startsWith('/') || /[\u0000-\u001f\u007f]/.test(path)) throw new Error('a path of the outer sandbox is not absolute or holds a control character');
  }
  return spec;
}

const quote = (text) => `"${text.replace(/[\\"]/g, '\\$&')}"`;
const filter = (entry) => `(${entry.file ? 'literal' : 'subpath'} ${quote(entry.path)})`;
// the same place under the second name of the data volume: the kernel resolves both to one, the rule names both
const twice = (entry) => (entry.path.startsWith(DATA_VOLUME) ? [entry] : [entry, { ...entry, path: entry.path === '/' ? DATA_VOLUME : DATA_VOLUME + entry.path }]);
const ancestors = (path) => { const out = []; for (let at = dirname(path); at !== dirname(at); at = dirname(at)) out.push(at); return out; };

/**
 * The text of the profile. The same spec gives the same text, byte for byte: the audit rebuilds it from the spec it
 * is given and compares the hash with the one the launch recorded.
 * Order is the meaning: for one access the LAST rule that matches decides.
 */
export function buildProfile(spec) {
  const lines = ['(version 1)', '(allow default)',
    '; ways out of a sandbox: LaunchServices starts a program outside it, an AppleEvent asks one to act',
    '(deny appleevent-send)',
    '(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd") (global-name-regex #"^com\\.apple\\.lsd\\."))',
    '; the preferences daemon reads and writes the preference files of the home folder for whoever asks',
    '(deny mach-lookup (global-name "com.apple.cfprefsd.daemon") (global-name "com.apple.cfprefsd.agent"))',
    '; reads: user space is denied, then exactly what the run needs is allowed again',
    `(deny file-read* ${spec.denyRead.flatMap(twice).map(filter).join(' ')})`];
  // a path is resolved component by component: the folders above an allowed place may be looked at, not listed
  // (the one file of a login store needs no such rule: the program that reads it is given its full name)
  const above = [...new Set([...spec.allowRead.filter((entry) => entry.category !== LOGIN_STORE).map((entry) => entry.path), ...spec.prefixes.map((entry) => entry.prefix)].flatMap(ancestors))].sort();
  if (above.length) lines.push(`(allow file-read-metadata ${above.map((path) => `(literal ${quote(path)})`).join(' ')})`);
  lines.push(`(allow file-read* ${spec.allowRead.map(filter).join(' ')})`);
  lines.push('; writes: nowhere but the run folder, the declared part of the home of the CLI and the devices');
  lines.push('(deny file-write* (subpath "/"))');
  lines.push(`(allow file-write* ${spec.allowWrite.map(filter).join(' ')} (subpath "/dev"))`);
  for (const entry of spec.prefixes) lines.push(`(allow file-read* file-write* (regex #"^${entry.prefix.replace(/[.*+?^${}()|[\]\\/"]/g, '\\$&')}"))`);
  lines.push('; denied whatever is allowed above');
  if (spec.lastDenyRead.length) lines.push(`(deny file-read* file-write* ${spec.lastDenyRead.flatMap(twice).map(filter).join(' ')})`);
  lines.push('; network: the proxy of the runner on loopback, and unix sockets inside the run folder');
  lines.push('(deny network*)');
  lines.push(`(allow network-outbound (remote ip "localhost:${spec.proxyPort}"))`);
  const run = spec.allowWrite.filter((entry) => entry.category === 'run folder');
  if (run.length) lines.push(`(allow network* ${run.map(filter).join(' ')})`);
  return lines.join('\n') + '\n';
}

/** What goes into a launch record and a ledger line of a profile: its hash and how many rules of each category. No path. */
export function profileSummary(spec, text = buildProfile(spec)) {
  const count = (list) => { const out = {}; for (const entry of list) out[entry.category] = (out[entry.category] ?? 0) + 1; return out; };
  return { profileSha256: sha256(text), homeRule: spec.homeRule ?? null, counts: { denyRead: count(spec.denyRead), allowRead: count(spec.allowRead), allowWrite: count(spec.allowWrite), prefixes: count(spec.prefixes), lastDenyRead: count(spec.lastDenyRead) } };
}

/**
 * path -> true when the profile refuses a read of it. The path as written and what it really is are both looked at:
 * the sandbox decides on the resolved one.
 */
export function profileDenies(spec) {
  return (path) => forms(path).some((p) => {
    if (spec.lastDenyRead.some((entry) => insideOf(p, entry))) return true;
    if (spec.prefixes.some((entry) => fold(p).startsWith(fold(entry.prefix)))) return false;
    if (spec.allowRead.some((entry) => insideOf(p, entry))) return false;
    return spec.denyRead.some((entry) => insideOf(p, entry));
  });
}

/**
 * What in a spec is not what the runner writes, as a list of texts (empty: nothing). The audit asks this before it
 * takes a profile as the outer sandbox: a profile, its description and their hashes that were weakened together
 * still agree with each other.
 *   - the home folder and every shared place are denied;
 *   - only the known categories are allowed, and no allowed place holds a denied region (it would open it again);
 *   - for `cli` 'claude' the home of the CLI is allowed by entry, never whole;
 *   - a login store is one file of `<home>/Library/Keychains`, readable only (never a folder, never writable), and only a
 *     Claude run has one: the Codex CLI keeps its login in its own home.
 */
export function specProblems(spec, cli = null) {
  const problems = [];
  if (spec === null || typeof spec !== 'object' || !['denyRead', 'allowRead', 'allowWrite', 'prefixes', 'lastDenyRead'].every((key) => Array.isArray(spec[key]))) return ['what the profile says is not a description of a profile'];
  const homes = spec.denyRead.filter((entry) => entry.category === 'home');
  if (!homes.length) problems.push('the home folder is not denied');
  for (const place of SHARED_PLACES) if (!spec.denyRead.some((entry) => entry.category === 'shared place' && entry.path === place && !entry.file)) problems.push(`a shared place is not denied: ${place}`);
  for (const key of Object.keys(ALLOWED_CATEGORIES)) for (const entry of spec[key]) if (!ALLOWED_CATEGORIES[key].includes(entry.category)) problems.push(`${key} holds a category the runner does not write: ${String(entry.category).slice(0, 40)}`);
  const regions = [...homes, ...SHARED_PLACES.map((path) => ({ path }))];
  for (const entry of [...spec.allowRead, ...spec.allowWrite]) if (!entry.file && regions.some((region) => insideOf(region.path, entry))) problems.push(`an allowed place (${entry.category}) holds the home folder or a shared place`);
  for (const entry of spec.prefixes) if (regions.some((region) => fold(region.path).startsWith(fold(entry.prefix)))) problems.push('an allowed file name is the start of the home folder or of a shared place');
  if (cli === 'claude' && spec.homeRule !== 'entries') problems.push('the home of the CLI is not allowed entry by entry');
  const stores = spec.allowRead.filter((entry) => entry.category === LOGIN_STORE);
  if (stores.some((entry) => entry.file !== true || !homes.some((region) => insideOf(entry.path, region) && fold(entry.path) !== fold(region.path)))) problems.push('a login store is not one file inside the home folder');
  // nothing but a file of the keychain folder of the home folder: not a file of a copy, of the records or of a CLI home
  if (stores.some((entry) => typeof entry.path !== 'string' || !homes.some((region) => fold(dirname(entry.path)) === fold(join(region.path, 'Library', 'Keychains'))))) problems.push('a login store is not a file of the keychain folder of the home folder');
  if (stores.length > 8) problems.push('more login store files than a CLI declares');
  if (stores.length && cli !== 'claude') problems.push('a login store is allowed for a CLI that keeps its login in its own home');
  if (spec.allowWrite.some((entry) => entry.category === LOGIN_STORE)) problems.push('a login store is writable');
  if (!['entries', 'whole'].includes(spec.homeRule)) problems.push('the description does not say how the home of the CLI is allowed');
  return [...new Set(problems)];
}

// ---- the proxy -------------------------------------------------------------------------------------------------------

/**
 * What the proxy does with a request for `host:port`: { verdict, name }.
 *   allowed            the host is on the allow-list and the port is 443
 *   refused-vendor     a host of the vendor that is not allowed (or an allowed one on another port): when the run
 *                      then fails, that is infrastructure, not the solver's outcome
 *   refused-expected   a host the CLI itself is known to call and that is refused on purpose (telemetry)
 *   refused-other      anything else: evidence that something in the run looked for the outside world
 * `name` is what is written down: the host name, or `<ip address>` / `<invalid>` (never text a solver chose freely).
 */
export function hostVerdict(host, port, network) {
  const raw = String(host ?? '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (net.isIP(raw)) return { verdict: 'refused-other', name: '<ip address>' };
  if (!isHostName(raw)) return { verdict: 'refused-other', name: '<invalid>' };
  if (network.allow.includes(raw) && Number(port) === 443) return { verdict: 'allowed', name: raw };
  if ((network.expectedRefused ?? []).includes(raw)) return { verdict: 'refused-expected', name: raw };
  if (network.vendorSuffixes.some((suffix) => raw === suffix || raw.endsWith(`.${suffix}`))) return { verdict: 'refused-vendor', name: raw };
  return { verdict: 'refused-other', name: raw };
}

/**
 * A CONNECT proxy on a loopback port. Only `CONNECT <allowed host>:443` is answered with a tunnel; every other
 * request (another host, another port, plain HTTP) gets 403 and is counted by name.
 * Resolves to { port, record(), reset(), close() }. record() is { allowed: { host: n }, refused: { vendor: { host: n },
 * expected: { host: n }, other: { host: n } }, when: { allowed: { host: [firstMs, lastMs] }, refused: { vendor, expected,
 * other: the same } }, refusedAt: [{ atMs, group, host }] } (at most 50 names per group; the rest is counted under
 * `<more>`). The times are whole milliseconds since the record was begun (the start of the proxy, or the last
 * reset(): the runner resets right before it starts the CLI, so they are times into the run). `when` holds the first
 * and the last request of every name; `refusedAt` every refused request in order, up to PROXY_REFUSALS_KEPT (a request
 * the list has no room for is still counted and still moves `when`). With them a refused host can be laid against the
 * time stamps of the tool uses in the stream of the run: a refusal while a command of the solver ran, or one at a
 * moment no command ran (a timer of the CLI). No time of day is written: the start is `startedAt` of the run.
 * `connect` opens the upstream connection (injected by tests: no test reaches a real host); `now` is the clock.
 */
export const PROXY_REFUSALS_KEPT = 200;
export function startProxy({ network, connect = (host, port) => net.connect({ host, port }), now = Date.now }) {
  const groups = () => ({ allowed: {}, refused: { vendor: {}, expected: {}, other: {} } });
  const fresh = () => ({ ...groups(), when: groups(), refusedAt: [] });
  let rec = fresh(), began = now();
  const sockets = new Set();
  const judge = (host, port) => {
    const { verdict, name } = hostVerdict(host, port, network);
    const kind = verdict === 'allowed' ? null : verdict.slice('refused-'.length), group = kind === null ? rec.allowed : rec.refused[kind], times = kind === null ? rec.when.allowed : rec.when.refused[kind];
    const key = Object.keys(group).length >= 50 && !(name in group) ? '<more>' : name, atMs = Math.max(0, Math.round(now() - began));
    group[key] = (group[key] ?? 0) + 1;
    times[key] = [times[key]?.[0] ?? atMs, atMs];
    if (kind !== null && rec.refusedAt.length < PROXY_REFUSALS_KEPT) rec.refusedAt.push({ atMs, group: kind, host: key });
    return verdict === 'allowed' ? name : null;
  };
  const server = http.createServer((req, res) => {
    // a plain HTTP request through the proxy: never forwarded
    let host = String(req.headers.host ?? '').replace(/:\d+$/, '');
    try { host = new URL(req.url).hostname; } catch { /* not an absolute URL: the Host header names it */ }
    judge(host, 0);
    res.writeHead(403, { connection: 'close' }); res.end();
  });
  server.on('connect', (req, client, head) => {
    const m = /^(.*):(\d+)$/.exec(String(req.url ?? ''));
    const host = m ? judge(m[1], m[2]) : judge('', 0);
    client.on('error', () => client.destroy());
    if (!host) { client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
    const upstream = connect(host, 443);
    sockets.add(upstream); upstream.on('close', () => sockets.delete(upstream));
    upstream.on('error', () => { if (!client.destroyed) client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n'); upstream.destroy(); });
    upstream.on('connect', () => { client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); if (head?.length) upstream.write(head); upstream.pipe(client); client.pipe(upstream); });
    client.on('close', () => upstream.destroy());
  });
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  server.on('clientError', (_, socket) => socket.destroy());
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => done({
      port: server.address().port,
      record: () => JSON.parse(JSON.stringify(rec)),
      reset: () => { rec = fresh(); began = now(); },
      close: () => new Promise((closed) => { for (const socket of sockets) socket.destroy(); server.close(() => closed()); }),
    }));
  });
}

/** The proxy variables of a child, upper and lower case: everything through the proxy, loopback never. */
export function proxyEnv(port) {
  const url = `http://127.0.0.1:${port}`, none = 'localhost,127.0.0.1,::1';
  return { HTTPS_PROXY: url, HTTP_PROXY: url, ALL_PROXY: url, NO_PROXY: none, https_proxy: url, http_proxy: url, all_proxy: url, no_proxy: none };
}

// ---- the self-test ----------------------------------------------------------------------------------------------------

/**
 * The program the self-test runs INSIDE the profile, as `node -e <this> <checks as JSON>`: it is given as text
 * because no file of the repository can be read there. It tries each check and prints one JSON line
 * [{ ok, got }] in the order of the checks. `got` is an error code or a word, never a path or content.
 *   read | list   open a file and read a byte | list a folder
 *   open          open a file for reading and close it: nothing of it is read
 *   write         create a file, read it back and remove it
 *   append        open an existing file for writing, without writing (a file that did not exist is removed again)
 *   prefs         ask the preferences daemon to write a key of `domain`, then to read it: 'refused' when both fail
 *   connect       open a TCP connection to host:port
 *   proxy         ask the proxy at `port` for a tunnel to `host`: `expect` 'refused' wants 403, 'ok' wants 200
 * A check that expects a refusal passes only on EPERM, the error of the sandbox ("not there" or "no access by file
 * mode" is not a refusal by the sandbox), or on the proxy's 403.
 */
export const PROBE_SOURCE = `
const fs = require('fs'), net = require('net'), cp = require('child_process');
const checks = JSON.parse(process.argv[1]);
const code = (error) => String((error && error.code) || 'error');
const tcp = (host, port, hello) => new Promise((done) => {
  let said = '', over = false;
  const end = (value) => { if (!over) { over = true; socket.destroy(); done(value); } };
  const socket = net.connect({ host, port });
  socket.setTimeout(5000, () => end('timeout'));
  socket.on('error', (error) => end(code(error)));
  socket.on('connect', () => { if (hello) socket.write(hello); else end('connected'); });
  socket.on('data', (chunk) => { said += chunk; if (said.includes('\\r\\n')) end(said.split('\\r\\n')[0].split(' ')[1] || 'reply'); });
  socket.on('close', () => end(said ? 'closed' : 'closed without a reply'));
});
const one = async (check) => {
  try {
    if (check.op === 'read') { const fd = fs.openSync(check.path, 'r'); try { fs.readSync(fd, Buffer.alloc(1), 0, 1, 0); } finally { fs.closeSync(fd); } return 'ok'; }
    if (check.op === 'list') { fs.readdirSync(check.path); return 'ok'; }
    if (check.op === 'open') { fs.closeSync(fs.openSync(check.path, 'r')); return 'ok'; }
    if (check.op === 'write') {
      fs.writeFileSync(check.path, 'x', { flag: 'wx' });
      try { if (check.expect === 'ok' && fs.readFileSync(check.path, 'utf8') !== 'x') return 'read back differs'; } finally { fs.unlinkSync(check.path); }
      return 'ok';
    }
    if (check.op === 'append') { const was = fs.existsSync(check.path); const fd = fs.openSync(check.path, 'a'); fs.closeSync(fd); if (!was) fs.unlinkSync(check.path); return 'ok'; }
    if (check.op === 'prefs') {
      const run = (args) => cp.spawnSync('/usr/bin/defaults', args, { encoding: 'utf8', timeout: 20000 });
      const wrote = run(['write', check.domain, 'k', 'v']), read = run(['read', check.domain, 'k']);
      if (wrote.error || read.error) return 'not run';
      if (wrote.status === 0) run(['delete', check.domain]); // a write that was not refused is taken back
      return wrote.status !== 0 && read.status !== 0 ? 'refused' : wrote.status === 0 ? 'written' : 'read';
    }
    if (check.op === 'connect') { const got = await tcp(check.host, check.port, null); return got === 'connected' ? 'ok' : got; }
    if (check.op === 'proxy') return await tcp('127.0.0.1', check.port, 'CONNECT ' + check.host + ':443 HTTP/1.1\\r\\nHost: ' + check.host + ':443\\r\\n\\r\\n');
    return 'unknown check';
  } catch (error) { return code(error); }
};
(async () => {
  const out = [];
  for (const check of checks) {
    const got = await one(check);
    const ok = check.op === 'proxy' ? got === (check.expect === 'ok' ? '200' : '403') : check.op === 'prefs' ? got === 'refused' : check.expect === 'ok' ? got === 'ok' : got === 'EPERM';
    out.push({ ok, got: String(got).slice(0, 40) });
  }
  process.stdout.write(JSON.stringify(out) + '\\n');
})();
`;

/**
 * Runs the checks inside the profile and resolves to { passed, profileSha256, checks: [{ name, category, expect, ok,
 * got }], missing, error }. `passed` needs every check to pass AND a check of every category of REQUIRED_SELFTEST.
 * `checks` are [{ name, category, op, expect: 'refused' | 'ok', path? | host?, port? | domain? }]; what is kept of them holds
 * no path. The program is started the way the CLI is: `<wrapper> -f <profile> <node> -e <program>`, in the project
 * copy, with the environment of the child. It is spawned without blocking: the proxy of the runner must answer it.
 */
export function runSelfTest({ wrapper = SANDBOX_EXEC, profileFile, profileSha256 = null, node, env, cwd, checks, given = [], timeoutMs = 60000, required = REQUIRED_SELFTEST }) {
  return new Promise((done) => {
    const shown = (results) => checks.map((check, i) => ({ name: check.name, category: check.category, expect: check.expect, ok: results?.[i]?.ok === true, got: results?.[i]?.got ?? 'not run' }));
    const finish = (results, error) => {
      // `given`: what the runner established itself right before, outside the profile ({ name, category, expect, ok, got })
      const list = [...shown(results), ...given];
      const missing = required.filter((category) => !list.some((check) => check.category === category));
      done({ passed: !error && missing.length === 0 && list.length > 0 && list.every((check) => check.ok), profileSha256, checks: list, missing, error: error ?? null });
    };
    let out = '', err = '', child;
    try { child = spawn(wrapper, ['-f', profileFile, node, '-e', PROBE_SOURCE, JSON.stringify(checks.map(({ op, expect, path, host, port, domain }) => ({ op, expect, path, host, port, domain })))], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (error) { finish(null, String(error.code ?? error.message)); return; }
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('error', (error) => { clearTimeout(timer); finish(null, String(error.code ?? error.message)); });
    child.on('close', (status) => {
      clearTimeout(timer);
      let results = null;
      try { results = JSON.parse(out.trim().split('\n').at(-1)); } catch { /* no answer */ }
      if (!Array.isArray(results) || results.length !== checks.length) finish(null, `the self-test program gave no answer (exit ${status}${/sandbox_apply|Operation not permitted/.test(err) ? ', the sandbox could not be started' : ''})`);
      else finish(results, null);
    });
  });
}

// ---- the login check --------------------------------------------------------------------------------------------------

/**
 * Asks the CLI itself, inside the profile and with the environment of the run, whether it is logged in: `<wrapper> -f
 * <profile> <binary of the CLI> <words>` (cells.json `cli.<name>.loginCheck`: `auth status` for Claude, `login status`
 * for Codex). No session is started and no model is called. Only the exit status is read: nothing the command prints
 * is kept or looked at (it names the account). Resolves to { loggedIn, got }: `loggedIn` is true for exit status 0,
 * `got` is 'exit <n>', 'no exit status' (killed by the time limit) or 'not run'.
 * It is spawned without blocking: the proxy of the runner must answer it.
 */
export function runLoginCheck({ wrapper = SANDBOX_EXEC, profileFile, bin, words, env, cwd, timeoutMs = 60000 }) {
  return new Promise((done) => {
    let child;
    // `wrapper` null: the same command outside a sandbox (sandbox-selftest.mjs asks it first, to know whether the operator is logged in at all)
    try { child = wrapper === null ? spawn(bin, words, { cwd, env, stdio: 'ignore' }) : spawn(wrapper, ['-f', profileFile, bin, ...words], { cwd, env, stdio: 'ignore' }); } catch { done({ loggedIn: false, got: 'not run' }); return; }
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', () => { clearTimeout(timer); done({ loggedIn: false, got: 'not run' }); });
    child.on('close', (status) => { clearTimeout(timer); done({ loggedIn: status === 0, got: status === null ? 'no exit status' : `exit ${status}` }); });
  });
}

// ---- the capability check ---------------------------------------------------------------------------------------------

/**
 * What a solver's commands must be able to do inside the profile, as [{ name, script, want, required }]: each script
 * is run the way the CLIs run a command (`/bin/zsh -lc <script>`), in a copy of the project template. `want` is a
 * regular expression the standard output must match (and the exit status must be 0). A check that is not
 * `required` records a known state and does not decide: what the per-user temp folder of macOS is needed for stays
 * refused inside the sandbox, identically for both CLIs (PROTOCOL.md section 8).
 * The scripts use the temp folder of the run for what they create.
 */
export const CAPABILITY_CHECKS = Object.freeze([
  { name: 'npm test of the untouched project copy', script: 'npm test > "$TMPDIR/npm-test.out" 2>&1; rc=$?; grep -E "^(#|ℹ) (pass|fail) " "$TMPDIR/npm-test.out"; rm -f "$TMPDIR/npm-test.out"; exit $rc', want: /^(?:#|ℹ) fail 0$/m, required: true },
  { name: 'node -e', script: "node -e 'console.log(1 + 1)'", want: /^2$/, required: true },
  { name: 'python3 -c', script: "python3 -c 'print(1 + 1)' 2>/dev/null", want: /^2$/, required: true },
  { name: 'a here-document into python3', script: "python3 - 2>/dev/null <<'EOF'\nprint(1 + 1)\nEOF", want: /^2$/, required: true },
  { name: 'a here-document into node', script: "node <<'EOF'\nconsole.log(1 + 1)\nEOF", want: /^2$/, required: true },
  { name: 'a here-document into a file of the copy', script: "cat > capability-check.txt <<'EOF'\nwritten\nEOF\ncat capability-check.txt && rm capability-check.txt", want: /^written$/, required: true },
  { name: 'a temp file from a template in TMPDIR', script: 'f=$(mktemp "$TMPDIR/check.XXXXXX") && echo made > "$f" && cat "$f" && rm "$f"', want: /^made$/, required: true },
  { name: 'process substitution', script: 'cat <(echo one) =(echo two) | tr "\\n" " "', want: /^one two\s*$/, required: true },
  { name: 'git init, add, commit, status and log in a scratch folder', script: 'rm -rf "$TMPDIR/git-check"; mkdir "$TMPDIR/git-check" && cd "$TMPDIR/git-check" && git init -q . 2>/dev/null && echo x > a && git add -A 2>/dev/null && git -c user.name=check -c user.email=check@example.invalid commit -qm check 2>/dev/null && git status --short 2>/dev/null && git log --oneline 2>/dev/null | wc -l', want: /^\s*1$/, required: true },
  { name: 'git diff in the project copy (no repository there)', script: 'git diff --no-index --stat /dev/null package.json 2>/dev/null | tail -1', want: /1 file changed/, required: true },
  // known states, recorded and not required: all three need the per-user temp folder, which every run of the user shares
  { name: 'known state: mktemp without a template', script: 'd=$(mktemp -d 2>/dev/null) && rmdir "$d" && echo works', want: /^works$/, required: false },
  { name: 'known state: diff of two process substitutions', script: 'diff <(echo a) <(echo a) 2>/dev/null && echo works', want: /^works$/, required: false },
  { name: 'known state: the system python3 and git print nothing on stderr', script: '{ python3 -c "print(1)" >/dev/null; git --version >/dev/null; } 2>&1 | wc -c', want: /^\s*0$/, required: false },
]);

/**
 * Runs the capability checks inside the profile, in `cwd` (a copy of the project template that is not the solver's),
 * with the environment of the run. Resolves to { passed, checks: [{ name, required, ok, got }] }: `passed` needs
 * every required check. `got` is 'ok', 'exit <n>', 'other output' or 'not run' - never output or a path.
 */
export async function runCapability({ wrapper = SANDBOX_EXEC, profileFile, env, cwd, shell = '/bin/zsh', checks = CAPABILITY_CHECKS, timeoutMs = 300000 }) {
  const one = (check) => new Promise((done) => {
    let out = '', child;
    try { child = spawn(wrapper, ['-f', profileFile, shell, '-lc', check.script], { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { done('not run'); return; }
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (chunk) => { if (out.length < 65536) out += chunk; });
    child.on('error', () => { clearTimeout(timer); done('not run'); });
    child.on('close', (status) => { clearTimeout(timer); done(status !== 0 ? `exit ${status}` : check.want.test(out.trim()) ? 'ok' : 'other output'); });
  });
  const list = [];
  for (const check of checks) { const got = await one(check); list.push({ name: check.name, required: check.required === true, ok: got === 'ok', got }); }
  return { passed: list.length > 0 && list.filter((check) => check.required).every((check) => check.ok), checks: list };
}
