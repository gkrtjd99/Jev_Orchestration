#!/usr/bin/env node
// The experiment-only patch of arm L (PROTOCOL.md section 2). It never changes the repository's orchestration/.
//   node patch-arm-l.mjs --work <dir>            copies orchestration/ to <work>/cost-exp-orchestration-L, patches the copy
//   node patch-arm-l.mjs --verify --work <dir>   exits 1 when the copy or the repository is not what patch.json records
//                                                (the patched file, the copy's tree and the WHOLE repository product tree)
//
// Written, all below --work and nowhere else:
//   <work>/cost-exp-orchestration-L/     a copy of orchestration/ (without node_modules, env files, state and logs)
//                                        in which exactly the lines of PATCHES are replaced
//   <work>/cost-exp-arm-L/patch.json     which rules were disabled, and the SHA-256 of each patched file before and after
// The tool stops (exit 1) and removes the copy when a line to replace does not occur exactly once in its file, or
// when any other file of the copy differs from the repository's.
//
// What the patch is, and why it is this small. The product decides in eligibleProfiles (src/optimizer.mjs) which
// profiles a delegation may be rewritten to. One line there raises the minimum slot to "standard" when the judge's
// answers are uncertain (a confidence below config.minimumConfidence, 0.55), when risk is not "normal", or when an
// implement task is "broad"; every light profile is then rejected as "minimum-model-policy", and with a registry
// that enables only the light entry nothing is left and the delegation is deferred (no_compatible_profile). That
// line is the only thing between such a delegation and a light profile:
//   * targetPolicy only orders the candidates (policyDistance) and is recorded as route.policyTarget; it rejects nothing.
//     Under the patch it still says "standard" for these delegations, and the route still records that.
//   * minimum-reasoning-policy does not reject the light xhigh profile (its intents reach "deep").
//   * light-work-requires-deep-effort and max-not-authorized stay: they are why the product picks xhigh on light.
// Kept as they are: plan -> strategic, review -> standard, the light minimum for anything that is not a small
// mechanical research task, every effort rule, the availability rule.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PRODUCT_DIR = path.join(here, '..', '..', '..', 'orchestration');
export const COPY_NAME = 'cost-exp-orchestration-L';
export const ARM_L_DIR = 'cost-exp-arm-L';
export const PATCH_RECORD = 'patch.json';

export const PATCHES = Object.freeze([
  Object.freeze({
    file: 'src/optimizer.mjs', function: 'eligibleProfiles',
    before: "  else if(f.risk!=='normal'||f.uncertain||f.role==='review'||(f.role==='implement'&&f.complexity==='broad'))minSlot=2;",
    after: "  else if(f.role==='review')minSlot=2;",
    disabledRules: Object.freeze([
      'minimum-model-policy: an uncertain classification (a judge confidence below minimumConfidence) requires at least the standard slot',
      'minimum-model-policy: risk other than "normal" requires at least the standard slot',
      'minimum-model-policy: a "broad" implement task requires at least the standard slot',
    ]),
  }),
]);

const fail = (message, code = 1) => Object.assign(new Error(message), { exitCode: code });
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
// Never copied (and never read): dependencies, env files other than the example, hook state, logs, Finder files.
const skipped = (name) => name === 'node_modules' || name === '.DS_Store' || name === '.jev-state' || name === '.git' || name.endsWith('.log') || (/^\.env(\..*)?$/.test(name) && name !== '.env.example');

/** Relative paths of the files below dir that the copy carries, sorted. Links are refused. */
export function listFiles(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (skipped(entry.name)) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw fail(`${rel} is a link: not copied`);
    if (entry.isDirectory()) out.push(...listFiles(dir, rel)); else if (entry.isFile()) out.push(rel);
  }
  return out;
}
/** SHA-256 of "<path>\0<file hash>" lines, sorted by path (the tree hash of ../taskset-2/FROZEN.json). */
export function treeHash(dir, files = listFiles(dir)) {
  return sha256(files.map((rel) => `${rel}\0${sha256(fs.readFileSync(path.join(dir, rel)))}\n`).join(''));
}

/** The patched text of one file. Throws unless every line to replace occurs exactly once. Pure. */
export function applyPatches(file, text, patches = PATCHES) {
  let out = text;
  for (const patch of patches.filter((p) => p.file === file)) {
    const lines = text.split('\n').filter((line) => line === patch.before).length;
    const occurrences = text.split(patch.before).length - 1;
    if (lines !== 1 || occurrences !== 1) throw fail(`${file}: the line to replace in ${patch.function} occurs ${occurrences} time(s) (${lines} as a whole line), expected exactly once. The product changed: read the function again before patching`);
    out = out.split('\n').map((line) => (line === patch.before ? patch.after : line)).join('\n');
  }
  return out;
}

function checkedWork(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw fail('--work must be an absolute path', 2);
  let work;
  try { work = fs.realpathSync(dir); } catch { throw fail('--work must be an existing directory', 2); }
  if (!fs.statSync(work).isDirectory()) throw fail('--work must be an existing directory', 2);
  const within = (base, target) => { const rel = path.relative(base, target); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
  if (within(work, fs.realpathSync(os.homedir()))) throw fail('--work must not be the home directory or a folder that contains it', 2);
  if (within(fs.realpathSync(path.join(PRODUCT_DIR, '..')), work)) throw fail('--work must not be inside the repository', 2);
  return work;
}

/** Copies the product to <work>/cost-exp-orchestration-L, patches the copy and writes the record. */
export function patchArmL({ work: workDir, source = PRODUCT_DIR, patches = PATCHES }) {
  const work = checkedWork(workDir);
  const copy = path.join(work, COPY_NAME);
  if (fs.existsSync(copy)) throw fail(`${copy} already exists: remove it first (a copy is patched exactly once)`);
  const files = listFiles(source);
  const sourceTree = treeHash(source, files);
  try {
    for (const rel of files) {
      fs.mkdirSync(path.dirname(path.join(copy, rel)), { recursive: true });
      fs.copyFileSync(path.join(source, rel), path.join(copy, rel));
    }
    const patched = [];
    for (const file of [...new Set(patches.map((p) => p.file))]) {
      const before = fs.readFileSync(path.join(copy, file), 'utf8');
      const after = applyPatches(file, before, patches);
      fs.writeFileSync(path.join(copy, file), after);
      patched.push({ file, sha256Before: sha256(before), sha256After: sha256(after),
        replacements: patches.filter((p) => p.file === file).map((p) => ({ function: p.function, before: p.before, after: p.after, disabledRules: [...p.disabledRules] })) });
    }
    const others = files.filter((rel) => !patched.some((p) => p.file === rel));
    for (const rel of others) if (sha256(fs.readFileSync(path.join(copy, rel))) !== sha256(fs.readFileSync(path.join(source, rel)))) throw fail(`${rel} of the copy differs from the repository`);
    if (treeHash(source, files) !== sourceTree) throw fail('the repository product changed while it was copied');
    const record = {
      schema: 1, experiment: 'cost-exp', arm: 'L', copy: COPY_NAME,
      note: 'Experiment-only. The patched copy is installed into the disposable home of arm L and nowhere else. Arm L is therefore not the behaviour of the product but of the product with these rules disabled.',
      productVersion: JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8')).version ?? null,
      disabledRules: patches.flatMap((p) => [...p.disabledRules]),
      patched,
      unpatchedFiles: { files: others.length, sha256: treeHash(copy, others), identicalToRepository: true },
      repositoryTree: { files: files.length, sha256: sourceTree },
      copyTree: { files: files.length, sha256: treeHash(copy, files) },
    };
    fs.mkdirSync(path.join(work, ARM_L_DIR), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(work, ARM_L_DIR, PATCH_RECORD), JSON.stringify(record, null, 2) + '\n');
    return record;
  } catch (error) {
    fs.rmSync(copy, { recursive: true, force: true });
    throw error;
  }
}

/** The stored record, or throws when it is missing. */
export function readPatchRecord(work) {
  try { return JSON.parse(fs.readFileSync(path.join(work, ARM_L_DIR, PATCH_RECORD), 'utf8')); } catch { throw fail(`${path.join(work, ARM_L_DIR, PATCH_RECORD)} is missing: run patch-arm-l.mjs --work ${work} first`); }
}

/** Differences between the record, the copy and the repository; empty when all three agree. */
export function verifyPatch({ work, source = PRODUCT_DIR, record = readPatchRecord(work) }) {
  const problems = [];
  const copy = path.join(work, COPY_NAME);
  const hashOf = (file) => { try { return sha256(fs.readFileSync(file)); } catch { return null; } };
  if (record.copy !== COPY_NAME || !Array.isArray(record.patched) || record.patched.length === 0) return ['patch.json is not a record of this tool'];
  for (const entry of record.patched) {
    if (hashOf(path.join(source, entry.file)) !== entry.sha256Before) problems.push(`${entry.file} of the repository is not the file that was patched (the product changed after the copy was made)`);
    if (hashOf(path.join(copy, entry.file)) !== entry.sha256After) problems.push(`${entry.file} of the copy is not the patched file`);
  }
  let files = null;
  try { files = listFiles(copy); } catch { problems.push(`${copy} cannot be read`); }
  if (files && treeHash(copy, files) !== record.copyTree?.sha256) problems.push('the copy is not the tree that patch.json records');
  // The whole repository product, not only the patched file: arm R is installed from the repository and arm L from
  // the copy, so any product file that changed after the copy was made is a second difference between R and L.
  let now = null;
  try { now = listFiles(source); } catch { problems.push('the repository product cannot be read'); }
  if (now && treeHash(source, now) !== record.repositoryTree?.sha256) {
    const patched = new Set(record.patched.map((entry) => entry.file));
    const have = new Set(files ?? []);
    const differing = [...new Set([...now, ...(files ?? [])])].filter((rel) => !patched.has(rel))
      .filter((rel) => !now.includes(rel) || !have.has(rel) || hashOf(path.join(source, rel)) !== hashOf(path.join(copy, rel))).sort();
    problems.push(`the repository product is not the tree that was copied (the product changed after the copy was made${differing.length ? `: ${differing.slice(0, 5).join(', ')}${differing.length > 5 ? `, and ${differing.length - 5} more` : ''}` : ''}). Arm R and arm L would differ in more than the patch: remove the copy and run patch-arm-l.mjs again`);
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const argv = process.argv.slice(2);
    const verify = argv.includes('--verify');
    const rest = argv.filter((a) => a !== '--verify');
    if (rest.length !== 2 || rest[0] !== '--work') throw fail('usage: patch-arm-l.mjs [--verify] --work <absolute dir>', 2);
    if (verify) {
      const work = checkedWork(rest[1]);
      const record = readPatchRecord(work);
      const problems = verifyPatch({ work, record });
      console.log(JSON.stringify({ ok: problems.length === 0, problems, disabledRules: record.disabledRules, patched: record.patched.map(({ file, sha256Before, sha256After }) => ({ file, sha256Before, sha256After })) }, null, 2));
      process.exitCode = problems.length === 0 ? 0 : 1;
    } else console.log(JSON.stringify(patchArmL({ work: rest[1] }), null, 2));
  } catch (error) {
    console.error(error.exitCode ? error.message : (error.code ?? error.message));
    process.exitCode = error.exitCode ?? 1;
  }
}
