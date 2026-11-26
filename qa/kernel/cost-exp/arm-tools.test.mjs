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
import { costArmRegistry, armDir, verifyInstalledRuntime, DECLARED_IDS, ENV_LINES, EVALUATION_CONTEXT } from './make-arm-config.mjs';
import { ANSWER_SETS, EXPECTED, PROTOCOL_SAYS, UNCERTAIN_CONFIDENCE, driveTask, roleOf, runInstallVerification } from './verify-arm-install.mjs';
import { buildSessionPrompt, problems as promptProblems, FORBIDDEN, MAIN_PROMPT_FILE, PREFIX_FILE, SESSION_PROMPT_FILE } from './build-session-prompt.mjs';
import { armRegistry } from '../routing-exp/make-arm-config.mjs';
import { baseRegistry } from '../routing-exp/make-base-registry.mjs';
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

test('with only the light entry enabled, the patched optimizer keeps a light profile for all five answer sets and the product does not', async () => {
  const dir = fresh('behaviour');
  patchArmL({ work: dir });
  const patched = await import(pathToFileURL(join(dir, COPY_NAME, 'src', 'optimizer.mjs')).href);
  const registryL = costArmRegistry(baseRegistry(), 'L', DECLARED_IDS, CONFIRMED).registry;
  const registryR = costArmRegistry(baseRegistry(), 'R', DECLARED_IDS, CONFIRMED).registry;
  // Arm L's registry. The product: nothing is left under (b), (c), (e) - the deferral of the first experiment.
  assert.deepEqual(Object.fromEntries(Object.entries(FEATURES).map(([k, f]) => [k, slotsOf(eligibleProfiles, registryL, f)[0] ?? null])),
    { a: 'light/xhigh', b: null, c: null, d: 'light/xhigh', e: null });
  for (const k of ['b', 'c', 'e']) {
    const { rejected } = eligibleProfiles(registryL, 'claude', FEATURES[k], defaults(join(work, 'no-such-home')));
    assert.ok(rejected.some((r) => /^jev4_implement_light_xhigh_/.test(r.profileId) && r.reason === 'minimum-model-policy'), `${k}: the light xhigh profile is rejected by the rule the patch disables`);
  }
  // The patched copy: light xhigh is the first candidate every time, and no other slot can appear.
  for (const [k, f] of Object.entries(FEATURES)) {
    const slots = slotsOf(patched.eligibleProfiles, registryL, f);
    assert.equal(slots[0], 'light/xhigh', k);
    assert.ok(slots.every((slot) => slot.startsWith('light/')), k);
    // targetPolicy is untouched: it still names the slot the product would have wanted.
    assert.deepEqual(patched.targetPolicy(f), targetPolicy(f), k);
  }
  assert.equal(targetPolicy(FEATURES.b).slot, 'standard');
  // What the patch leaves alone: plan and review are not served by a light entry, effort floors stay, and the
  // profile set the product offers for a confident task is the same list.
  for (const role of ['plan', 'review']) assert.deepEqual(slotsOf(patched.eligibleProfiles, registryL, { ...BASE, role }), [], role);
  assert.deepEqual(slotsOf(patched.eligibleProfiles, registryR, { ...BASE, role: 'review' })[0], slotsOf(eligibleProfiles, registryR, { ...BASE, role: 'review' })[0]);
  assert.deepEqual(slotsOf(patched.eligibleProfiles, registryR, { ...BASE, role: 'plan' }), slotsOf(eligibleProfiles, registryR, { ...BASE, role: 'plan' }));
  assert.deepEqual(slotsOf(patched.eligibleProfiles, registryL, FEATURES.a), slotsOf(eligibleProfiles, registryL, FEATURES.a));
  assert.ok(!slotsOf(patched.eligibleProfiles, registryL, FEATURES.c).includes('light/high'), 'light high stays rejected for work that is not mechanical');
  // Arm R is not patched. With the full registry the product sends (b), (c), (e) to standard, and (a), (d) to light.
  assert.deepEqual(Object.fromEntries(Object.entries(FEATURES).map(([k, f]) => [k, slotsOf(eligibleProfiles, registryR, f)[0]])),
    { a: 'light/xhigh', b: 'standard/high', c: 'standard/xhigh', d: 'light/xhigh', e: 'standard/xhigh' });
});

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

// ---------------------------------------------------------------- arm registry
test('the arm registries are the first experiment\'s, under this experiment\'s names', () => {
  const base = baseRegistry();
  for (const arm of ['R', 'L']) {
    const mine = costArmRegistry(base, arm, DECLARED_IDS, CONFIRMED), theirs = armRegistry(base, arm, DECLARED_IDS, CONFIRMED);
    assert.equal(mine.registry.revision, `${base.revision}+cost-exp-arm-${arm}`);
    assert.deepEqual({ ...mine.registry, revision: null }, { ...theirs.registry, revision: null });
    assert.deepEqual(mine.profiles, theirs.profiles, 'profile ids and fingerprints do not depend on the revision');
    assert.equal(armDir(arm), `cost-exp-arm-${arm}`);
  }
  const l = costArmRegistry(base, 'L', DECLARED_IDS, CONFIRMED);
  assert.deepEqual(l.lowest, { registryEntry: 'claude-light', slot: 'light', backend: 'sonnet' });
  assert.deepEqual(l.registry.models.filter((m) => m.runtime === 'claude' && m.enabled).map((m) => [m.id, m.backend]), [['claude-light', 'sonnet']]);
  assert.ok(l.profiles.every((p) => p.slot === 'light'));
  assert.deepEqual(base, baseRegistry(), 'the input is not modified');
  assert.deepEqual([EVALUATION_CONTEXT, ENV_LINES.JEV_MODE], ['desktop-auto-v1', 'active']);
  assert.equal(node('make-arm-config.mjs', ['--arm', 'N', '--work', work, '--config', join(work, 'x.json')]).status, 2, 'arm N installs nothing');
  assert.deepEqual(verifyInstalledRuntime(fresh('empty-home'), null, 'repository').length, 1, 'a home without an installed runtime is a problem');
});

// ---------------------------------------------------------------- the whole set-up, with the real installer and the real hook
test('the documented set-up works: arm R routes as the product does, arm L goes to a light profile for every implement, research or documentation answer and still defers a review or plan answer, the unpatched product with arm L\'s registry defers, arm N has no hooks', async () => {
  const treeBefore = repositoryTree();
  // The frozen folders of the other experiments are only read.
  const frozen = () => ['routing-exp', 'taskset-2'].map((name) => treeHash(join(here, '..', name)));
  const frozenBefore = frozen();
  const run = await runInstallVerification();
  assert.equal(repositoryTree(), treeBefore, 'the repository product is byte-identical after the whole run');
  assert.deepEqual(frozen(), frozenBefore, 'routing-exp and taskset-2 are byte-identical after the whole run');
  assert.deepEqual([run.repository.unchanged, run.repository.sha256Before], [true, treeBefore]);
  assert.deepEqual([run.base, run.evaluationContext, run.task, driveTask().id], ['base-registry.json', 'desktop-auto-v1', 'h01', 'h01']);
  assert.ok(UNCERTAIN_CONFIDENCE < 0.55 && run.uncertainConfidence === UNCERTAIN_CONFIDENCE);

  // Arm L cannot be configured before the patch exists.
  assert.deepEqual(run.armLWithoutPatch, { installExit: 0, exit: 1, saysPatchMissing: true, wroteNothing: true });
  assert.deepEqual([run.patch.exit, run.patch.verifyExit, run.patch.secondRunRefused, run.patch.filesThatDifferFromRepository, run.patch.copyUnchangedByInstalls], [0, 0, true, ['src/optimizer.mjs'], []]);
  assert.equal(run.patch.disabledRules.length, 3);
  assert.deepEqual(run.patch.patched.map((p) => [p.file, p.changed]), [['src/optimizer.mjs', true]]);

  for (const [arm, result] of Object.entries(run.arms)) {
    assert.deepEqual([result.steps.baseInstall.exit, result.steps.makeArmConfig.exit, result.steps.armInstall.exit, result.steps.verify.exit, result.steps.projectHooks.exit], [0, 0, 0, 0, 0], `${arm}: ${result.steps.makeArmConfig.error ?? result.steps.armInstall.error}`);
    assert.deepEqual(result.steps.makeArmConfigWithoutConfirmation, { exit: 1, saysNotConfirmed: true, wroteNothing: true }, `${arm}: no availability statement, no arm`);
    assert.deepEqual([result.steps.verify.ok, result.steps.verify.problems], [true, []], arm);
    assert.deepEqual(result.steps.installAfterProjectHooks, { exit: 1, error: 'COMPETING_PROJECT_JEV_HOOKS_REQUIRE_MIGRATION' }, 'the project hooks go in after the last install');
    assert.deepEqual([result.effective.mode, result.effective.evaluationContext, result.effective.skills, result.effective.supervisor, result.effective.classify, result.effective.profile, result.effective.minimumConfidence],
      ['active', 'desktop-auto-v1', 'off', 'off', 'active', 'active', 0.55], arm);
    assert.deepEqual([result.effective.stateDirBelowHome, result.effective.requireConfirmedAvailability, result.effective.allowedProjects], [true, true, 1]);
    assert.match(result.effective.registryRevision, new RegExp(`\\+routing-exp-base\\+cost-exp-arm-${arm}$`));
    assert.ok(result.effective.enabledClaude.every((m) => m.availability === 'confirmed'), arm);
    assert.deepEqual(result.env, { linesPresentOnce: true, mode: '600' }, arm);
    assert.equal(result.rewriteCheck.verified, result.rewriteCheck.profiles, `${arm}: every profile passes the hook's pre-rewrite check`);
    assert.deepEqual([result.projectSettings, result.profileFiles.length], [true, arm === 'R' ? 27 : 9], arm);
    assert.deepEqual([result.summary.experiment, result.summary.baseIsCommitted, result.summary.availabilityConfirmed], ['cost-exp', true, ['claude-light', 'claude-standard', 'claude-strategic']]);
    // The hook itself: nine answer sets. A rewrite takes two judge requests (classification, profile) and names an
    // installed profile of the role the judge answered; a deferral takes one request and leaves the call as issued.
    assert.equal(result.hookDrive.error, undefined, arm);
    assert.deepEqual(result.hookDrive.scenarios.map((s) => s.answers), ANSWER_SETS.map((s) => s.name));
    for (const [index, scenario] of result.hookDrive.scenarios.entries()) {
      const role = roleOf(ANSWER_SETS[index]);
      assert.equal(scenario.judgeRole, role);
      if (EXPECTED[arm][scenario.answers] === 'deferred') {
        assert.deepEqual([scenario.exit, scenario.rewritten, scenario.subagentType, scenario.code, scenario.judgeRequests], [0, false, null, 'no_compatible_profile', 1], `${arm} ${scenario.answers}`);
        continue;
      }
      assert.deepEqual([scenario.exit, scenario.rewritten, scenario.installedProfile, scenario.promptKept, scenario.role, scenario.judgeRequests], [0, true, true, true, role, 2], `${arm} ${scenario.answers}`);
      assert.ok(result.profileFiles.includes(`${scenario.subagentType}.md`), `${arm} ${scenario.answers}`);
    }
    assert.deepEqual(Object.fromEntries(Object.entries(result.asExpected).map(([name, s]) => [name, s.got])), EXPECTED[arm], arm);
  }
  const drive = (entry) => Object.fromEntries(entry.hookDrive.scenarios.map((s) => [s.answers[0], s.rewritten ? `${s.slot}/${s.effort}/${s.backend}` : `deferred:${s.code}`]));
  // Arm R, the product as it is: standard for an uncertain, sensitive or broad task; light for a confident or a deep one.
  // Other roles: review -> standard, plan -> strategic, research and documentation -> light.
  assert.deepEqual(drive(run.arms.R), { a: 'light/xhigh/sonnet', b: 'standard/high/opus', c: 'standard/xhigh/opus', d: 'light/xhigh/sonnet', e: 'standard/xhigh/opus',
    f: 'standard/high/opus', g: 'strategic/high/opus', h: 'light/xhigh/sonnet', i: 'light/xhigh/sonnet' });
  assert.deepEqual(run.arms.R.hookDrive.scenarios.slice(5).map((s) => s.role), ['review', 'plan', 'research', 'documentation']);
  assert.deepEqual([run.arms.R.product, run.arms.R.steps.verify.hookRuntime, run.arms.R.summary.installFrom, run.arms.R.summary.patch, run.arms.R.summary.disabled], ['repository product', 'repository product', 'repository product', null, []]);
  assert.equal(run.arms.R.sameNamesAndBytesAsBaseInstall, true);
  // Arm L, the patched copy: the light xhigh profile on the lowest backend for every implement, research or
  // documentation answer. When the judge answers review or plan it STILL defers (the call runs on the default model),
  // while arm R rewrites the same call: the tool says so in `armLNotLight` instead of driving only the answers that work.
  assert.deepEqual(drive(run.arms.L), { a: 'light/xhigh/sonnet', b: 'light/xhigh/sonnet', c: 'light/xhigh/sonnet', d: 'light/xhigh/sonnet', e: 'light/xhigh/sonnet',
    f: 'deferred:no_compatible_profile', g: 'deferred:no_compatible_profile', h: 'light/xhigh/sonnet', i: 'light/xhigh/sonnet' });
  assert.deepEqual(run.armLNotLight, [
    { answers: 'f-role-review', judgeRole: 'review', armL: 'deferred', armLCode: 'no_compatible_profile', armR: 'standard+', armRProfileSlot: 'standard' },
    { answers: 'g-role-plan', judgeRole: 'plan', armL: 'deferred', armLCode: 'no_compatible_profile', armR: 'standard+', armRProfileSlot: 'strategic' },
  ]);
  assert.deepEqual(ANSWER_SETS.map(roleOf).sort(), ['documentation', 'implement', 'implement', 'implement', 'implement', 'implement', 'plan', 'research', 'review'], 'every role the judge can answer is driven');
  const readme = readFileSync(join(here, 'README.arm.md'), 'utf8');
  assert.ok(readme.includes('judge가 위임의 역할을 review나 plan으로 분류하면 L은 여전히 보류합니다') && readme.includes('armLNotLight'), 'the README states the deferral');
  assert.ok(!readme.includes('이 실험의 Main prompt는 `general-purpose` 위임만 합니다'), 'the README no longer equates the subagent type with the judge role');
  assert.deepEqual([run.arms.L.product, run.arms.L.steps.verify.hookRuntime, run.arms.L.summary.installFrom], ['patched copy', 'patched copy', 'patched copy']);
  assert.deepEqual(run.arms.L.summary.disabled.map((d) => d.registryEntry), ['claude-standard', 'claude-strategic']);
  assert.deepEqual(run.arms.L.effective.enabledClaude.map((m) => [m.slot, m.backend]), [['light', 'sonnet']]);
  // summary.json of arm L records the patch: the rules and the hashes that patch-arm-l wrote.
  assert.deepEqual(run.arms.L.summary.patch, { copy: COPY_NAME, disabledRules: run.patch.disabledRules, patched: run.patch.patched.map(({ file, sha256Before, sha256After }) => ({ file, sha256Before, sha256After })) });
  assert.equal(run.arms.L.summary.patch.patched[0].sha256Before, sha256(readFileSync(join(PRODUCT_DIR, 'src', 'optimizer.mjs'))));
  // The unpatched product with the very same registry defers under (b), (c), (e): the first experiment's failure.
  const u = run.unpatchedProductWithArmLRegistry;
  assert.deepEqual([u.steps, u.sameRegistryAsArmL, u.mode], [{ install: 0, projectHooks: 0 }, true, 'active']);
  assert.deepEqual(drive(u), { a: 'light/xhigh/sonnet', b: 'deferred:no_compatible_profile', c: 'deferred:no_compatible_profile', d: 'light/xhigh/sonnet', e: 'deferred:no_compatible_profile',
    f: 'deferred:no_compatible_profile', g: 'deferred:no_compatible_profile', h: 'light/xhigh/sonnet', i: 'light/xhigh/sonnet' });
  assert.deepEqual(u.hookDrive.scenarios.map((s) => s.judgeRequests), [2, 1, 1, 2, 1, 1, 1, 2, 2]);
  assert.deepEqual(Object.fromEntries(Object.entries(u.asExpected).map(([name, s]) => [name, s.got])), EXPECTED.U);
  // R and L differ in the registry's `enabled` values (and the patch); L's profile files are R's light ones.
  assert.deepEqual(run.comparison, { armRFiles: 27, armLFiles: 9, armLIsSubsetOfArmR: true, sharedNames: 9, sharedFilesByteIdentical: true, armLAllLightSlot: true, registriesDifferInEnabledOnly: true });
  // Arm N: the template and nothing else.
  assert.deepEqual(run.armN, { claudeFolder: false, settingsFile: false, sameFilesAsTemplate: true });
  // The pre-run checklist passes on the prepared folders and finds each kind of contamination.
  assert.deepEqual(run.preflight.clean, { ok: true, problems: [], agents: { expected: 27, present: 27 }, hookRuntime: { r: { expected: 'repository product', ok: true }, l: { expected: 'patched copy', ok: true } } });
  assert.deepEqual(run.preflight.dirty, { ok: false, found: { hookInSettings: true, armNClaudeFolder: true, claudeMd: true, notTemplate: true, environment: true, armLRunsUnpatchedProduct: true, armRRunsPatchedProduct: true, armLRuntimeHasAnotherChangedFile: true, agentMissing: 1, agentExtra: 1, agentDiffering: 1 } });
  // Where PROTOCOL.md section 2 says something the product does not do: arm R under "reasoning deep" (see EXPECTED).
  assert.deepEqual(run.protocolMismatches, []);
  assert.deepEqual(Object.keys(PROTOCOL_SAYS.L).map((name) => EXPECTED.L[name]), Object.values(PROTOCOL_SAYS.L), 'arm L does what the protocol says in (b)-(e)');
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
  const files = ['patch-arm-l.mjs', 'make-arm-config.mjs', 'project-hooks.mjs', 'preflight.mjs', 'verify-arm-install.mjs', 'session-prefix.txt', 'session-prompt.txt', 'build-session-prompt.mjs', 'arm-tools.test.mjs', 'README.arm.md'];
  const home = homedir();
  for (const name of files) {
    const text = readFileSync(join(here, name), 'utf8');
    assert.ok(!text.includes(home), `${name} contains the home directory`);
    assert.ok(!/\/(?:Users|home)\/[A-Za-z0-9._-]+\//.test(text), `${name} contains a user folder`);
    assert.ok(!/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/.test(text), `${name} contains an id`);
    assert.ok(!/\bagent-[0-9a-f]{8,}\b|\btoolu_[A-Za-z0-9]{16,}\b/.test(text), `${name} contains an agent or tool id`);
  }
});
