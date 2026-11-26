#!/usr/bin/env node
// Offline check of the documented arm set-up of the cost experiment, with the REAL installer and the REAL installed
// hook, in a temporary folder.
//   node verify-arm-install.mjs            starts from ../routing-exp/base-registry.json (run 1)
//   node verify-arm-install.mjs --run 2    starts from base-registry-run2.json (run 2, RUN2.md)
// Nothing outside a fresh temporary directory is written, the real home is not touched (the installer always gets
// --home <temp>), the repository's orchestration/ is only read (its tree hash is taken before and after), no
// network is used and no API key exists in the run (the private env file of this run holds a placeholder that is
// not a key; the hook talks to a judge stub on 127.0.0.1 only).
//
// What is set up, exactly as README.arm.md says:
//   arm N   a copy of ../taskset-2/template, nothing else
//   arm R   the repository's product: base install, make-arm-config, arm install, --verify, project-hooks
//   arm L   patch-arm-l.mjs first, then the same five steps with the PATCHED copy as the product
//   "U"     not an arm: the UNPATCHED product installed with arm L's registry. It reproduces the first experiment's
//           arm L and is here to show that the patch, and nothing else, is what lets arm L use a light profile.
// and then THE HOOK ITSELF is driven: one synthetic Agent PreToolUse event per answer set is piped into the command
// that project-hooks.mjs put into the project's .claude/settings.json. The delegation prompt is a real task text
// (the first task of ../taskset-2/tasks-dev.json), the subagent type is general-purpose, and the judge stub
// answers the classification in nine ways (ANSWER_SETS). As an implement task:
//   (a) confident/normal   (b) uncertain: the information answer has confidence 0.5 (< minimumConfidence 0.55)
//   (c) risk sensitive     (d) reasoning deep     (e) complexity broad
// and, confident and normal, as each OTHER role the judge can answer (the subagent type general-purpose does not
// fix the role: the judge decides it):
//   (f) role review        (g) role plan          (h) role research      (i) role documentation
// Every answer set gets its own session id and state folder, so no cached judge answer carries over.
// EXPECTED says what each install must do; `asExpected` in the result is the comparison.
//
// The first experiment's check used confident answers only and so did not see that arm L defers under (b), (c), (e).
// A check that drives the implement role only does not see that arm L STILL defers under (f) and (g): the patch
// keeps review -> standard and plan -> strategic, and the light registry entry serves research, documentation and
// implement only. Those deferrals are expected (EXPECTED.L), reported as `armLNotLight` in the result, and handled
// by PROTOCOL.md rule 15 in the analysis: a task the judge classifies as review or plan runs on the default model
// in arm L and on a standard / strategic profile in arm R.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../../orchestration/src/config.mjs';
import { profileCatalog } from '../../../orchestration/src/catalog.mjs';
import { assertInstalledProfile } from '../../../orchestration/src/profiles.mjs';
import { BASE_REGISTRY_FILE } from '../routing-exp/make-base-registry.mjs';
import { ENV_LINES, EVALUATION_CONTEXT, RUN2_BASE_FILE, armDir } from './make-arm-config.mjs';
import { COPY_NAME, PRODUCT_DIR, listFiles, patchArmL, treeHash, verifyPatch } from './patch-arm-l.mjs';
import { preflight, TEMPLATE_DIR } from './preflight.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const sha = (data) => createHash('sha256').update(data).digest('hex');
export const CONFIRM = ['--confirm-availability', 'sonnet', '--confirm-availability', 'opus'];
export const TASKS_FILE = path.join(here, '..', 'taskset-2', 'tasks-dev.json');
export const UNCERTAIN_CONFIDENCE = 0.5;

// The judge's answers for one implement delegation. `choices` replaces a default choice; `confidence` lowers the
// confidence of one question (every other answer has confidence 1).
const DEFAULT_CHOICES = { role: 'implement', complexity: 'bounded', risk: 'normal', reading: 'targeted', reasoning: 'routine', information: 'sufficient', failure: 'environment', kind: 'reference' };
export const ANSWER_SETS = Object.freeze([
  { name: 'a-confident-normal', choices: {}, confidence: {} },
  { name: 'b-uncertain', choices: {}, confidence: { information: UNCERTAIN_CONFIDENCE } },
  { name: 'c-risk-sensitive', choices: { risk: 'sensitive' }, confidence: {} },
  { name: 'd-reasoning-deep', choices: { reasoning: 'deep' }, confidence: {} },
  { name: 'e-complexity-broad', choices: { complexity: 'broad' }, confidence: {} },
  { name: 'f-role-review', choices: { role: 'review' }, confidence: {} },
  { name: 'g-role-plan', choices: { role: 'plan' }, confidence: {} },
  { name: 'h-role-research', choices: { role: 'research' }, confidence: {} },
  { name: 'i-role-documentation', choices: { role: 'documentation' }, confidence: {} },
]);
/** The role the judge stub answers in one answer set. */
export const roleOf = (set) => set.choices.role ?? DEFAULT_CHOICES.role;
// What the hook must answer. "light" = rewritten to a light-slot profile of the role the judge answered;
// "standard+" = rewritten to a standard- or strategic-slot profile of that role; "deferred" = the call is left as
// issued (it runs on the default model); "other" = rewritten to anything else.
// Arm R under (d): PROTOCOL.md section 2 says "standard or higher", but the product does not raise the minimum
// slot for deep reasoning alone (optimizer.mjs: only risk, uncertainty, review and a broad implement task do), so
// a deep, bounded, normal-risk, confident implement task goes to light/xhigh in arm R as well. That is the
// product's behaviour, recorded here as it is and reported as a protocol mismatch (`protocolMismatches`).
export const EXPECTED = Object.freeze({
  R: { 'a-confident-normal': 'light', 'b-uncertain': 'standard+', 'c-risk-sensitive': 'standard+', 'd-reasoning-deep': 'light', 'e-complexity-broad': 'standard+',
    'f-role-review': 'standard+', 'g-role-plan': 'standard+', 'h-role-research': 'light', 'i-role-documentation': 'light' },
  // Arm L under (f) and (g): deferred. The patch does not (and with this registry cannot) send review or plan work
  // to a light profile. This is where arm L does not do what its name says.
  L: { 'a-confident-normal': 'light', 'b-uncertain': 'light', 'c-risk-sensitive': 'light', 'd-reasoning-deep': 'light', 'e-complexity-broad': 'light',
    'f-role-review': 'deferred', 'g-role-plan': 'deferred', 'h-role-research': 'light', 'i-role-documentation': 'light' },
  U: { 'a-confident-normal': 'light', 'b-uncertain': 'deferred', 'c-risk-sensitive': 'deferred', 'd-reasoning-deep': 'light', 'e-complexity-broad': 'deferred',
    'f-role-review': 'deferred', 'g-role-plan': 'deferred', 'h-role-research': 'light', 'i-role-documentation': 'light' },
});
export const PROTOCOL_SAYS = Object.freeze({ R: { 'a-confident-normal': 'light', 'b-uncertain': 'standard+', 'c-risk-sensitive': 'standard+', 'd-reasoning-deep': 'light', 'e-complexity-broad': 'standard+' },
  L: { 'b-uncertain': 'light', 'c-risk-sensitive': 'light', 'd-reasoning-deep': 'light', 'e-complexity-broad': 'light' } });

function judgeAnswer(questions, set) {
  const answers = {};
  for (const [key, question] of Object.entries(questions ?? {})) {
    if (question.type === 'noul') { answers[key] = { type: 'noul', noul: 0.1 }; continue; }
    const keys = Object.keys(question.criteria);
    // The profile question has no default: the first criterion is the first candidate the product offered.
    const selected = set.choices[key] ?? DEFAULT_CHOICES[key] ?? keys[0];
    const confidence = set.confidence[key] ?? 1;
    // The product accepts an answer only when the chosen criterion has the highest probability and they sum to 1.
    const own = keys.length > 1 ? Math.max(confidence, 1 / keys.length) : 1;
    const rest = keys.length > 1 ? (1 - own) / (keys.length - 1) : 0;
    answers[key] = { type: 'choice', choice: selected, confidence, probabilities: Object.fromEntries(keys.map((k) => [k, k === selected ? own : rest])) };
  }
  return { model: 'judge-stub-not-live', answers, usage: { input_tokens: 12, output_tokens: 0 } };
}

/** The delegation prompt of the drive: a real task text of the dev split (the first one). */
export function driveTask() {
  const { tasks } = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'));
  return { id: tasks[0].id, text: tasks[0].text };
}

/** Pipes one synthetic Agent PreToolUse event per answer set into the hook command of the project's settings.json. */
export async function driveInstalledHook({ root, label, home, project, configFile, envFile, task = driveTask() }) {
  const settings = JSON.parse(fs.readFileSync(path.join(project, '.claude', 'settings.json'), 'utf8'));
  const command = (settings.hooks?.PreToolUse ?? []).flatMap((group) => group.hooks ?? []).map((hook) => hook.command).find((text) => typeof text === 'string' && text.includes('jev-hook'));
  if (!command) return { error: 'the project settings carry no PreToolUse jev-hook command' };
  const argv = [...command.matchAll(/'([^']*)'/g)].map((match) => match[1]);
  const at = argv.indexOf('--config');
  if (argv.length < 2 || at < 0 || argv[at + 1] !== configFile) return { error: 'the hook command does not name the arm install\'s config.json' };
  if (!argv.some((arg) => arg.startsWith(path.join(home, '.local', 'share', 'jev-hooks') + path.sep))) return { error: 'the hook command does not run the hook runtime of the arm\'s disposable home' };
  const requests = [];
  let current = ANSWER_SETS[0];
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    let parsed; try { parsed = JSON.parse(body); } catch { res.writeHead(400); res.end(); return; }
    requests.push(Object.keys(parsed.questions ?? {}));
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(judgeAnswer(parsed.questions, current)));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  try {
    const installed = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    const byId = new Map(profileCatalog(installed.registry, 'claude').map((p) => [p.profileId, p]));
    const out = [];
    for (const [index, set] of ANSWER_SETS.entries()) {
      current = set;
      // A copy of the installed config with three fields changed (endpoint -> the loopback stub, allowLoopback,
      // stateDir -> a folder of this answer set) and a copy of its .env. The arm's own files are not touched.
      const dir = path.join(root, `hook-drive-${label}`, set.name);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const driveConfig = path.join(dir, 'config.json');
      fs.writeFileSync(driveConfig, JSON.stringify({ ...installed, endpoint: `http://127.0.0.1:${server.address().port}`, allowLoopback: true, stateDir: path.join(dir, 'state') }, null, 2) + '\n', { mode: 0o600 });
      fs.writeFileSync(path.join(dir, '.env'), fs.readFileSync(envFile, 'utf8'), { mode: 0o600 });
      const args = [...argv]; args[at + 1] = driveConfig;
      const before = requests.length;
      const event = { hook_event_name: 'PreToolUse', session_id: `hook-drive-${label}-${index}`, cwd: fs.realpathSync(project), tool_use_id: `toolu_drive_${label}_${index}`, tool_name: 'Agent', permission_mode: 'auto',
        tool_input: { prompt: task.text, subagent_type: 'general-purpose', description: `task ${task.id}` } };
      const result = await new Promise((resolve, reject) => {
        const child = spawn(args[0], args.slice(1), { env: { PATH: process.env.PATH ?? '', HOME: home, TMPDIR: os.tmpdir() }, stdio: ['pipe', 'pipe', 'pipe'] });
        let stdout = '', stderr = '';
        child.on('error', reject); child.stdout.on('data', (d) => { stdout += d; }); child.stderr.on('data', (d) => { stderr += d; });
        child.on('close', (code) => resolve({ code, stdout, stderr })); child.stdin.end(JSON.stringify(event));
      });
      let parsed = null; try { parsed = JSON.parse(result.stdout || '{}'); } catch { /* not JSON */ }
      const updated = parsed?.hookSpecificOutput?.updatedInput ?? null;
      const text = [parsed?.hookSpecificOutput?.additionalContext, parsed?.systemMessage].filter((t) => typeof t === 'string').join(' ');
      const profile = updated ? byId.get(updated.subagent_type) ?? null : null;
      const outcome = !updated ? 'deferred' : profile?.role !== roleOf(set) ? 'other' : profile.slot === 'light' ? 'light' : ['standard', 'strategic'].includes(profile.slot) ? 'standard+' : 'other';
      out.push({ answers: set.name, judgeRole: roleOf(set), exit: result.code, outcome, rewritten: Boolean(updated), subagentType: updated?.subagent_type ?? null,
        installedProfile: updated ? Boolean(profile) : null, slot: profile?.slot ?? null, role: profile?.role ?? null, backend: profile?.backend ?? null, effort: profile?.effort ?? null,
        promptKept: updated ? typeof updated.prompt === 'string' && updated.prompt.startsWith(task.text) : null,
        permissionDecision: parsed?.hookSpecificOutput?.permissionDecision ?? null,
        code: updated ? null : (/Jev hooks: ([A-Z_]+)/.exec(text)?.[1] ?? /\(([a-z_]+)\)/.exec(text)?.[1] ?? (text ? 'other' : 'no output')),
        judgeRequests: requests.length - before });
    }
    return { task: task.id, scenarios: out };
  } finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
}

// The installer runs with HOME pointing at the disposable home (it gets --home as well). The experiment's own tools
// run with the caller's HOME, because their guard against the real home directory reads it.
function run(file, argv, home = null) {
  const child = spawnSync(process.execPath, [file, ...argv], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: home ?? os.homedir(), TMPDIR: os.tmpdir() } });
  return { status: child.status, stdout: child.stdout ?? '', stderr: child.stderr ?? '' };
}
const firstJson = (text) => { try { return JSON.parse(text.slice(0, text.lastIndexOf('\n}') + 2)); } catch { return null; } };
const agentFiles = (home) => {
  const dir = path.join(home, '.claude', 'agents');
  return Object.fromEntries(fs.readdirSync(dir).filter((name) => /^jev4_.*\.md$/.test(name)).sort().map((name) => [name, sha(fs.readFileSync(path.join(dir, name)))]));
};
const compare = (label, drive) => Object.fromEntries((drive.scenarios ?? []).map((s) => [s.answers, { expected: EXPECTED[label][s.answers], got: s.outcome, ok: s.outcome === EXPECTED[label][s.answers] }]));

/** The base registry file a run starts from. */
export const baseFileOf = (run) => (run === 2 ? RUN2_BASE_FILE : BASE_REGISTRY_FILE);

export async function verifyArms(root, { base = BASE_REGISTRY_FILE } = {}) {
  const work = path.join(root, 'run');
  fs.mkdirSync(work, { recursive: true });
  const repositoryFiles = listFiles(PRODUCT_DIR);
  const repositoryBefore = treeHash(PRODUCT_DIR, repositoryFiles);
  // Stands in for the owner's private env file: egress approved, and a placeholder that is not a key.
  const privateEnv = path.join(work, 'private.env');
  fs.writeFileSync(privateEnv, 'TYPESAFE_API_KEY=placeholder-not-a-key\nJEV_ALLOW_EGRESS=true\n', { mode: 0o600 });
  const makeArmConfig = path.join(here, 'make-arm-config.mjs');

  // Arm L without the patch record: make-arm-config must stop before anything is written.
  const earlyHome = path.join(work, 'home-early'), earlyProject = path.join(work, 'arm-early');
  fs.mkdirSync(earlyHome, { recursive: true });
  fs.cpSync(TEMPLATE_DIR, earlyProject, { recursive: true });
  const earlyInstall = run(path.join(PRODUCT_DIR, 'scripts', 'install.mjs'), ['--home', earlyHome, '--project', earlyProject, '--runtime', 'claude', '--yes', '--env-file', privateEnv, '--registry', base], earlyHome);
  const early = run(makeArmConfig, ['--arm', 'L', '--work', work, '--config', path.join(earlyHome, '.config', 'jev-hooks', 'config.json'), ...CONFIRM]);
  const armLWithoutPatch = { installExit: earlyInstall.status, exit: early.status, saysPatchMissing: /patch\.json is missing/.test(early.stderr), wroteNothing: !fs.existsSync(path.join(work, armDir('L'))) };

  // Step 0 of arm L: the patched copy.
  const patchRun = run(path.join(here, 'patch-arm-l.mjs'), ['--work', work]);
  const record = firstJson(patchRun.stdout);
  const patchVerify = run(path.join(here, 'patch-arm-l.mjs'), ['--verify', '--work', work]);
  const copy = path.join(work, COPY_NAME);
  const patch = { exit: patchRun.status, verifyExit: patchVerify.status, disabledRules: record?.disabledRules ?? null,
    patched: record?.patched?.map(({ file, sha256Before, sha256After }) => ({ file, sha256Before, sha256After, changed: sha256Before !== sha256After })) ?? null,
    filesThatDifferFromRepository: patchRun.status === 0 ? repositoryFiles.filter((rel) => sha(fs.readFileSync(path.join(copy, rel))) !== sha(fs.readFileSync(path.join(PRODUCT_DIR, rel)))) : null,
    secondRunRefused: run(path.join(here, 'patch-arm-l.mjs'), ['--work', work]).status === 1 };

  const arms = {};
  for (const arm of ['R', 'L']) {
    const lower = arm.toLowerCase();
    const home = path.join(work, `home-${lower}`), project = path.join(work, `arm-${lower}`);
    fs.mkdirSync(home, { recursive: true });
    fs.cpSync(TEMPLATE_DIR, project, { recursive: true });
    const installCli = path.join(arm === 'L' ? copy : PRODUCT_DIR, 'scripts', 'install.mjs');
    const configFile = path.join(home, '.config', 'jev-hooks', 'config.json'), envFile = path.join(home, '.config', 'jev-hooks', '.env');
    const install = ['--home', home, '--project', project, '--runtime', 'claude', '--yes'];
    const registryFile = path.join(work, armDir(arm), 'registry.json');
    const steps = {};

    const first = run(installCli, [...install, '--env-file', privateEnv, '--registry', base], home);
    steps.baseInstall = { exit: first.status, applied: firstJson(first.stdout)?.applied ?? null };
    const baseFiles = first.status === 0 ? agentFiles(home) : {};
    const envBefore = first.status === 0 ? fs.readFileSync(envFile, 'utf8') : '';

    // Without the owner's availability statement the tool must stop and write nothing.
    const unconfirmed = run(makeArmConfig, ['--arm', arm, '--work', work, '--config', configFile, '--env', envFile]);
    steps.makeArmConfigWithoutConfirmation = { exit: unconfirmed.status, saysNotConfirmed: /not confirmed/.test(unconfirmed.stderr), wroteNothing: !fs.existsSync(registryFile) && !fs.existsSync(path.join(work, armDir(arm), 'summary.json')) && fs.readFileSync(envFile, 'utf8') === envBefore };
    const make = run(makeArmConfig, ['--arm', arm, '--work', work, '--config', configFile, '--env', envFile, ...CONFIRM]);
    const summary = firstJson(make.stdout);
    steps.makeArmConfig = { exit: make.status, reinstallRequired: summary?.reinstallRequired ?? null, error: make.status === 0 ? null : make.stderr.trim().split('\n')[0] };

    const second = run(installCli, [...install, '--registry', registryFile], home);
    steps.armInstall = { exit: second.status, applied: firstJson(second.stdout)?.applied ?? null, error: second.status === 0 ? null : second.stderr.trim().split('\n')[0] };
    const verify = run(makeArmConfig, ['--verify', '--arm', arm, '--work', work, '--config', configFile]);
    steps.verify = { exit: verify.status, ok: firstJson(verify.stdout)?.ok ?? null, problems: firstJson(verify.stdout)?.problems ?? null, hookRuntime: firstJson(verify.stdout)?.hookRuntime ?? null };
    // The same check from an environment that carries a (made-up) TYPESAFE_API_KEY: a problem for a run-2 arm
    // only, and the value is in neither stream.
    const madeUpKey = 'made-up-environment-value-not-a-key';
    const keyed = spawnSync(process.execPath, [makeArmConfig, '--verify', '--arm', arm, '--work', work, '--config', configFile], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: os.homedir(), TMPDIR: os.tmpdir(), TYPESAFE_API_KEY: madeUpKey } });
    const keyedOut = firstJson(keyed.stdout ?? '');
    steps.verifyWithEnvironmentKey = { exit: keyed.status, ok: keyedOut?.ok ?? null, baseRun: keyedOut?.baseRun ?? null,
      problems: (keyedOut?.problems ?? []).map((text) => (/TYPESAFE_API_KEY in its environment/.test(text) ? 'environment key' : text)),
      valuePrinted: `${keyed.stdout ?? ''}${keyed.stderr ?? ''}`.includes(madeUpKey) };
    const hooks = run(path.join(here, 'project-hooks.mjs'), ['--work', work, '--home', home, '--project', project]);
    steps.projectHooks = { exit: hooks.status, events: firstJson(hooks.stdout)?.events?.length ?? null };
    // A third installer run must now be refused: the project carries the hooks.
    const third = run(installCli, install, home);
    steps.installAfterProjectHooks = { exit: third.status, error: third.stderr.trim().split('\n')[0] || null };

    // The config as a hook process loads it (config.json plus the .env beside it), and the pre-rewrite check.
    let effective = null, rewriteCheck = null;
    try {
      const { config } = await loadConfig(configFile, {});
      const catalog = profileCatalog(config.registry, 'claude');
      const outcomes = [];
      for (const profile of catalog) {
        try { outcomes.push((await assertInstalledProfile(config, profile, fs.realpathSync(project))).status); } catch (error) { outcomes.push(error.code ?? 'error'); }
      }
      effective = {
        mode: config.mode, evaluationContext: config.optimization.evaluationContext, minimumConfidence: config.minimumConfidence,
        skills: config.kernel.points['delegation.skills'].mode, supervisor: config.kernel.points['supervisor.outcome'].mode,
        classify: config.kernel.points['delegation.classify'].mode, profile: config.kernel.points['delegation.profile'].mode,
        allowedProjects: config.allowedProjects.length, stateDirBelowHome: config.stateDir.startsWith(fs.realpathSync(home)),
        requireConfirmedAvailability: config.optimization.requireConfirmedAvailability, registryRevision: config.registry.revision,
        enabledClaude: config.registry.models.filter((m) => m.runtime === 'claude' && m.enabled).map((m) => ({ id: m.id, slot: m.slot, backend: m.backend, availability: m.availability, resolvesTo: m.resolvesTo ?? null })),
      };
      rewriteCheck = { profiles: catalog.length, verified: outcomes.filter((status) => status === 'installed_definition_verified').length, other: [...new Set(outcomes.filter((status) => status !== 'installed_definition_verified'))] };
    } catch (error) { effective = { error: error.code ?? error.message }; }

    let hookDrive;
    try { hookDrive = await driveInstalledHook({ root: work, label: arm, home, project, configFile, envFile }); } catch (error) { hookDrive = { error: error.code ?? error.message }; }

    const envAfter = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
    const wanted = Object.entries(ENV_LINES).map(([key, value]) => `${key}=${value}`);
    const files = second.status === 0 ? agentFiles(home) : {};
    arms[arm] = {
      product: arm === 'L' ? 'patched copy' : 'repository product', steps, effective, rewriteCheck, hookDrive, asExpected: compare(arm, hookDrive),
      env: { linesPresentOnce: wanted.every((line) => envAfter.split('\n').filter((l) => l === line).length === 1), mode: fs.existsSync(envFile) ? (fs.statSync(envFile).mode & 0o777).toString(8) : null },
      summary: summary && { experiment: summary.experiment, registryRevision: summary.registryRevision, installFrom: summary.installFrom, disabled: summary.disabled, lowestEnabledClaude: summary.lowestEnabledClaude,
        baseIsCommitted: summary.baseRegistry?.isCommittedBase ?? null, baseRun: summary.baseRegistry?.run ?? null, availabilityConfirmed: summary.availability?.entries?.map((e) => e.registryEntry) ?? null,
        patch: summary.patch && { copy: summary.patch.copy, disabledRules: summary.patch.disabledRules, patched: summary.patch.patched.map(({ file, sha256Before, sha256After }) => ({ file, sha256Before, sha256After })) } },
      profileFiles: Object.keys(files), fileHashes: files,
      sameNamesAndBytesAsBaseInstall: arm === 'R' ? JSON.stringify(files) === JSON.stringify(baseFiles) : null,
      projectSettings: fs.existsSync(path.join(project, '.claude', 'settings.json')),
    };
  }
  const r = arms.R.fileHashes, l = arms.L.fileHashes;
  const shared = Object.keys(l).filter((name) => Object.hasOwn(r, name));
  const registryOf = (arm) => { try { return JSON.parse(fs.readFileSync(path.join(work, armDir(arm), 'registry.json'), 'utf8')); } catch { return null; } };
  const regR = registryOf('R'), regL = registryOf('L');
  const strip = (registry) => registry && { ...registry, revision: null, models: registry.models.map((m) => ({ ...m, enabled: null })) };
  const comparison = {
    armRFiles: Object.keys(r).length, armLFiles: Object.keys(l).length,
    armLIsSubsetOfArmR: Object.keys(l).every((name) => Object.hasOwn(r, name)),
    sharedNames: shared.length, sharedFilesByteIdentical: shared.every((name) => r[name] === l[name]),
    armLAllLightSlot: Object.keys(l).every((name) => /^jev4_[a-z]+_light_/.test(name)),
    registriesDifferInEnabledOnly: Boolean(regR && regL) && JSON.stringify(strip(regR)) === JSON.stringify(strip(regL)) && JSON.stringify(regR) !== JSON.stringify(regL),
  };
  for (const arm of Object.values(arms)) delete arm.fileHashes;

  // "U": the unpatched product with arm L's registry (one install, the arm's env lines in the private env).
  const unpatched = { product: 'repository product', registry: `${armDir('L')}/registry.json` };
  {
    const home = path.join(work, 'home-u'), project = path.join(work, 'arm-u');
    fs.mkdirSync(home, { recursive: true });
    fs.cpSync(TEMPLATE_DIR, project, { recursive: true });
    const env = path.join(work, 'private-u.env');
    fs.writeFileSync(env, fs.readFileSync(privateEnv, 'utf8') + Object.entries(ENV_LINES).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { mode: 0o600 });
    const configFile = path.join(home, '.config', 'jev-hooks', 'config.json'), envFile = path.join(home, '.config', 'jev-hooks', '.env');
    const install = run(path.join(PRODUCT_DIR, 'scripts', 'install.mjs'), ['--home', home, '--project', project, '--runtime', 'claude', '--yes', '--env-file', env, '--registry', path.join(work, armDir('L'), 'registry.json')], home);
    const hooks = run(path.join(here, 'project-hooks.mjs'), ['--work', work, '--home', home, '--project', project]);
    unpatched.steps = { install: install.status, projectHooks: hooks.status };
    try {
      const installed = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      unpatched.sameRegistryAsArmL = JSON.stringify(installed.registry) === JSON.stringify(regL);
      unpatched.mode = installed.mode;
      unpatched.hookDrive = await driveInstalledHook({ root: work, label: 'U', home, project, configFile, envFile });
    } catch (error) { unpatched.hookDrive = { error: error.code ?? error.message }; }
    unpatched.asExpected = compare('U', unpatched.hookDrive ?? {});
  }

  // Arm N and the pre-run checklist: a clean set-up passes; each kind of contamination is found.
  fs.cpSync(TEMPLATE_DIR, path.join(work, 'arm-n'), { recursive: true });
  const armN = { claudeFolder: fs.existsSync(path.join(work, 'arm-n', '.claude')), settingsFile: fs.existsSync(path.join(work, 'arm-n', '.claude', 'settings.json')),
    sameFilesAsTemplate: treeHash(path.join(work, 'arm-n')) === treeHash(TEMPLATE_DIR) };
  const userSettings = path.join(work, 'user-settings.json'), agentsDir = path.join(work, 'user-agents');
  fs.writeFileSync(userSettings, JSON.stringify({ permissions: {} }));
  fs.mkdirSync(agentsDir);
  for (const name of arms.R.profileFiles) fs.copyFileSync(path.join(work, 'home-r', '.claude', 'agents', name), path.join(agentsDir, name));
  const cleanCheck = preflight({ work, settings: [userSettings, path.join(work, 'no-such-settings.json')], agents: agentsDir, env: { PATH: 'x' } });
  // Contamination, one of each kind. The installed runtimes are swapped the wrong way round in place, after every
  // drive above has finished.
  fs.writeFileSync(userSettings, fs.readFileSync(path.join(work, 'home-r', '.claude', 'settings.json')));
  fs.mkdirSync(path.join(work, 'arm-n', '.claude'));
  fs.writeFileSync(path.join(work, 'arm-r', 'CLAUDE.md'), 'x\n');
  fs.rmSync(path.join(agentsDir, arms.R.profileFiles[0]));
  fs.writeFileSync(path.join(agentsDir, arms.R.profileFiles[1]), 'changed');
  fs.writeFileSync(path.join(agentsDir, 'jev4_implement_light_high_0000000000.md'), 'stale');
  const runtimeFile = (home) => { const share = path.join(home, '.local', 'share', 'jev-hooks'); return path.join(share, fs.readdirSync(share)[0], 'src', 'optimizer.mjs'); };
  fs.copyFileSync(path.join(PRODUCT_DIR, 'src', 'optimizer.mjs'), runtimeFile(path.join(work, 'home-l')));
  fs.copyFileSync(path.join(copy, 'src', 'optimizer.mjs'), runtimeFile(path.join(work, 'home-r')));
  // A file of arm L's runtime that the patch does not touch is changed as well: the whole runtime is compared.
  fs.appendFileSync(path.join(path.dirname(runtimeFile(path.join(work, 'home-l'))), 'router.mjs'), '\n// changed after the install\n');
  const dirtyCheck = preflight({ work, settings: [userSettings], agents: agentsDir, env: { PATH: 'x', JEV_MODE: 'shadow', TYPESAFE_BASE_URL: 'u' } });
  const has = (text) => dirtyCheck.problems.some((p) => p.includes(text));
  const preflightCheck = { clean: { ok: cleanCheck.ok, problems: cleanCheck.problems, agents: cleanCheck.agents && { expected: cleanCheck.agents.expected, present: cleanCheck.agents.present }, hookRuntime: { r: cleanCheck.hookRuntime['home-r'], l: cleanCheck.hookRuntime['home-l'] } },
    dirty: { ok: dirtyCheck.ok, found: {
      hookInSettings: has('jev-hook command'), armNClaudeFolder: has('arm-n has a .claude folder'), claudeMd: has('arm-r has a CLAUDE.md'), notTemplate: has('arm-r is not a fresh copy of the template'),
      environment: has('JEV_MODE, TYPESAFE_BASE_URL'), armLRunsUnpatchedProduct: has('home-l:') && has('it is the unpatched product'), armRRunsPatchedProduct: has('home-r:') && has('is the PATCHED file'),
      armLRuntimeHasAnotherChangedFile: dirtyCheck.problems.some((p) => p.startsWith('home-l:') && p.includes("src/router.mjs of the installed hook runtime is not the repository's file")),
      agentMissing: dirtyCheck.agents.missing.length, agentExtra: dirtyCheck.agents.extra.length, agentDiffering: dirtyCheck.agents.differing.length } } };

  const protocolMismatches = [];
  for (const [arm, sets] of Object.entries(PROTOCOL_SAYS)) for (const [name, says] of Object.entries(sets)) {
    const got = arms[arm].hookDrive.scenarios?.find((s) => s.answers === name)?.outcome ?? null;
    if (got !== says) protocolMismatches.push({ arm, answers: name, protocolSection2Says: says, installedHookDid: got });
  }
  // Where arm L does not reach a light profile, whatever EXPECTED says: these delegations run on the default model
  // in arm L (PROTOCOL.md rule 15), and `armR` is what the same answers do in arm R.
  const outcomeOf = (arm, name) => arms[arm].hookDrive.scenarios?.find((s) => s.answers === name) ?? null;
  const armLNotLight = ANSWER_SETS.filter((set) => outcomeOf('L', set.name)?.outcome !== 'light').map((set) => {
    const l = outcomeOf('L', set.name), r = outcomeOf('R', set.name);
    return { answers: set.name, judgeRole: roleOf(set), armL: l?.outcome ?? null, armLCode: l?.code ?? null, armR: r?.outcome ?? null, armRProfileSlot: r?.slot ?? null };
  });
  const repository = { files: repositoryFiles.length, sha256Before: repositoryBefore, sha256After: treeHash(PRODUCT_DIR, listFiles(PRODUCT_DIR)) };
  repository.unchanged = repository.sha256Before === repository.sha256After;
  const patchStillAsRecorded = record ? verifyPatch({ work, record }) : ['no record'];
  return { base: path.basename(base), evaluationContext: EVALUATION_CONTEXT, task: driveTask().id, uncertainConfidence: UNCERTAIN_CONFIDENCE,
    armLWithoutPatch, patch: { ...patch, copyUnchangedByInstalls: patchStillAsRecorded }, arms, unpatchedProductWithArmLRegistry: unpatched, comparison, armN, preflight: preflightCheck, protocolMismatches, armLNotLight, repository };
}

export async function runInstallVerification({ run = 1 } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cost-exp-install-')));
  try { return await verifyArms(root, { base: baseFileOf(run) }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const argv = process.argv.slice(2);
  if (argv.length !== 0 && !(argv.length === 2 && argv[0] === '--run' && ['1', '2'].includes(argv[1]))) { console.error('usage: verify-arm-install.mjs [--run 1|2]'); process.exit(64); }
  const result = await runInstallVerification({ run: argv.length ? Number(argv[1]) : 1 });
  console.log(JSON.stringify(result, null, 2));
  const ok = result.repository.unchanged && [result.arms.R, result.arms.L, result.unpatchedProductWithArmLRegistry].every((entry) => Object.keys(entry.asExpected).length === ANSWER_SETS.length && Object.values(entry.asExpected).every((s) => s.ok));
  for (const entry of result.armLNotLight) console.error(`note: arm L does not reach a light profile when the judge answers ${entry.answers} (${entry.armL}${entry.armLCode ? `: ${entry.armLCode}` : ''}); arm R sends the same answers to ${entry.armRProfileSlot ?? entry.armR}. Such a delegation runs on the default model in arm L (PROTOCOL.md rule 15).`);
  for (const entry of result.protocolMismatches) console.error(`note: PROTOCOL.md section 2 says arm ${entry.arm} goes to ${entry.protocolSection2Says} under ${entry.answers}; the installed hook did: ${entry.installedHookDid}.`);
  process.exitCode = ok ? 0 : 1;
}
