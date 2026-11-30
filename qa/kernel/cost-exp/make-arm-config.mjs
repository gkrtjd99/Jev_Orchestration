#!/usr/bin/env node
// Arm configuration for the cost experiment (arms R and L; arm N has no hooks and needs nothing).
//
//   node make-arm-config.mjs --arm R|L --work <dir> --config <installed config.json> [--env <installed .env>]
//                            --confirm-availability <backend> [--confirm-availability <backend> ...]
//                            [--declare <backend>=<model id> ...] [--allow-undeclared] [--allow-other-base]
//   node make-arm-config.mjs --verify --arm R|L --work <dir> --config <installed config.json>
//
// Same behaviour as ../routing-exp/make-arm-config.mjs (read its header: the three reasons to stop, why the
// installer runs twice, what is declared, how the .env is handled). The registry rules, the env lines, the
// declarations and the check of an installed config are IMPORTED from there, not copied. What is different here:
//   * the work folders are <work>/cost-exp-arm-<R|L>/ (registry.json, env-lines.txt, summary.json) and the
//     registry revision ends in "+cost-exp-arm-<R|L>"
//   * arm L is installed from the PATCHED copy of the product (patch-arm-l.mjs, PROTOCOL.md section 2):
//       - without --verify the tool stops (exit 1) unless <work>/cost-exp-arm-L/patch.json exists and the copy,
//         the record and the repository agree; summary.json carries the patch (disabled rules, hashes before/after)
//       - with --verify it also reads the hook runtime that the installer put below the disposable home and
//         requires the patched files there to be the patched ones (arm L) or the repository's (arm R), and every
//         other file of that runtime to be the repository's, byte for byte, in both arms
//       - with --verify, for an arm prepared from the run-2 base, a TYPESAFE_API_KEY in this process's environment
//         is a problem (environmentKeyProblem): in run 2 the key is the one in the installed .env
//   * the base registry is ../routing-exp/base-registry.json (pre-registered there; nothing is regenerated here)
//     for run 1, or base-registry-run2.json of this folder for run 2 (RUN2.md). Nothing is chosen on the command
//     line: the installed registry is recognised by its content (committedBaseRun), run 1 exactly as the first
//     experiment's tool decides it, run 2 by equality with the committed file. summary.json records which.
//
// The order for one arm (README.arm.md has the exact commands):
//   0. (arm L only) patch-arm-l.mjs --work <work>
//   1. <product>/scripts/install.mjs --home <work>/home-x --project <work>/arm-x --runtime claude --env-file <private env> --registry <base registry of the run> --yes
//   2. make-arm-config.mjs --arm X --work <work> --config <work>/home-x/.config/jev-hooks/config.json --env <work>/home-x/.config/jev-hooks/.env --confirm-availability sonnet --confirm-availability opus
//   3. <product>/scripts/install.mjs --home <work>/home-x --project <work>/arm-x --runtime claude --registry <work>/cost-exp-arm-X/registry.json --yes
//   4. make-arm-config.mjs --verify --arm X --work <work> --config <work>/home-x/.config/jev-hooks/config.json
//   5. project-hooks.mjs --work <work> --home <work>/home-x --project <work>/arm-x
// <product> is the repository's orchestration/ for arm R and <work>/cost-exp-orchestration-L for arm L, in BOTH installs.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRegistry, profileCatalog } from '../../../orchestration/src/catalog.mjs';
import { armRegistry, applyEnvLines, verifyInstalled, isCommittedBase, overridingEnvNames, keyFromEnvironment, DECLARED_IDS, ENV_LINES, EVALUATION_CONTEXT } from '../routing-exp/make-arm-config.mjs';
import { ARM_L_DIR, COPY_NAME, PATCH_RECORD, PRODUCT_DIR, readPatchRecord, verifyPatch } from './patch-arm-l.mjs';

export { applyEnvLines, verifyInstalled, isCommittedBase, overridingEnvNames, keyFromEnvironment, DECLARED_IDS, ENV_LINES, EVALUATION_CONTEXT };
export const ARMS = Object.freeze(['R', 'L']);
export const armDir = (arm) => `cost-exp-arm-${arm}`;
const fail = (message, code = 2) => Object.assign(new Error(message), { exitCode: code });
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const RUN2_BASE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'base-registry-run2.json');

/**
 * Which pre-registered base an installed registry is: 1 (../routing-exp/base-registry.json, decided by the first
 * experiment's isCommittedBase, unchanged), 2 (base-registry-run2.json, RUN2.md: equal to the committed file once
 * both are validated) or null (neither).
 */
export function committedBaseRun(registry) {
  if (isCommittedBase(registry)) return 1;
  try {
    const run2 = JSON.parse(fs.readFileSync(RUN2_BASE_FILE, 'utf8'));
    return JSON.stringify(validateRegistry(structuredClone(registry))) === JSON.stringify(validateRegistry(run2)) ? 2 : null;
  } catch { return null; }
}

/**
 * Run 2 only (RUN2.md): the judge key lives in the installed .env, and the hook's loader takes a TYPESAFE_API_KEY
 * of its environment BEFORE that file. The first experiment's overridingEnvNames leaves the key out (in run 1 the
 * key was expected in the environment), so --verify adds this for an arm prepared from the run-2 base. Names only.
 * It sees the environment of THIS process, which is not necessarily the one the desktop app starts hooks in.
 */
export function environmentKeyProblem(baseRun, env = process.env) {
  if (baseRun !== 2 || !keyFromEnvironment(env)) return null;
  return 'this process has TYPESAFE_API_KEY in its environment (name only). In run 2 the key is the one in the installed .env; a hook started from an environment with that variable sends the variable instead. Unset it here and in the environment the desktop app starts from';
}

/** The arm's registry: the first experiment's rule, with this experiment's revision. Pure. */
export function costArmRegistry(installed, arm, declarations = DECLARED_IDS, options = {}) {
  const result = armRegistry(installed, arm, declarations, options);
  // Profile ids and fingerprints hash the model entry, never the registry revision, so `profiles` stays valid.
  result.registry.revision = `${installed.revision}+${armDir(arm)}`;
  validateRegistry(result.registry);
  return result;
}

/** What summary.json says about the patch of arm L (no path of this machine in it). */
export function patchSummary(record) {
  return { experimentOnly: true, copy: record.copy, productVersion: record.productVersion ?? null, disabledRules: [...record.disabledRules],
    patched: record.patched.map(({ file, sha256Before, sha256After, replacements }) => ({ file, sha256Before, sha256After, replacements: replacements.map(({ function: fn, before, after }) => ({ function: fn, before, after })) })),
    copyTree: record.copyTree, repositoryTree: record.repositoryTree };
}

/**
 * The hook runtime as the installer left it below a disposable home (<home>/.local/share/jev-hooks/<version>/):
 * EVERY file of it, not only the patched one. `expect` is 'patched' (arm L: the patched files are the patched ones
 * and every other file is the repository's) or 'repository' (arm R: every file is the repository's). A file the
 * repository product does not have is a problem too. Returns problems; empty when every installed runtime carries
 * the expected bytes.
 */
export function verifyInstalledRuntime(home, record, expect, source = PRODUCT_DIR) {
  const problems = [];
  const share = path.join(home, '.local', 'share', 'jev-hooks');
  let versions = [];
  try { versions = fs.readdirSync(share, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort(); } catch { /* reported below */ }
  if (versions.length === 0) return [`no installed hook runtime below ${share}`];
  const hashOf = (file) => { try { return sha256(fs.readFileSync(file)); } catch { return null; } };
  const files = record ? record.patched.map((entry) => ({ file: entry.file, patched: entry.sha256After, before: entry.sha256Before })) : [];
  if (expect === 'patched' && files.length === 0) return ['no patch record: the installed runtime of arm L cannot be checked'];
  const patchedFiles = new Set(files.map((f) => f.file));
  // The whole runtime, not one file: the installer copies every *.mjs below src/ and bin/ of the product it is run
  // from (orchestration/src/install.mjs), and nothing else, into <home>/.local/share/jev-hooks/<version>/.
  let product = null;
  try { product = RUNTIME_DIRS.flatMap((dir) => runtimeFiles(source, dir)).sort(); } catch { problems.push('the repository product cannot be read: the installed hook runtime cannot be compared with it'); }
  for (const version of versions) {
    for (const { file, patched, before } of files) {
      const installed = hashOf(path.join(share, version, file));
      if (expect === 'patched') {
        if (installed !== patched) problems.push(`${version}/${file} of the installed hook runtime is not the patched file${installed === before ? ' (it is the unpatched product: arm L was installed from the repository, not from the patched copy)' : ''}`);
      } else if (installed === patched) problems.push(`${version}/${file} of the installed hook runtime is the PATCHED file: arm R must be installed from the repository's orchestration/`);
    }
    if (product === null) continue;
    let installedFiles = [];
    try { installedFiles = allFiles(path.join(share, version)); } catch { problems.push(`${version} of the installed hook runtime cannot be listed`); continue; }
    // Every other file must be the repository's, byte for byte, in both arms (arm L = the product plus exactly the
    // patch); in arm R the patchable files too, with or without a record.
    const other = [];
    for (const file of product) {
      if (expect === 'patched' && patchedFiles.has(file)) continue;
      if (hashOf(path.join(share, version, file)) !== hashOf(path.join(source, file))) other.push(file);
    }
    const extra = installedFiles.filter((file) => !product.includes(file));
    for (const file of other.slice(0, 5)) problems.push(`${version}/${file} of the installed hook runtime is not the repository's file`);
    if (other.length > 5) problems.push(`${version}: ${other.length - 5} more file(s) of the installed hook runtime are not the repository's`);
    if (extra.length) problems.push(`${version}: the installed hook runtime holds ${extra.length} file(s) the repository product does not have: ${extra.slice(0, 5).join(', ')}`);
  }
  return [...new Set(problems)];
}
const RUNTIME_DIRS = ['src', 'bin'];
/** Every file below dir, as paths relative to dir with '/' separators, sorted. */
function allFiles(dir, prefix = '') {
  return fs.readdirSync(path.join(dir, prefix), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) => { const rel = prefix ? `${prefix}/${entry.name}` : entry.name; return entry.isDirectory() ? allFiles(dir, rel) : [rel]; });
}
/** The files the installer copies from one product folder: every *.mjs below it, recursively. */
const runtimeFiles = (source, dir) => allFiles(path.join(source, dir)).filter((name) => name.endsWith('.mjs')).map((name) => `${dir}/${name}`);

// ---------------------------------------------------------------- paths (as in the first experiment's tool)
function realOf(target) {
  let current = path.resolve(target);
  const tail = [];
  for (;;) {
    try { return path.join(fs.realpathSync(current), ...tail); } catch (error) {
      if (error.code !== 'ENOENT' || path.dirname(current) === current) throw error;
      tail.unshift(path.basename(current));
      current = path.dirname(current);
    }
  }
}
const below = (base, target) => { const rel = path.relative(base, target); return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel); };
function checkedWork(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw fail('--work must be an absolute path');
  let work;
  try { work = fs.realpathSync(dir); } catch { throw fail('--work must be an existing directory'); }
  if (!fs.statSync(work).isDirectory()) throw fail('--work must be an existing directory');
  const home = realOf(os.homedir());
  if (work === home || below(work, home)) throw fail('--work must not be the home directory or a folder that contains it');
  return work;
}
function inside(work, file, option) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw fail(`${option} must be an absolute path`);
  const real = realOf(file);
  if (!below(work, real)) throw fail(`${option} must be below --work: this tool reads and writes a disposable install only`);
  for (const guarded of [path.join(os.homedir(), '.config'), path.join(os.homedir(), '.claude')].map(realOf)) {
    if (real === guarded || below(guarded, real)) throw fail(`${option} points into the real home configuration`);
  }
  return real;
}
function regularFile(file, option) {
  let stat;
  try { stat = fs.lstatSync(file); } catch { throw fail(`${option}: no such file`, 1); }
  if (stat.isSymbolicLink() || !stat.isFile()) throw fail(`${option} must be a regular file, not a link`);
  return stat;
}
function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try { fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' }); fs.renameSync(tmp, file); } finally { fs.rmSync(tmp, { force: true }); }
}

// ---------------------------------------------------------------- CLI
function parseArgs(argv) {
  const args = { declare: [], confirm: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i].replace(/^--/, '');
    if (key === 'verify') { args.verify = true; continue; }
    if (key === 'allow-undeclared') { args.allowUndeclared = true; continue; }
    if (key === 'allow-other-base') { args.allowOtherBase = true; continue; }
    const value = argv[i + 1];
    if (!argv[i].startsWith('--') || value === undefined) throw fail(`option ${argv[i]} needs a value`);
    i += 1;
    if (key === 'declare') args.declare.push(value);
    else if (key === 'confirm-availability') args.confirm.push(value);
    else if (['arm', 'work', 'config', 'env'].includes(key) && !(key in args)) args[key] = value;
    else throw fail(`unknown or repeated option --${key}`);
  }
  return args;
}

/** The patch record of <work>, checked against the copy and the repository; throws (exit 1) when anything is off. */
function checkedPatch(work) {
  let record;
  try { record = readPatchRecord(work); } catch { throw fail(`arm L is installed from the patched copy, and ${path.join(work, ARM_L_DIR, PATCH_RECORD)} is missing: run patch-arm-l.mjs --work ${work} first`, 1); }
  const problems = verifyPatch({ work, record });
  if (problems.length) throw fail(`arm L: the patched copy is not what patch.json records: ${problems.join('; ')}. Remove ${path.join(work, COPY_NAME)} and run patch-arm-l.mjs again`, 1);
  return record;
}

export function main(argv) {
  const args = parseArgs(argv);
  if (!ARMS.includes(args.arm)) throw fail('--arm must be R or L (arm N installs nothing)');
  const work = checkedWork(args.work);
  const configFile = inside(work, args.config, '--config');
  regularFile(configFile, '--config');
  const declarations = { ...DECLARED_IDS };
  const typed = [];
  for (const text of args.declare) {
    const match = /^([A-Za-z0-9_./:[\]-]{1,160})=([A-Za-z0-9][A-Za-z0-9._:@-]{0,79})$/.exec(text);
    if (!match) throw fail('--declare takes <backend>=<model id>');
    declarations[match[1]] = match[2];
    typed.push({ backend: match[1], id: match[2] });
  }
  let config;
  try { config = JSON.parse(fs.readFileSync(configFile, 'utf8')); } catch { throw fail('--config is not JSON', 1); }
  const outDir = path.join(work, armDir(args.arm));
  const registryFile = path.join(outDir, 'registry.json');
  const product = args.arm === 'L' ? path.join(work, COPY_NAME) : fs.realpathSync(PRODUCT_DIR);
  // <home>/.config/jev-hooks/config.json -> <home>
  const home = path.dirname(path.dirname(path.dirname(configFile)));

  if (args.verify) {
    let stored;
    try { stored = JSON.parse(fs.readFileSync(registryFile, 'utf8')); } catch { throw fail(`${registryFile} is missing: run make-arm-config.mjs without --verify first`, 1); }
    const profiles = profileCatalog(validateRegistry(stored), 'claude').map((p) => ({ profileId: p.profileId, fingerprint: p.fingerprint }));
    const problems = verifyInstalled(config, { registry: stored, profiles });
    const files = Object.values(config.installedProfiles?.claude ?? {}).map((record) => path.basename(record.path)).sort();
    const envNames = overridingEnvNames();
    const egress = config.safety?.allowEgress === true;
    if (!egress) problems.push('JEV_ALLOW_EGRESS is not true in this install: no judge is called and nothing is routed');
    if (envNames.length) problems.push(`this process has environment variables the hook reads before the arm's .env: ${envNames.join(', ')} (names only). Unset them in the environment the desktop app starts from`);
    // Which run this arm was prepared for is what summary.json recorded when the arm registry was written.
    let baseRun = null;
    try { baseRun = JSON.parse(fs.readFileSync(path.join(outDir, 'summary.json'), 'utf8')).baseRegistry?.run ?? null; } catch { /* run unknown: the check of run 2 does not apply */ }
    const keyProblem = environmentKeyProblem(baseRun);
    if (keyProblem) problems.push(keyProblem);
    // The hook runtime the installer copied: patched for arm L, the repository's for arm R.
    let record = null, patch = null;
    if (args.arm === 'L') {
      try { record = readPatchRecord(work); } catch { problems.push(`${path.join(work, ARM_L_DIR, PATCH_RECORD)} is missing`); }
      if (record) { problems.push(...verifyPatch({ work, record })); patch = patchSummary(record); }
    } else { try { record = readPatchRecord(work); } catch { record = null; } }
    problems.push(...verifyInstalledRuntime(home, record, args.arm === 'L' ? 'patched' : 'repository'));
    console.log(JSON.stringify({ arm: args.arm, ok: problems.length === 0, problems, stateDir: config.stateDir, allowedProjects: config.allowedProjects,
      baseRun, mode: config.mode ?? null, egressAllowed: egress, requireConfirmedAvailability: config.optimization?.requireConfirmedAvailability ?? null,
      enabledClaudeEntries: (config.registry?.models ?? []).filter((m) => m.runtime === 'claude' && m.enabled).map((m) => ({ registryEntry: m.id, slot: m.slot, backend: m.backend, availability: m.availability, resolvesTo: m.resolvesTo ?? null })),
      overridingEnvironmentNames: envNames, keyFromEnvironment: keyFromEnvironment(), judges: Object.fromEntries(Object.entries(config.kernel?.points ?? {}).map(([id, point]) => [id, { mode: point.mode, judges: point.judges }])),
      hookRuntime: args.arm === 'L' ? 'patched copy' : 'repository product', patch,
      profileFiles: files }, null, 2));
    return problems.length === 0 ? 0 : 1;
  }

  // Every path is checked before anything else, and nothing is written until every check below has passed.
  let envFile = null;
  if (args.env !== undefined) {
    envFile = inside(work, args.env, '--env');
    if (regularFile(envFile, '--env').size > 32768) throw fail('--env is larger than an env file can be');
  }
  for (const backend of args.confirm) if (!/^[A-Za-z0-9_./:[\]-]{1,160}$/.test(backend)) throw fail('--confirm-availability takes a backend name');
  const patchRecord = args.arm === 'L' ? checkedPatch(work) : null;
  const baseRun = committedBaseRun(config.registry);
  const committedBase = baseRun !== null;
  if (!committedBase && !args.allowOtherBase) {
    throw fail('the installed registry is not a pre-registered base (run 1: ../routing-exp/base-registry.json, run 2: base-registry-run2.json of this folder): install with --registry <that file> first (step 1), or pass --allow-other-base and record the deviation (PROTOCOL.md section 8, or the table of RUN2.md for run 2)', 1);
  }
  const result = costArmRegistry(config.registry, args.arm, declarations, { confirm: [...new Set(args.confirm)] });
  if (result.unconfirmed.length) {
    throw fail(`not written: ${result.unconfirmed.map((e) => `${e.registryEntry} (backend ${e.backend}, ${e.availability})`).join(', ')} ${result.unconfirmed.length === 1 ? 'is' : 'are'} enabled but not confirmed. `
      + 'The hook never rewrites a delegation to a profile of an unconfirmed entry, so the arm would not be the arm of the protocol. '
      + `If this account can run ${[...new Set(result.unconfirmed.map((e) => e.backend))].join(' and ')} at the registry's efforts, say so with ${[...new Set(result.unconfirmed.map((e) => `--confirm-availability ${e.backend}`))].join(' ')}.`, 1);
  }
  if (result.undeclaredEnabled.length && !args.allowUndeclared) {
    throw fail(`not written: ${result.undeclaredEnabled.map((e) => `${e.registryEntry} (backend ${e.backend})`).join(', ')} ${result.undeclaredEnabled.length === 1 ? 'has' : 'have'} no declared model id. `
      + 'Runs of such an entry become evaluation rows only if the host records exactly the backend string. Declare the id with --declare <backend>=<model id>, or pass --allow-undeclared.', 1);
  }
  const before = new Map(Object.entries(config.installedProfiles?.claude ?? {}).map(([id, record]) => [id, record.fingerprint]));
  const changed = result.profiles.filter((p) => before.has(p.profileId) && before.get(p.profileId) !== p.fingerprint).map((p) => p.profileId);
  const added = result.profiles.filter((p) => !before.has(p.profileId)).map((p) => p.profileId);
  const removed = [...before.keys()].filter((id) => !result.profiles.some((p) => p.profileId === id));
  const reinstallRequired = changed.length > 0 || added.length > 0 || removed.length > 0 || JSON.stringify(config.registry) !== JSON.stringify(result.registry);

  writePrivate(registryFile, JSON.stringify(result.registry, null, 2) + '\n');
  writePrivate(path.join(outDir, 'env-lines.txt'), Object.entries(ENV_LINES).map(([key, value]) => `${key}=${value}`).join('\n') + '\n');
  let env = { edited: false };
  if (envFile !== null) {
    const edit = applyEnvLines(fs.readFileSync(envFile, 'utf8'));
    writePrivate(envFile, edit.text);
    env = { edited: true, file: envFile, replaced: edit.replaced, appended: edit.appended, duplicatesDropped: edit.duplicatesDropped };
  }
  const summary = {
    experiment: 'cost-exp', arm: args.arm, evaluationContext: EVALUATION_CONTEXT, envLines: ENV_LINES, env,
    registryFile, registryRevision: result.registry.revision,
    baseRegistry: { isCommittedBase: committedBase, run: baseRun, allowOtherBase: args.allowOtherBase === true, revision: config.registry?.revision ?? null },
    availability: { confirmedOnCommandLine: [...new Set(args.confirm)], entries: result.confirmed,
      statement: 'typed by whoever ran this tool: this account can run these backends at the efforts of the registry' },
    declared: result.declared, typedDeclarations: typed, notDeclared: result.notDeclared, allowUndeclared: args.allowUndeclared === true, removedPlaceholders: result.removedPlaceholders,
    lowestEnabledClaude: result.lowest, disabled: result.disabled,
    enabledClaudeEntries: result.registry.models.filter((m) => m.runtime === 'claude' && m.enabled).map((m) => ({ registryEntry: m.id, slot: m.slot, model: m.model, backend: m.backend, availability: m.availability, roles: m.roles, resolvesTo: m.resolvesTo ?? null })),
    reinstallRequired, profilesWithChangedFingerprint: changed, profilesToAdd: added, profilesToRemove: removed,
    profileFiles: result.profiles.map((p) => p.file).sort(),
    // Arm L only: the experiment-only patch of the product this arm is installed from (PROTOCOL.md section 2).
    installFrom: args.arm === 'L' ? 'patched copy' : 'repository product',
    patch: patchRecord ? patchSummary(patchRecord) : null,
    next: [
      `node ${path.join(product, 'scripts', 'install.mjs')} --home ${home} --project <this arm's project copy> --runtime claude --registry ${registryFile} --yes`,
      `node ${path.join(path.dirname(fileURLToPath(import.meta.url)), 'make-arm-config.mjs')} --verify --arm ${args.arm} --work ${work} --config ${configFile}`,
    ],
  };
  writePrivate(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
  for (const entry of result.undeclaredEnabled) {
    console.error(`note (--allow-undeclared): ${entry.registryEntry} (backend ${entry.backend}) has no declared id. Its runs become evaluation rows only if the host records exactly "${entry.backend}".`);
  }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (error) {
    console.error(error.exitCode ? error.message : (error.code ?? error.message));
    process.exitCode = error.exitCode ?? 1;
  }
}
