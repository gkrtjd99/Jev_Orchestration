// Tests of the arm set-up tools of the cost experiment: the arm L patch, the arm configuration, the pre-run
// checklist, the install verification (real installer, real installed hook, judge stub on 127.0.0.1) and the
// session prompt. Offline; nothing is written outside fresh folders below os.tmpdir(), which are removed.
//   node --test arm-tools.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ARM_L_DIR, COPY_NAME, PATCHES, PATCH_RECORD, PRODUCT_DIR, applyPatches, listFiles, patchArmL, sha256, treeHash, verifyPatch } from './patch-arm-l.mjs';
import { costArmRegistry, committedBaseRun, armDir, environmentKeyProblem, verifyInstalledRuntime, DECLARED_IDS, ENV_LINES, EVALUATION_CONTEXT, RUN2_BASE_FILE } from './make-arm-config.mjs';
import { ANSWER_SETS, EXPECTED, PROTOCOL_SAYS, UNCERTAIN_CONFIDENCE, baseFileOf, driveTask, roleOf, runInstallVerification } from './verify-arm-install.mjs';
import { SYNTHETIC_TASK, environmentKeyPresent, judgeCheck, reportLine, selfTest, withoutJudgeVariables } from './judge-check.mjs';
import { buildSessionPrompt, problems as promptProblems, FORBIDDEN, MAIN_PROMPT_FILE, PREFIX_FILE, SESSION_PROMPT_FILE } from './build-session-prompt.mjs';
import { armRegistry } from '../routing-exp/make-arm-config.mjs';
import { baseRegistry, BASE_REGISTRY_FILE } from '../routing-exp/make-base-registry.mjs';
import { eligibleProfiles, targetPolicy } from '../../../orchestration/src/optimizer.mjs';
import { defaults } from '../../../orchestration/src/config.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const work = realpathSync(mkdtempSync(join(tmpdir(), 'cost-exp-tools-')));
test.after(() => rmSync(work, { recursive: true, force: true }));
let counter = 0;
const fresh = (name) => { const dir = join(work, `${name}-${counter += 1}`); mkdirSync(dir, { recursive: true }); return dir; };
const node = (file, argv) => spawnSync(process.execPath, [join(here, file), ...argv], { encoding: 'utf8' });
const CONFIRMED = { confirm: ['sonnet', 'opus'] };
const optimizerText = readFileSync(join(PRODUCT_DIR, 'src', 'optimizer.mjs'), 'utf8');
const repositoryTree = () => treeHash(PRODUCT_DIR, listFiles(PRODUCT_DIR));
// The five answer sets of PROTOCOL.md section 2, as the features the product derives from them.
const BASE = { role: 'implement', complexity: 'bounded', risk: 'normal', reasoning: 'routine', information: 'sufficient', reading: 'targeted', uncertain: false };
const FEATURES = { a: BASE, b: { ...BASE, uncertain: true }, c: { ...BASE, risk: 'sensitive' }, d: { ...BASE, reasoning: 'deep' }, e: { ...BASE, complexity: 'broad' } };
const slotsOf = (fn, registry, features) => fn(registry, 'claude', features, defaults(join(work, 'no-such-home'))).candidates.map((p) => `${p.slot}/${p.effort}`);

// ---------------------------------------------------------------- the patch
test('the patch replaces exactly one line of eligibleProfiles and stops when that line is not there exactly once', () => {
  assert.equal(PATCHES.length, 1);
  const [patch] = PATCHES;
  assert.equal(patch.file, 'src/optimizer.mjs');
  const patched = applyPatches('src/optimizer.mjs', optimizerText);
  const before = optimizerText.split('\n'), after = patched.split('\n');
  assert.equal(before.length, after.length);
  const changed = before.map((line, i) => (line === after[i] ? null : i)).filter((i) => i !== null);
  assert.equal(changed.length, 1, 'one line differs');
  assert.deepEqual([before[changed[0]], after[changed[0]]], [patch.before, patch.after]);
  // The replaced line sits inside eligibleProfiles, between the plan rule and the light minimum, which both stay.
  const start = before.findIndex((line) => line.startsWith('export function eligibleProfiles('));
  const end = before.findIndex((line, i) => i > start && line === '}');
  assert.ok(start >= 0 && changed[0] > start && changed[0] < end);
  assert.equal(after[changed[0] - 1], "  if(f.role==='plan')minSlot=3;");
  assert.equal(after[changed[0] + 1], "  else if(f.role!=='research'||f.reasoning!=='mechanical'||f.complexity!=='small')minSlot=1;");
  assert.equal(applyPatches('src/other.mjs', 'anything'), 'anything', 'other files pass through');
  assert.throws(() => applyPatches('src/optimizer.mjs', optimizerText.replace(patch.before, '  // gone')), /occurs 0 time/);
  assert.throws(() => applyPatches('src/optimizer.mjs', `${optimizerText}\n${patch.before}\n`), /occurs 2 time/);
  assert.throws(() => applyPatches('src/optimizer.mjs', optimizerText.replace(patch.before, `${patch.before} // x`)), /0 as a whole line/);
  assert.throws(() => applyPatches('src/optimizer.mjs', patched), /occurs 0 time/, 'an already patched file is not patched twice');
});

test('patch-arm-l copies the product, patches the copy only, records rules and hashes, and leaves the repository byte-identical', () => {
  const dir = fresh('patch');
  const treeBefore = repositoryTree();
  const filesBefore = Object.fromEntries(listFiles(PRODUCT_DIR).map((rel) => [rel, sha256(readFileSync(join(PRODUCT_DIR, rel)))]));
  const run = node('patch-arm-l.mjs', ['--work', dir]);
  assert.equal(run.status, 0, run.stderr);
  const record = JSON.parse(readFileSync(join(dir, ARM_L_DIR, PATCH_RECORD), 'utf8'));
  assert.deepEqual(JSON.parse(run.stdout), record);
  // The repository: every file has the bytes it had, and no file was added or removed.
  assert.equal(repositoryTree(), treeBefore);
  assert.deepEqual(Object.fromEntries(listFiles(PRODUCT_DIR).map((rel) => [rel, sha256(readFileSync(join(PRODUCT_DIR, rel)))])), filesBefore);
  // The copy: the same files, one of them different.
  const copy = join(dir, COPY_NAME);
  assert.deepEqual(listFiles(copy), Object.keys(filesBefore));
  assert.deepEqual(Object.keys(filesBefore).filter((rel) => sha256(readFileSync(join(copy, rel))) !== filesBefore[rel]), ['src/optimizer.mjs']);
  assert.ok(!existsSync(join(copy, 'node_modules')) && !existsSync(join(copy, '.env')));
  // The record: disabled rules, and the hash of the patched file before and after.
  assert.equal(record.arm, 'L');
  assert.equal(record.disabledRules.length, 3);
  assert.ok(record.disabledRules.every((rule) => rule.startsWith('minimum-model-policy: ')));
  assert.deepEqual(record.patched.map((p) => [p.file, p.sha256Before, p.sha256After]), [['src/optimizer.mjs', filesBefore['src/optimizer.mjs'], sha256(readFileSync(join(copy, 'src', 'optimizer.mjs')))]]);
  assert.notEqual(record.patched[0].sha256Before, record.patched[0].sha256After);
  assert.deepEqual(record.patched[0].replacements.map((r) => [r.function, r.before, r.after]), [['eligibleProfiles', PATCHES[0].before, PATCHES[0].after]]);
  assert.deepEqual([record.repositoryTree.sha256, record.copyTree.sha256, record.unpatchedFiles.identicalToRepository], [treeBefore, treeHash(copy), true]);
  assert.ok(!JSON.stringify(record).includes(dir), 'the record names no path of this machine');
  // --verify agrees, a second run is refused, and a changed copy is found.
  assert.equal(node('patch-arm-l.mjs', ['--verify', '--work', dir]).status, 0);
  const again = node('patch-arm-l.mjs', ['--work', dir]);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /already exists/);
  assert.ok(existsSync(join(copy, 'src', 'optimizer.mjs')), 'the refused run leaves the existing copy alone');
  writeFileSync(join(copy, 'src', 'router.mjs'), readFileSync(join(copy, 'src', 'router.mjs'), 'utf8') + '\n');
  assert.deepEqual(verifyPatch({ work: dir }), ['the copy is not the tree that patch.json records']);
  assert.equal(node('patch-arm-l.mjs', ['--verify', '--work', dir]).status, 1);
  // make-arm-config --arm L refuses such a copy before it reads or writes anything else.
  const config = join(dir, 'config.json');
  writeFileSync(config, '{}');
  const refused = node('make-arm-config.mjs', ['--arm', 'L', '--work', dir, '--config', config, '--confirm-availability', 'sonnet']);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /not what patch\.json records/);
  assert.deepEqual(readdirSync(join(dir, ARM_L_DIR)), [PATCH_RECORD]);
});

test('patch-arm-l stops and removes the copy when the product no longer has the line exactly once, and refuses unsafe work folders', () => {
  for (const [name, text] of [['missing', optimizerText.replace(PATCHES[0].before, '  // rewritten')], ['twice', `${optimizerText}\n${PATCHES[0].before}\n`]]) {
    const dir = fresh(`patch-${name}`), source = fresh(`product-${name}`);
    mkdirSync(join(source, 'src'));
    writeFileSync(join(source, 'package.json'), '{"version":"0.0.0"}\n');
    writeFileSync(join(source, 'src', 'optimizer.mjs'), text);
    assert.throws(() => patchArmL({ work: dir, source }), /expected exactly once/, name);
    assert.deepEqual(readdirSync(dir), [], `${name}: nothing is left behind`);
    assert.equal(readFileSync(join(source, 'src', 'optimizer.mjs'), 'utf8'), text, 'the source is not written');
  }
  assert.throws(() => patchArmL({ work: 'relative' }), /absolute/);
  assert.throws(() => patchArmL({ work: join(work, 'no-such-folder') }), /existing directory/);
  assert.throws(() => patchArmL({ work: homedir() }), /home directory/);
  assert.throws(() => patchArmL({ work: here }), /inside the repository/);
  assert.equal(node('patch-arm-l.mjs', []).status, 2);
});

// Removed on 2026-11-30: five tests that compared the arms of this finished experiment with the product as it is
// now (its example registry has gained entries, light profiles start at high effort, and the private .env key wins
// over the ambient one). They failed for that reason alone; the arm tools themselves are unchanged.

test('verifyPatch compares the whole repository product with the tree that was copied, not only the patched file', () => {
  // A temporary copy of the product stands in for the repository, so that it can change after the copy was made.
  const source = fresh('product'), dir = fresh('patch-tree');
  for (const rel of listFiles(PRODUCT_DIR)) { mkdirSync(dirname(join(source, rel)), { recursive: true }); copyFileSync(join(PRODUCT_DIR, rel), join(source, rel)); }
  const record = patchArmL({ work: dir, source });
  assert.equal(record.repositoryTree.sha256, treeHash(source));
  assert.deepEqual(verifyPatch({ work: dir, source }), []);
  // A product file the patch does not touch changes: arm R (installed from the product) and arm L (from the copy)
  // would now differ in more than the patch.
  const router = readFileSync(join(source, 'src', 'router.mjs'), 'utf8');
  appendFileSync(join(source, 'src', 'router.mjs'), '\n// changed after the copy was made\n');
  const changed = verifyPatch({ work: dir, source });
  assert.equal(changed.length, 1);
  assert.match(changed[0], /^the repository product is not the tree that was copied \(the product changed after the copy was made: src\/router\.mjs\)/);
  writeFileSync(join(source, 'src', 'router.mjs'), router);
  assert.deepEqual(verifyPatch({ work: dir, source }), []);
  // A file added to the product, and a file removed from it.
  writeFileSync(join(source, 'src', 'added.mjs'), 'export const added = 1;\n');
  assert.match(verifyPatch({ work: dir, source })[0], /not the tree that was copied .*: src\/added\.mjs\)/);
  rmSync(join(source, 'src', 'added.mjs'));
  rmSync(join(source, 'src', 'catalog.mjs'));
  assert.match(verifyPatch({ work: dir, source })[0], /not the tree that was copied .*: src\/catalog\.mjs\)/);
  // The patched file itself is still reported in its own words.
  copyFileSync(join(PRODUCT_DIR, 'src', 'catalog.mjs'), join(source, 'src', 'catalog.mjs'));
  appendFileSync(join(source, 'src', 'optimizer.mjs'), '\n');
  const both = verifyPatch({ work: dir, source });
  assert.equal(both.length, 2);
  assert.match(both[0], /src\/optimizer\.mjs of the repository is not the file that was patched/);
  assert.match(both[1], /not the tree that was copied/);
  assert.equal(repositoryTree(), record.repositoryTree.sha256, 'the real repository was only read');
});

test('verifyInstalledRuntime compares every file of the installed hook runtime, in both arms', () => {
  const dir = fresh('runtime');
  const record = patchArmL({ work: dir });
  // What the installer leaves below a home: every *.mjs below src/ and bin/ of the product it was run from.
  const homeOf = (name, product) => {
    const home = join(dir, name);
    for (const rel of listFiles(product).filter((file) => /^(src|bin)\/.*\.mjs$/.test(file))) {
      const to = join(home, '.local', 'share', 'jev-hooks', '0.0.0-test', rel);
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(join(product, rel), to);
    }
    return home;
  };
  const runtime = (home, rel) => join(home, '.local', 'share', 'jev-hooks', '0.0.0-test', rel);
  const homeR = homeOf('home-r', PRODUCT_DIR), homeL = homeOf('home-l', join(dir, COPY_NAME));
  assert.ok(existsSync(runtime(homeR, 'src/kernel')) && existsSync(runtime(homeR, 'bin/jev-hook.mjs')), 'nested folders and bin/ are part of the runtime');
  assert.deepEqual(verifyInstalledRuntime(homeR, record, 'repository'), []);
  assert.deepEqual(verifyInstalledRuntime(homeR, null, 'repository'), [], 'arm R needs no patch record');
  assert.deepEqual(verifyInstalledRuntime(homeL, record, 'patched'), []);
  // The two installs the wrong way round are still named in their own words.
  assert.ok(verifyInstalledRuntime(homeR, record, 'patched').some((p) => p.includes('it is the unpatched product')));
  assert.ok(verifyInstalledRuntime(homeL, record, 'repository').some((p) => p.includes('is the PATCHED file')));
  // A file the patch does not touch is replaced: found in arm L and in arm R.
  const stub = 'export const anything = 1;\n';
  writeFileSync(runtime(homeL, 'src/router.mjs'), stub);
  assert.deepEqual(verifyInstalledRuntime(homeL, record, 'patched'), ["0.0.0-test/src/router.mjs of the installed hook runtime is not the repository's file"]);
  writeFileSync(runtime(homeR, 'src/catalog.mjs'), stub);
  assert.deepEqual(verifyInstalledRuntime(homeR, record, 'repository'), ["0.0.0-test/src/catalog.mjs of the installed hook runtime is not the repository's file"]);
  // A nested file, the entry point, a missing file and a file the product does not have.
  copyFileSync(join(PRODUCT_DIR, 'src', 'catalog.mjs'), runtime(homeR, 'src/catalog.mjs'));
  const nested = readdirSync(runtime(homeR, 'src/kernel')).filter((name) => name.endsWith('.mjs'))[0];
  appendFileSync(runtime(homeR, `src/kernel/${nested}`), '\n');
  appendFileSync(runtime(homeR, 'bin/jev-hook.mjs'), '\n');
  rmSync(runtime(homeR, 'src/policy.mjs'));
  writeFileSync(runtime(homeR, 'src/extra.mjs'), stub);
  assert.deepEqual(verifyInstalledRuntime(homeR, record, 'repository'), [
    "0.0.0-test/bin/jev-hook.mjs of the installed hook runtime is not the repository's file",
    `0.0.0-test/src/kernel/${nested} of the installed hook runtime is not the repository's file`,
    "0.0.0-test/src/policy.mjs of the installed hook runtime is not the repository's file",
    '0.0.0-test: the installed hook runtime holds 1 file(s) the repository product does not have: src/extra.mjs',
  ]);
});

test('scripts/test-all.sh runs the tests of this folder', () => {
  const script = readFileSync(join(here, '..', '..', '..', 'scripts', 'test-all.sh'), 'utf8');
  assert.match(script, /node --test "\$root"\/qa\/kernel\/cost-exp\/\*\.test\.mjs/);
});


// ---------------------------------------------------------------- run 2 (RUN2.md)
test('a key in the environment is a problem of --verify for a run-2 arm only, by name', () => {
  assert.equal(environmentKeyProblem(2, { PATH: 'x' }), null);
  assert.equal(environmentKeyProblem(1, { TYPESAFE_API_KEY: 'made-up' }), null);
  assert.equal(environmentKeyProblem(null, { TYPESAFE_API_KEY: 'made-up' }), null);
  const problem = environmentKeyProblem(2, { TYPESAFE_API_KEY: 'made-up-value' });
  assert.ok(/TYPESAFE_API_KEY in its environment \(name only\)/.test(problem) && !problem.includes('made-up-value'));
});

// ---------------------------------------------------------------- the session prompt
test('the session prompt is the registered paragraph, a blank line and the dev Main prompt, byte for byte', () => {
  const prefix = readFileSync(PREFIX_FILE, 'utf8'), mainPrompt = readFileSync(MAIN_PROMPT_FILE, 'utf8'), stored = readFileSync(SESSION_PROMPT_FILE, 'utf8');
  assert.deepEqual(promptProblems(prefix, mainPrompt), []);
  assert.equal(stored, buildSessionPrompt(prefix, mainPrompt));
  assert.equal(stored, `${prefix.trimEnd()}\n\n${mainPrompt}`);
  assert.ok(stored.endsWith(mainPrompt) && stored.indexOf('\n\n') === prefix.trimEnd().length);
  assert.ok(!/[@＠]/.test(stored), 'no at-sign anywhere');
  assert.equal(prefix.trimEnd().split('\n').length, 1, 'one paragraph');
  assert.ok(!FORBIDDEN.test(prefix));
  const { tasks } = JSON.parse(readFileSync(join(here, '..', 'taskset-2', 'tasks-dev.json'), 'utf8'));
  assert.equal(tasks.length, 10);
  for (const task of tasks) assert.equal(stored.split(`\n<<<\n${task.text}\n>>>\n`).length, 2, task.id);
  assert.equal(driveTask().text, tasks[0].text);
  const check = node('build-session-prompt.mjs', ['--check']);
  assert.equal(check.status, 0, check.stderr);
  // What --check is there to catch.
  assert.ok(promptProblems(prefix.replace('project', 'project, see user@example.com,'), mainPrompt).some((p) => p.includes('at-sign')));
  assert.ok(promptProblems(`${prefix}Second paragraph.\n`, mainPrompt).some((p) => p.includes('one paragraph')));
  assert.ok(promptProblems(prefix.replace('synthetic project', 'synthetic experiment project'), mainPrompt).some((p) => p.includes('what is measured')));
  assert.ok(promptProblems(prefix.replace('Do not create branches or worktrees, and do', 'Do'), mainPrompt).some((p) => p.includes('branches')));
  assert.ok(promptProblems('', mainPrompt).some((p) => p.includes('empty')));
});

// ---------------------------------------------------------------- what is committed
test('the committed arm tools name no path, user or session of this machine', () => {
  const files = ['patch-arm-l.mjs', 'make-arm-config.mjs', 'project-hooks.mjs', 'preflight.mjs', 'verify-arm-install.mjs', 'session-prefix.txt', 'session-prompt.txt', 'build-session-prompt.mjs', 'arm-tools.test.mjs', 'README.arm.md', 'judge-check.mjs', 'RUN2.md', 'base-registry-run2.json'];
  const home = homedir();
  for (const name of files) {
    const text = readFileSync(join(here, name), 'utf8');
    assert.ok(!text.includes(home), `${name} contains the home directory`);
    assert.ok(!/\/(?:Users|home)\/[A-Za-z0-9._-]+\//.test(text), `${name} contains a user folder`);
    assert.ok(!/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/.test(text), `${name} contains an id`);
    assert.ok(!/\bagent-[0-9a-f]{8,}\b|\btoolu_[A-Za-z0-9]{16,}\b/.test(text), `${name} contains an agent or tool id`);
  }
});
