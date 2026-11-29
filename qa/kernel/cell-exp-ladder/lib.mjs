// Shared pieces of the cell experiment (PROTOCOL.md): versions, the model and cell list, the task set (the dev tasks
// of task set 2, or a private set outside the repository), the prompt, where a run lives on disk, the environment a
// CLI is started with, the ledger, and the price arithmetic. Offline, no dependencies.
// Nothing here reads a key, an auth file or the held-out task files of task set 2. The candidate records of task
// set 2 (one per task, the held-out tasks included) are hashed as bytes for the fingerprint and never parsed here.
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const here = dirname(fileURLToPath(import.meta.url));
export const TASKSET = join(here, '..', 'taskset-2');
export const EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']); // 'ultra' added in this copy only (cell-exp-ladder)
/** Every status a ledger line can have. Only the COUNTED ones enter a table of results. */
export const STATUSES = Object.freeze(['passed', 'failed', 'misconfigured', 'contaminated', 'needs-review', 'infrastructure-failure', 'timeout']);
export const COUNTED = Object.freeze(['passed', 'failed', 'timeout']);
/** The thresholds of the reading rules R2 and R3 (PROTOCOL.md section 6). Part of the benchmark fingerprint. */
export const READING_RULES = Object.freeze({ costRatio: 1.2, costRatioFraction: Object.freeze([6, 5]), passDifferencePerReplicate: 1 });
/** Rules whose verdict reads the cost ratio. A pair judged by one of them must stay inside one CLI (PROTOCOL.md section 1). */
export const COST_RULES = Object.freeze(['higherEffortWorthIt', 'cheaperAndNotWorse', 'notWorseAndCostBelow']);
export const LEDGER_FILE = 'ledger.jsonl';
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
export const round6 = (n) => (n === null || n === undefined ? null : Math.round(n * 1e6) / 1e6);

const VERSION = readJson(join(here, 'version.json'));
/** Changes when the tasks, the prompt, the checker, the compaction condition, the isolation of a run or the reading rules change. */
export const BENCHMARK_VERSION = VERSION.benchmarkVersion;
/** Changes when the tools change in a way that does not change what is measured. */
export const HARNESS_VERSION = VERSION.harnessVersion;
/** The fingerprint version.json records for BENCHMARK_VERSION. A test and the runner compare it with the computed one. */
export const RECORDED_FINGERPRINT = VERSION.benchmarkFingerprint;

/** `--name value` and bare `--flag` arguments. `flags` lists the names that take no value. */
export function parseArgs(argv, flags = []) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`);
    const name = arg.slice(2);
    if (flags.includes(name)) { out[name] = true; continue; }
    if (i + 1 >= argv.length) throw new Error(`--${name} needs a value`);
    out[name] = argv[++i];
  }
  return out;
}

/** Rows of a JSONL text. A line that is not JSON (a cut-off last line, a stray log line) is counted, not dropped silently. */
export function parseJsonl(text) {
  const rows = []; let badLines = 0;
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    try { const row = JSON.parse(line); if (row !== null && typeof row === 'object') rows.push(row); else badLines += 1; } catch { badLines += 1; }
  }
  return { rows, badLines };
}

/**
 * What the `cli` block of cells.json may hold. Nothing else is ever turned into a command line (PROTOCOL.md section 4.1).
 * There are two shapes, and they do not mix:
 *   with `cli.outer`     the whole CLI runs inside the outer sandbox of the runner (outer-sandbox.mjs). The sandbox of
 *                        the CLI itself is then off, because macOS sandboxes cannot be nested: `cli.claude.bash` is
 *                        "outer-sandbox" and `cli.codex.sandbox` is "danger-full-access", and each CLI declares the
 *                        hosts its proxy lets through (`network`).
 *   without `cli.outer`  each CLI runs in its own sandbox: `cli.claude.bash` is "sandbox", `cli.codex.sandbox` one of
 *                        `sandboxes`. The values of the other shape are refused.
 */
export const SAFE_CLI = Object.freeze({ permissionModes: Object.freeze(['acceptEdits', 'dontAsk', 'plan', 'manual']), sandboxes: Object.freeze(['read-only', 'workspace-write']),
  sessions: Object.freeze(['persisted', 'ephemeral']), outerKinds: Object.freeze(['sandbox-exec']) });
/**
 * How many texts shaped like a credential `text` holds: an API key of a vendor (`sk-...`), a signed token in three
 * dotted parts (`eyJ....`), a token of a code host, a value under a key named like a token. A count only: the texts
 * themselves are never returned. Shapes, not proof - what a tool of a run printed is kept in its records as it is,
 * and a count above zero says that a person looks before anything of those records is passed on.
 */
const CREDENTIAL_SHAPES = /\bsk-(?:ant-)?[A-Za-z0-9_-]{24,}|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|\bgh[pousr]_[A-Za-z0-9]{30,}|(?:access|refresh|id|session)_?[Tt]oken\\?["']?\s*[:=]\s*\\?["'][A-Za-z0-9._~+/=-]{24,}/g;
export const credentialShaped = (text) => (String(text).match(CREDENTIAL_SHAPES) ?? []).length;
/** `text` with every such shape replaced by a placeholder. */
export const withoutCredentialShapes = (text) => String(text).replace(CREDENTIAL_SHAPES, '<credential-shaped text>');

/** A `-c` override or an argument that would switch permission checks, approvals or the sandbox. */
export const UNSAFE_ARGUMENT = /bypass|danger|full-access|full-read-access|sandbox_mode|sandbox_permissions|sandbox_workspace_write|approval_policy|approvals_reviewer|skip-permissions/i;

const HOST_NAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
/** True for a host name as the proxy of a run writes it down: lower case, letters, digits, dashes and dots. */
export const isHostName = (host) => typeof host === 'string' && HOST_NAME.test(host);
const isHostList = (list) => Array.isArray(list) && list.every((host) => isHostName(host) && host.includes('.'));
/**
 * Why a `network` block of the `cli` block cannot be used, or null. { allow, vendorSuffixes, expectedRefused }:
 * the hosts the proxy of a run lets through (port 443 only), the domains of the vendor (a refused host below one of
 * them is not evidence against a run), and hosts the CLI itself is known to call that stay refused on purpose.
 */
export function networkProblem(network) {
  if (network === null || typeof network !== 'object' || Array.isArray(network)) return 'is missing';
  if (!isHostList(network.allow) || network.allow.length === 0) return 'allow is a list of host names, at least one';
  if (!isHostList(network.vendorSuffixes) || network.vendorSuffixes.length === 0) return 'vendorSuffixes is a list of domain names, at least one';
  if (!isHostList(network.expectedRefused ?? [])) return 'expectedRefused is a list of host names';
  const vendor = (host) => network.vendorSuffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  if (!network.allow.every(vendor)) return 'every allowed host is a host of the vendor (vendorSuffixes)';
  if ((network.expectedRefused ?? []).some((host) => network.allow.includes(host))) return 'a host is both allowed and expected to be refused';
  return null;
}

/** A file of the keychain folder of the home folder, as cells.json names it: `Library/Keychains/login.keychain-db`. Nothing else is a login store. */
const LOGIN_STORE_PATH = /^Library\/Keychains\/[A-Za-z0-9][\w.-]*$/;
/** Sub-commands of the two CLIs that start a session or change the stored login: never a login check. */
const SESSION_WORDS = Object.freeze(['exec', 'review', 'resume', 'fork', 'apply', 'cloud', 'mcp', 'logout', 'setup', 'install', 'update', 'print', 'run', 'chat']);
const isLoginName = (name) => /^auth(?:\.|$)/.test(name);
/** Why the `cli` block would start a session without permission checks or outside every sandbox, or null. */
export function cliProblem(cli) {
  const c = cli?.claude, x = cli?.codex, o = cli?.outer;
  if (!c || !x) return 'cli needs a claude and a codex block';
  if (!Array.isArray(c.tools) || c.tools.length === 0 || c.tools.some((tool) => typeof tool !== 'string' || !/^[A-Za-z]+$/.test(tool))) return 'cli.claude.tools is a list of tool names';
  const entryNames = (list) => Array.isArray(list) && list.every((name) => typeof name === 'string' && /^[A-Za-z0-9.][\w.-]*$/.test(name) && !/^\.+$/.test(name));
  if (o !== undefined) {
    if (o === null || typeof o !== 'object' || !SAFE_CLI.outerKinds.includes(o.kind)) return `cli.outer.kind must be one of ${SAFE_CLI.outerKinds.join(', ')}`;
    if (!Array.isArray(o.tools) || !o.tools.includes('node') || o.tools.some((name) => typeof name !== 'string' || !/^[a-z][a-z0-9.+-]*$/.test(name))) return 'cli.outer.tools is a list of program names that holds node';
    if (c.bash !== 'outer-sandbox') return 'cli.claude.bash must be "outer-sandbox" together with cli.outer: the sandbox of the CLI cannot be started inside the outer one';
    if (x.sandbox !== 'danger-full-access') return 'cli.codex.sandbox must be "danger-full-access" together with cli.outer: the sandbox of the CLI cannot be started inside the outer one';
    for (const [name, block] of [['claude', c], ['codex', x]]) { const bad = networkProblem(block.network); if (bad) return `cli.${name}.network: ${bad}`; }
    // variables every process of a run is started with (git must not stop at the unreadable settings of the home folder)
    if (o.env !== undefined && (o.env === null || typeof o.env !== 'object' || Array.isArray(o.env) || Object.entries(o.env).some(([name, value]) => !/^[A-Z][A-Z0-9_]*$/.test(name) || typeof value !== 'string' || ENV_DROP.test(name) || /PROXY|^PATH$|^HOME$|^TMP|EFFORT|MODEL|ANTHROPIC|OPENAI|CLAUDE|CODEX/.test(name)))) return 'cli.outer.env is a map of variable names to texts (never the proxy, PATH, HOME, a temp folder or a variable of a CLI)';
    // The home of the Claude CLI is an allow-list by name: `denyReadKeeps` is what a run may read of it, `homeWrites`
    // what it may write (what a headless session must write, never what a later session loads as instructions).
    if (!entryNames(c.homeWrites) || c.homeWrites.some((name) => !(c.denyReadKeeps ?? []).includes(name) || /^(?:settings|skills|plugins|commands|agents|hooks|CLAUDE\.md|projects)/.test(name))) return 'cli.claude.homeWrites is a list of entry names of the Claude home that are also in denyReadKeeps (never the settings, skills, plugins, commands, agents, hooks or CLAUDE.md)';
    // Entries of the Claude home a run may read and that must hold nothing when it starts: what the operator puts
    // there (mods) would be in every session, and the CLI asks before every edit while it cannot read all of it.
    if (c.homeMustBeEmpty !== undefined && (!entryNames(c.homeMustBeEmpty) || c.homeMustBeEmpty.some((name) => !(c.denyReadKeeps ?? []).includes(name) || c.homeWrites.includes(name)))) return 'cli.claude.homeMustBeEmpty is a list of entry names of the Claude home that are in denyReadKeeps and not in homeWrites';
    // The home of the Codex CLI holds, when a run starts, nothing but these entries (the login and what holds no
    // session); everything else a run leaves there is moved into its records when it ends.
    if (!entryNames(x.homeKeeps) || !x.homeKeeps.includes('auth.json') || x.homeKeeps.some((name) => /^(?:sessions|archived_sessions|history|log|tmp|shell_snapshots)/.test(name) || /sqlite/.test(name))) return 'cli.codex.homeKeeps is a list of entry names of the Codex home that holds auth.json (never the sessions, the history, a log or a database)';
    // What the switches of `extraConfig` keep the CLI from creating in its home (the cache of account plugins, the list
    // of account apps): never kept, and an entry of that name after a run is a warning that a switch did not hold.
    if (x.homeNotExpected !== undefined && (!entryNames(x.homeNotExpected) || x.homeNotExpected.some((name) => x.homeKeeps.includes(name) || isLoginName(name)))) return 'cli.codex.homeNotExpected is a list of entry names of the Codex home that are not in homeKeeps';
    // The one file outside the home of the CLI that holds its stored login (macOS: the login keychain), as a path below
    // the home folder. Readable inside the sandbox as that single file, never a folder (PROTOCOL.md section 8).
    for (const [name, block] of [['claude', c], ['codex', x]]) {
      if (block.loginStore !== undefined && (!Array.isArray(block.loginStore) || block.loginStore.length > 4 || block.loginStore.some((path) => typeof path !== 'string' || !LOGIN_STORE_PATH.test(path)))) return `cli.${name}.loginStore is a list of files of the keychain folder of the home folder, each as Library/Keychains/<file name>`;
      // The command of the CLI that says whether it is logged in, by its exit status: asked inside the profile before
      // a run is started. Plain words only: never an option, never a word that starts a session.
      if (!Array.isArray(block.loginCheck) || block.loginCheck.length < 2 || block.loginCheck.length > 3 || block.loginCheck.some((word) => typeof word !== 'string' || !/^[a-z]{2,20}$/.test(word) || SESSION_WORDS.includes(word)) || block.loginCheck.at(-1) !== 'status') return `cli.${name}.loginCheck is the sub-command of the CLI that reports its login by its exit status, as one to three plain words that end with "status" (never an option, never a command that starts a session or changes the login)`;
    }
  } else {
    if (c.bash !== 'sandbox') return 'cli.claude.bash must be "sandbox": Bash is never pre-approved outside a sandbox (or "outer-sandbox" together with cli.outer)';
    if (!SAFE_CLI.sandboxes.includes(x.sandbox)) return `cli.codex.sandbox must be one of ${SAFE_CLI.sandboxes.join(', ')} (or "danger-full-access" together with cli.outer)`;
  }
  if (c.restricted !== true) return 'cli.claude.restricted must be true';
  if (!SAFE_CLI.permissionModes.includes(c.permissionMode)) return `cli.claude.permissionMode must be one of ${SAFE_CLI.permissionModes.join(', ')}`;
  if (typeof c.settingSources !== 'string' || UNSAFE_ARGUMENT.test(c.settingSources)) return 'cli.claude.settingSources is a list of setting sources';
  if (c.denyReadKeeps !== undefined && (!Array.isArray(c.denyReadKeeps) || c.denyReadKeeps.some((name) => typeof name !== 'string' || !/^[A-Za-z0-9.][\w.-]*$/.test(name) || /^\.+$/.test(name) || name === 'projects'))) return 'cli.claude.denyReadKeeps is a list of entry names of the Claude home (never "projects")';
  if (x.approvalPolicy !== 'never') return 'cli.codex.approvalPolicy must be "never"';
  if (!SAFE_CLI.sessions.includes(x.session)) return `cli.codex.session must be one of ${SAFE_CLI.sessions.join(', ')}`;
  if (!Array.isArray(x.extraConfig ?? []) || (x.extraConfig ?? []).some((entry) => typeof entry !== 'string' || UNSAFE_ARGUMENT.test(entry))) return 'cli.codex.extraConfig must not hold an override of the sandbox, the approvals or the permissions';
  return null;
}

const PRICE_FIELDS = { claude: ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h'], codex: ['input', 'output', 'cachedInput', 'cacheWrite'] };
const priceNumber = (value) => value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
/** Why a price entry cannot be used by the price arithmetic of its CLI, or null. Every number is a number or an explicit null. */
export function priceProblem(entry, cli) {
  if (entry === null || typeof entry !== 'object') return 'is not an object';
  for (const field of PRICE_FIELDS[cli]) if (!priceNumber(entry[field])) return `${field} is neither a number nor null`;
  if (entry.tier === null) return null;
  if (typeof entry.tier !== 'object' || typeof entry.tier.above !== 'number' || !Number.isFinite(entry.tier.above) || entry.tier.multiplier === null || typeof entry.tier.multiplier !== 'object') return 'tier is null or { above, multiplier }';
  for (const field of PRICE_FIELDS[cli]) if (!priceNumber(entry.tier.multiplier[field])) return `tier.multiplier.${field} is neither a number nor null`;
  return null;
}

/**
 * cells.json, checked. Models are declared once, under `models`; the cells are derived from their `efforts`
 * (`cells.cells`: [{ id: <model key>-<effort>, model, effort, stage }], ordered by stage, then by model).
 * A list that contradicts itself must stop every tool before a run is started.
 */
export function loadCells(file = join(here, 'cells.json'), pricesFile = join(dirname(file), 'prices.json')) {
  const cells = readJson(file);
  const fail = (text) => { throw new Error(`cells.json: ${text}`); };
  const sized = Object.values(cells.sizes).flat();
  if ([...sized].sort().join() !== [...cells.tasks].sort().join()) fail('sizes do not partition tasks');
  if (!cells.tasks.includes(cells.smokeTask)) fail('smokeTask is not a task');
  if (cells.cells !== undefined) fail('cells are derived from models[].efforts and must not be listed');
  const unsafe = cliProblem(cells.cli);
  if (unsafe) fail(unsafe);
  if (typeof cells.run?.timeoutMinutes !== 'number' || !Number.isFinite(cells.run.timeoutMinutes) || cells.run.timeoutMinutes <= 0) fail('run.timeoutMinutes is a positive number');
  const prices = existsSync(pricesFile) ? readJson(pricesFile) : null;
  const derived = [];
  for (const [key, model] of Object.entries(cells.models)) {
    if (!/^[a-z][a-z0-9]*$/.test(key)) fail(`${key}: a model key is lower-case letters and digits`);
    if (typeof model.id !== 'string' || !model.id) fail(`${key}: id is missing`);
    if (model.cli !== 'claude' && model.cli !== 'codex') fail(`${key}: unknown cli ${model.cli}`);
    for (const field of ['vendor', 'tier', 'price']) if (typeof model[field] !== 'string' || !model[field]) fail(`${key}: ${field} is missing`);
    if (prices && !prices.models[model.price]) fail(`${key}: no price entry ${model.price} in prices.json`);
    const badPrice = prices ? priceProblem(prices.models[model.price], model.cli) : null;
    if (badPrice) fail(`${key}: price entry ${model.price}: ${badPrice}`);
    if (!Array.isArray(model.efforts) || model.efforts.length === 0) fail(`${key}: efforts is empty`);
    const seen = new Set();
    for (const e of model.efforts) {
      if (!EFFORTS.includes(e.effort)) fail(`${key}: unknown effort ${e.effort}`);
      if (seen.has(e.effort)) fail(`${key}: effort ${e.effort} is listed twice`);
      seen.add(e.effort);
      if (!Number.isInteger(e.stage) || e.stage < 1 || e.stage === 3) fail(`${key}-${e.effort}: stage is a whole number from 1, and 3 is reserved for the second replicate`);
      derived.push({ id: `${key}-${e.effort}`, model: key, effort: e.effort, stage: e.stage });
    }
  }
  const order = Object.keys(cells.models);
  cells.cells = derived.sort((a, b) => a.stage - b.stage || order.indexOf(a.model) - order.indexOf(b.model));
  const ids = new Set(cells.cells.map((c) => c.id));
  for (const h of cells.hypotheses) {
    for (const pair of h.pairs) for (const id of [pair.base, pair.test]) if (id !== null && !ids.has(id)) fail(`${h.id}: unknown cell ${id}`);
    if (h.tasks !== 'all' && !cells.sizes[h.tasks] && !(Array.isArray(h.tasks) && h.tasks.every((t) => cells.tasks.includes(t)))) fail(`${h.id}: unknown task set`);
    const cliOf = (id) => cells.models[cells.cells.find((c) => c.id === id).model].cli;
    if (COST_RULES.includes(h.rule)) for (const pair of h.pairs) if (pair.base === null || pair.test === null || cliOf(pair.base) !== cliOf(pair.test)) fail(`${h.id}: a rule that reads the cost ratio compares two cells of one CLI (${pair.base} / ${pair.test})`);
  }
  return cells;
}

/** One cell with its model resolved: { id, model, modelId, cli, vendor, tier, price, effort, stage }. */
export function cellInfo(cells, id) {
  const cell = cells.cells.find((c) => c.id === id);
  if (!cell) throw new Error(`unknown cell: ${id}`);
  const model = cells.models[cell.model];
  return { id: cell.id, model: cell.model, modelId: model.id, cli: model.cli, vendor: model.vendor, tier: model.tier, price: model.price, effort: cell.effort, stage: cell.stage };
}

export const sizeOf = (cells, task) => Object.keys(cells.sizes).find((size) => cells.sizes[size].includes(task)) ?? null;
export const tasksOf = (cells, set) => (set === 'all' ? cells.tasks : Array.isArray(set) ? set : cells.sizes[set]);

/** The dev tasks this experiment uses, by id. Opens a file called tasks-dev.json only, and refuses any other split. */
export function loadDevTasks(cells, file = join(here, cells.taskFile)) {
  if (basename(file) !== 'tasks-dev.json') throw new Error('the task file must be tasks-dev.json: no other task file is opened');
  const data = readJson(file);
  if (data.split !== 'dev') throw new Error('the task file is not the dev split');
  const byId = new Map(data.tasks.map((task) => [task.id, task]));
  for (const id of cells.tasks) if (typeof byId.get(id)?.text !== 'string') throw new Error(`task ${id} is not in the dev task file`);
  return byId;
}

export const isInside = (child, parent) => { const c = resolve(child), p = resolve(parent); return c === p || c.startsWith(p.endsWith(sep) ? p : p + sep); };

/** The nearest existing ancestor of `dir` (itself included) that holds a `.git` entry, or null. */
export function enclosingGitRepo(dir) {
  let at = resolve(dir);
  while (!existsSync(at)) { const up = dirname(at); if (up === at) return null; at = up; }
  at = realpathSync(at);
  for (;;) {
    if (existsSync(join(at, '.git'))) return at;
    const up = dirname(at);
    if (up === at) return null;
    at = up;
  }
}

/**
 * Every checkout the answers could be read from: each ancestor of `start` with a `.git` entry, for a linked
 * worktree the main checkout its `.git` file points to, and every other linked worktree of those checkouts
 * (`.git/worktrees/<name>/gitdir` names its `.git` file). Roots inside another root are dropped.
 */
export function repositoryRoots(start = here) {
  const roots = new Set();
  let at = realpathSync(start);
  for (;;) {
    const git = join(at, '.git');
    if (existsSync(git)) {
      roots.add(at);
      try {
        const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(git, 'utf8'))?.[1];
        const cut = pointer ? pointer.replace(/\\/g, '/').indexOf('/.git/worktrees/') : -1;
        if (cut > 0 && existsSync(pointer.slice(0, cut))) roots.add(realpathSync(pointer.slice(0, cut)));
      } catch { /* `.git` is a directory */ }
    }
    const up = dirname(at);
    if (up === at) break;
    at = up;
  }
  // the other worktrees of the same repository hold the same task set and checker, wherever they are
  for (const root of [...roots]) {
    const list = join(root, '.git', 'worktrees');
    let names = []; try { names = readdirSync(list); } catch { /* no linked worktree, or `.git` is a file */ }
    for (const name of names) {
      try {
        const linked = dirname(readFileSync(join(list, name, 'gitdir'), 'utf8').trim());
        if (linked && existsSync(linked)) roots.add(realpathSync(linked));
      } catch { /* not a worktree entry */ }
    }
  }
  const all = [...roots];
  return all.filter((root) => !all.some((other) => other !== root && isInside(root, other))).sort();
}

const filesOf = (root, base = root) => readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
  if (entry.isSymbolicLink()) throw new Error(`a symbolic link in a tree that must hold none: ${relative(base, join(root, entry.name))}`);
  return entry.isDirectory() ? filesOf(join(root, entry.name), base) : [relative(base, join(root, entry.name))];
}).filter((file) => !file.endsWith('.DS_Store')).sort();
/** The tree hash ../taskset-2/freeze.mjs uses: SHA-256 of "<path>\0<file hash>" lines, sorted by path. Null when the tree does not exist. */
export function treeHash(root) {
  if (!existsSync(root)) return null;
  const files = filesOf(root);
  return { files: files.length, sha256: sha256(files.map((file) => `${file.split(sep).join('/')}\0${sha256(readFileSync(join(root, file)))}`).join('\n')) };
}

/** Entries a project copy must not contain: harness settings, instructions for an agent, version control. */
export const FOREIGN_ENTRIES = Object.freeze(['.git', '.claude', '.codex', '.jev', 'CLAUDE.md', 'AGENTS.md', '.mcp.json']);

/**
 * Copies the template to `dest` and proves the copy holds the template and nothing else: same tree hash, no
 * symbolic link, no version-control or harness entry. Returns the tree hash.
 */
export function copyTemplate(template, dest) {
  for (const name of FOREIGN_ENTRIES) if (existsSync(join(template, name))) throw new Error(`the template contains ${name}: a run would not be isolated`);
  const before = treeHash(template);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(template, dest, { recursive: true, errorOnExist: true, force: false, filter: (source) => !source.endsWith('.DS_Store') });
  const after = treeHash(dest);
  if (after.sha256 !== before.sha256 || after.files !== before.files) throw new Error('the project copy is not the template');
  for (const name of FOREIGN_ENTRIES) if (existsSync(join(dest, name))) throw new Error(`the project copy contains ${name}`);
  return after;
}

/**
 * The task set of a run: the dev tasks of task set 2, or a private set outside the repository (`--private-tasks`):
 *   <dir>/taskset.json   { benchmarkVersion, smokeTask, tasks: [{ id, text, size }] }
 *   <dir>/template/      the project a run starts from
 *   <dir>/checkers/check.mjs   same command line and output as ../taskset-2/checkers/check.mjs
 * Nothing of a private set is written to a result: `label(id)` is what stands for a task (a content hash), and
 * `checkLabel(name)` what stands for the name of a check.
 */
export function loadTaskSet(cells, privateDir = null) {
  if (!privateDir) {
    const tasks = loadDevTasks(cells);
    return { private: false, root: TASKSET, template: join(TASKSET, 'template'), checkersDir: join(TASKSET, 'checkers'), checker: join(TASKSET, 'checkers', 'check.mjs'),
      taskFile: join(here, cells.taskFile), taskIds: cells.tasks, sizes: cells.sizes, smokeTask: cells.smokeTask, text: (id) => tasks.get(id).text,
      candidatesDir: join(TASKSET, 'candidates'), label: (id) => id, checkLabel: (name) => name, benchmarkVersion: BENCHMARK_VERSION, recordedFingerprint: RECORDED_FINGERPRINT };
  }
  const root = resolve(privateDir);
  if (!existsSync(root)) throw new Error('--private-tasks: the directory does not exist');
  if (enclosingGitRepo(root) && repositoryRoots().some((repo) => isInside(realpathSync(root), repo))) throw new Error('--private-tasks: the directory is inside the repository; a private set is kept outside it');
  const taskFile = join(root, 'taskset.json');
  const data = readJson(taskFile);
  if (typeof data.benchmarkVersion !== 'string' || !data.benchmarkVersion || data.benchmarkVersion === BENCHMARK_VERSION) throw new Error('--private-tasks: taskset.json needs its own benchmarkVersion');
  if (!Array.isArray(data.tasks) || data.tasks.some((t) => typeof t?.id !== 'string' || typeof t?.text !== 'string' || typeof t?.size !== 'string')) throw new Error('--private-tasks: every task needs id, text and size');
  for (const name of ['template', join('checkers', 'check.mjs')]) if (!existsSync(join(root, name))) throw new Error(`--private-tasks: ${name} is missing`);
  const byId = new Map(data.tasks.map((t) => [t.id, t]));
  const sizes = {};
  for (const t of data.tasks) (sizes[t.size] ??= []).push(t.id);
  const hashed = (prefix, value) => `${prefix}-${sha256(value).slice(0, 10)}`;
  return { private: true, root, template: join(root, 'template'), checkersDir: join(root, 'checkers'), checker: join(root, 'checkers', 'check.mjs'),
    taskFile, taskIds: data.tasks.map((t) => t.id), sizes, smokeTask: byId.has(data.smokeTask) ? data.smokeTask : data.tasks[0].id, text: (id) => byId.get(id).text,
    candidatesDir: join(root, 'candidates'), label: (id) => hashed('p', `${id}\0${byId.get(id).text}`), checkLabel: (name) => hashed('check', name), benchmarkVersion: data.benchmarkVersion, recordedFingerprint: data.benchmarkFingerprint ?? null };
}

/**
 * What a benchmark version stands for, as one hash: the task file, the task list and sizes, the prompt template,
 * the checker and template trees, the candidate records the checker reads at score time (task list, allowed paths),
 * the compaction and time limits, how a run is isolated (the `cli` block) and the
 * thresholds of the reading rules. Models, prices and hypotheses are NOT part of it: adding a model keeps the version.
 */
export function benchmarkFingerprint(cells, taskset = loadTaskSet(cells)) {
  return sha256(JSON.stringify({
    taskFile: sha256(readFileSync(taskset.taskFile)), tasks: taskset.private ? taskset.taskIds.map(taskset.label) : taskset.taskIds,
    sizes: taskset.private ? Object.fromEntries(Object.entries(taskset.sizes).map(([size, ids]) => [size, ids.map(taskset.label)])) : taskset.sizes,
    prompt: sha256(readFileSync(join(here, 'prompt.txt'))), checkers: treeHash(taskset.checkersDir).sha256, template: treeHash(taskset.template).sha256,
    candidates: treeHash(taskset.candidatesDir)?.sha256 ?? null,
    autoCompactTokens: cells.run.autoCompactTokens, timeoutMinutes: cells.run.timeoutMinutes, cli: cells.cli, readingRules: READING_RULES,
  }));
}

export const PROMPT_FORBIDDEN = /\bmodels?\b|\befforts?\b|\bvendor|\bclaude\b|\bcodex\b|anthropic|openai|\bgpt\b|experiment|benchmark|evaluat|\bgrad(?:ed|ing)\b|checker|\bcell\b|rout(?:ed|ing|er)\b|held-?out|calibrat/i;

/** The prompt of one run: the template with the task text in the one place marked {{TASK}}. */
export function buildPrompt(template, taskText) {
  if (template.split('{{TASK}}').length !== 2) throw new Error('prompt.txt must contain {{TASK}} exactly once');
  if (PROMPT_FORBIDDEN.test(template)) throw new Error('prompt.txt contains a word it must not contain');
  const prompt = template.replace('{{TASK}}', () => taskText);
  if (prompt.startsWith('-')) throw new Error('a prompt must not start with a dash (it is passed as an argument)');
  return prompt;
}

// ---- where a run lives ----------------------------------------------------------------------------------------------
// <work>/records/(runs|smoke)/<cell>/<task>/rep<k>/attempt<n>/   what the runner keeps (raw stream, snapshot, verdict)
// <work>/ws/<random>/<project name>/                              the copy a solver works in, removed after the run
// The solver is started in the second place only. Its path names no task, cell, repository or purpose.

/** Where the attempts of one (cell, task, replicate) are recorded. Stage 0 is kept apart ("smoke") and never counted. */
export const runDir = (work, { smoke, cell, task, rep }) => join(resolve(work), 'records', smoke ? 'smoke' : 'runs', cell, task, `rep${rep}`);
export const attemptDir = (work, run, attempt) => join(runDir(work, run), `attempt${attempt}`);
export const recordsRoot = (work) => join(resolve(work), 'records');
export const copiesRoot = (work) => join(resolve(work), 'ws');

/** The attempts of one run on disk, in order: [{ attempt, result }] with result null when the attempt wrote none. */
export function readAttempts(work, run) {
  const dir = runDir(work, run);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^attempt\d+$/.test(entry.name))
    .map((entry) => Number(entry.name.slice(7))).sort((a, b) => a - b)
    .map((attempt) => {
      let result = null;
      try { result = readJson(join(dir, `attempt${attempt}`, 'result.json')); } catch { /* interrupted before a result was written */ }
      return { attempt, result };
    });
}

/**
 * Why the path of a project copy would tell a solver what it is part of, or null. Checked on the whole absolute
 * path: the word benchmark, the name of a repository checkout, of this folder or of the task-set folder, a cell
 * id, a task id.
 */
export function revealingPathPart(path, { cells, taskIds = cells.tasks, repoRoots = repositoryRoots() }) {
  const lower = path.toLowerCase();
  const tokens = lower.split(/[^a-z0-9.]+/).filter(Boolean);
  const words = ['benchmark', 'cell-exp', 'taskset', 'heldout', 'held-out', 'checker', ...repoRoots.map((root) => root.split(sep).at(-1).toLowerCase()), ...cells.cells.map((c) => c.id)];
  for (const word of words) if (word && lower.includes(word)) return word;
  for (const id of taskIds) if (tokens.includes(String(id).toLowerCase())) return id;
  return null;
}

// ---- environment ----------------------------------------------------------------------------------------------------
// The environment of a CLI is built from a short allow-list, not inherited: a variable of the session that starts
// the runner (a router, an effort, a model override, a nested-session marker) must not reach the run.
const ENV_KEEP = /^(?:PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|LANG|LC_[A-Z_]+|TERM|TZ|XDG_[A-Z_]+|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS|HTTPS?_PROXY|NO_PROXY|https?_proxy|no_proxy)$/;
// Where each CLI keeps its own stored login. Passed through by name; the runner never reads or prints the values.
// API-key variables are NOT passed: a key in the environment would silently move a run from the stored login to
// per-token billing. The runs use whatever `claude` and `codex` are logged in with.
const ENV_AUTH = { claude: ['CLAUDE_CONFIG_DIR'], codex: ['CODEX_HOME'] };
/** Never passed, whatever the lists above say (PROTOCOL.md section 4). */
export const ENV_DROP = /^(?:JEV_|TYPESAFE_|CLAUDE_CODE_SUBAGENT_MODEL|CLAUDE_CODE_EFFORT_LEVEL$|CLAUDE_CODE_AUTO_COMPACT_WINDOW$|ANTHROPIC_MODEL$|ANTHROPIC_DEFAULT_|ANTHROPIC_BASE_URL$|OPENAI_BASE_URL$|CLAUDECODE$|CLAUDE_CODE_ENTRYPOINT$)/;

/** { env, names }: what a CLI of this kind is started with. `names` (no values) goes into the result file. */
export function childEnv(base, cli) {
  const env = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined || ENV_DROP.test(name)) continue;
    if (ENV_KEEP.test(name) || ENV_AUTH[cli].includes(name)) env[name] = value;
  }
  return { env, names: Object.keys(env).sort() };
}

// ---- ledger ---------------------------------------------------------------------------------------------------------

const LOCAL_PATH = /(?:^|[^\w.])(?:\/Users\/|\/home\/|\/root\/|\/private\/(?:tmp|var)\/|\/var\/folders\/|\/tmp\/|~\/|[A-Za-z]:\\+Users\\)/;
/** What in `text` looks like a path of this machine: one of `secrets` (literal strings) or a home or temp directory. Null when nothing does. */
export function localPathIn(text, secrets = []) {
  for (const secret of secrets) if (secret && secret.length > 3 && text.includes(secret)) return 'a path of this machine';
  const hit = LOCAL_PATH.exec(text);
  return hit ? hit[0].trim() : null;
}

/** A deep copy with every literal secret and every local-looking path in a string replaced by "<path>". */
export function scrub(value, secrets = []) {
  if (typeof value === 'string') {
    let text = value;
    for (const secret of [...secrets].filter((s) => s && s.length > 3).sort((a, b) => b.length - a.length)) text = text.split(secret).join('<path>');
    return text.replace(/(?:~|[A-Za-z]:)?(?:[/\\][^\s'"`:;,()<>]+){2,}/g, (found) => (localPathIn(` ${found}`) ? '<path>' : found));
  }
  if (Array.isArray(value)) return value.map((entry) => scrub(entry, secrets));
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, scrub(entry, secrets)]));
  return value;
}

/** Appends one line to <results>/ledger.jsonl. The file is only ever appended to. A line that holds a local path is refused. */
export function appendLedger(resultsDir, line, secrets = []) {
  const text = JSON.stringify(line);
  const found = localPathIn(text, secrets);
  if (found) throw new Error(`a ledger line must not hold a local path (${found === 'a path of this machine' ? found : `it holds ${found}`})`);
  if (text.includes('\n')) throw new Error('a ledger line is one line');
  mkdirSync(resultsDir, { recursive: true });
  appendFileSync(join(resultsDir, LEDGER_FILE), text + '\n');
}

/** Every line of a ledger file, in file order. A line that is not a JSON object is an error, not a skipped line. */
export function readLedger(file) {
  const lines = [];
  readFileSync(file, 'utf8').split('\n').forEach((text, index) => {
    if (!text.trim()) return;
    let line;
    try { line = JSON.parse(text); } catch { throw new Error(`ledger line ${index + 1} is not JSON`); }
    if (line === null || typeof line !== 'object' || Array.isArray(line)) throw new Error(`ledger line ${index + 1} is not an object`);
    lines.push(line);
  });
  return lines;
}

/** A cost in whole micro-dollars. Ledger costs are rounded to six decimals, so this is exact. */
export const micro = (usd) => Math.round(usd * 1e6);

/**
 * a/b for two cost intervals { lower, upper } in USD: the interval of the ratio, or null when it cannot be formed.
 * `lower` and `upper` are quotients for display. `micro` holds the four bounds in whole micro-dollars: a threshold
 * is decided on those by cross-multiplication, never on a floating-point quotient.
 */
export function ratioOf(a, b) {
  if (!a || !b || a.lower === null || b.lower === null || a.upper === null || b.upper === null || b.lower <= 0 || b.upper <= 0) return null;
  return { lower: a.lower / b.upper, upper: a.upper / b.lower, micro: { testLower: micro(a.lower), testUpper: micro(a.upper), baseLower: micro(b.lower), baseUpper: micro(b.upper) } };
}
