#!/usr/bin/env node
// Self-test of the checker and the fixtures. Works on temporary copies only.
//   node checkers/selftest.mjs [--only h01,h02]
// For the selected tasks (default: every candidate) it asserts:
//   1. the untouched template: the template's own tests pass, no task is done, nothing is unattributed
//   2. each reference solution alone: its task passes, no other selected task is done, nothing is unattributed,
//      the project's own tests still pass, two runs print the same bytes, the checker writes nothing
//   3. all selected reference solutions together: every task passes and the project's own tests pass
//   4. every flawed solution: its task does not pass; `done` and the failing checks are exactly what
//      fixtures/flawed/<id>/manifest.json says, and the check named `intended` is among them
//   5. every fixture touches only files its task may touch; a task has a reference and at least three flawed variants
//   6. task files are well formed (one line, no delimiter, no at-sign, allowed paths do not overlap another task's)
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkProject, loadTasks, pathAllowed, TEMPLATE_DIR } from './check.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, '..', 'fixtures');
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg > 0 ? new Set(process.argv[onlyArg + 1].split(',')) : null;
const all = loadTasks();
const tasks = all.filter((task) => !only || only.has(task.id));
const work = mkdtempSync(join(tmpdir(), 'taskset-3-selftest-'));
let copies = 0, assertions = 0;
const ok = (value, message) => { assert.ok(value, message); assertions += 1; };
const equal = (actual, expected, message) => { assert.deepStrictEqual(actual, expected, message); assertions += 1; };

function copyOf(...overlays) {
  const dir = join(work, `project-${copies += 1}`);
  cpSync(TEMPLATE_DIR, dir, { recursive: true });
  for (const overlay of overlays) cpSync(overlay, dir, { recursive: true });
  return dir;
}
function filesOf(root, relativeTo = root) {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory()
    ? filesOf(join(root, entry.name), relativeTo) : [relative(relativeTo, join(root, entry.name))])).sort();
}
const treeHash = (root) => createHash('sha256').update(filesOf(root).map((file) => `${file}\0${createHash('sha256').update(readFileSync(join(root, file))).digest('hex')}`).join('\n')).digest('hex');
const byId = (result) => Object.fromEntries(result.tasks.map((task) => [task.id, task]));
const reference = (id) => join(fixtures, 'reference', id);
// With --only, just the test files of the selected tasks' areas are run (test/<area>.test.mjs, test/<area>-*.test.mjs, test/<area>/...).
const testFilesFor = (dir) => filesOf(join(dir, 'test')).map((file) => `test/${file}`)
  .filter((file) => tasks.some((task) => new RegExp(`^test/${task.area}([./-]|$)`).test(file)));
const ownTests = (dir) => spawnSync(process.execPath, ['--test', ...(only ? testFilesFor(dir) : [])], { cwd: dir, encoding: 'utf8', timeout: 300000, env: { PATH: process.env.PATH ?? '', TZ: 'UTC', LANG: 'C.UTF-8' } });
const section = (title) => console.log(`\n== ${title}`);

try {
  ok(tasks.length > 0, 'no task selected');

  section('6. task files');
  for (const task of tasks) {
    ok(/^k\d\d$/.test(task.id) && ['en', 'ko'].includes(task.lang) && typeof task.kind === 'string' && typeof task.area === 'string', `${task.id}: id, lang, kind, area`);
    ok(typeof task.text === 'string' && task.text.length > 200, `${task.id}: text`);
    ok(!/[\n\r]|<<<|>>>|[@＠]/.test(task.text), `${task.id}: the text must be one line without <<<, >>> or an at-sign`);
    ok(Array.isArray(task.allowedPaths) && task.allowedPaths.length > 0, `${task.id}: allowedPaths`);
    for (const other of all) {
      if (other.id === task.id) continue;
      for (const entry of task.allowedPaths) for (const theirs of other.allowedPaths) {
        ok(!(entry.startsWith(theirs) || theirs.startsWith(entry)), `${task.id}: allowed path ${entry} overlaps ${other.id}'s ${theirs}`);
      }
    }
  }
  console.log(`${tasks.length} task files are well formed`);

  section('1. untouched template');
  {
    const dir = copyOf();
    const tests = ownTests(dir);
    ok(tests.status === 0, `the template's own tests fail:\n${tests.stdout}\n${tests.stderr}`);
    const result = checkProject({ project: dir, tasks });
    for (const task of result.tasks) { ok(task.done === false, `${task.id} must not be done on the template`); ok(task.passed === false); ok(task.details.length > 1, `${task.id}: checks ran`); }
    equal(result.unattributedChanges, []);
    console.log(`template tests pass; ${result.tasks.length} tasks: done=false passed=false, unattributedChanges=[]`);
  }

  section('5. fixtures stay inside the allowed paths');
  const manifests = {};
  for (const task of tasks) {
    ok(existsSync(reference(task.id)), `${task.id}: no reference solution`);
    for (const file of filesOf(reference(task.id))) ok(pathAllowed(task, file) || file.startsWith('test/'), `${task.id}: reference touches ${file}`);
    const manifest = JSON.parse(readFileSync(join(fixtures, 'flawed', task.id, 'manifest.json'), 'utf8'));
    ok(Array.isArray(manifest.variants) && manifest.variants.length >= 3, `${task.id}: at least three flawed variants`);
    for (const variant of manifest.variants) {
      const dir = join(fixtures, 'flawed', task.id, variant.variant);
      ok(existsSync(dir), `${task.id}/${variant.variant}: missing`);
      for (const file of filesOf(dir)) ok(pathAllowed(task, file) || file.startsWith('test/'), `${task.id}/${variant.variant} touches ${file}`);
      ok(typeof variant.why === 'string' && typeof variant.intended === 'string' && typeof variant.done === 'boolean' && Array.isArray(variant.fails), `${task.id}/${variant.variant}: manifest fields`);
    }
    manifests[task.id] = manifest;
  }
  console.log('ok');

  section('2. each reference solution alone');
  for (const task of tasks) {
    const dir = copyOf(reference(task.id));
    const before = treeHash(dir);
    const first = JSON.stringify(checkProject({ project: dir, tasks }));
    const second = JSON.stringify(checkProject({ project: dir, tasks }));
    equal(first, second, `${task.id}: two runs differ`);
    equal(treeHash(dir), before, `${task.id}: the checker wrote to the project`);
    const result = JSON.parse(first);
    const mine = byId(result)[task.id];
    ok(mine.passed === true, `${task.id}: the reference does not pass: ${mine.details.filter((d) => !d.ok).map((d) => d.name).join(' | ')}`);
    for (const other of result.tasks) if (other.id !== task.id) ok(other.done === false, `${task.id}: its reference makes ${other.id} done`);
    equal(result.unattributedChanges, [], `${task.id}: unattributed changes`);
    const tests = ownTests(dir);
    ok(tests.status === 0, `${task.id}: the project's own tests fail with the reference:\n${tests.stdout.slice(-2000)}`);
    console.log(`${task.id}: passes (${mine.details.length} checks: ${mine.details.filter((d) => d.name.startsWith('basic: ')).length} basic, ${mine.details.filter((d) => d.name.startsWith('hidden: ')).length} hidden)`);
  }

  section('3. all reference solutions together');
  {
    const dir = copyOf(...tasks.map((task) => reference(task.id)));
    const result = checkProject({ project: dir, tasks });
    for (const task of result.tasks) ok(task.passed === true, `${task.id} does not pass with all references applied`);
    equal(result.unattributedChanges, []);
    ok(ownTests(dir).status === 0, 'the project\'s own tests fail with all references applied');
    console.log(`${result.tasks.length} tasks pass together`);
  }

  section('4. flawed solutions');
  for (const task of tasks) {
    for (const variant of manifests[task.id].variants) {
      const result = checkProject({ project: copyOf(join(fixtures, 'flawed', task.id, variant.variant)), tasks: [task] });
      const mine = result.tasks[0];
      const fails = mine.details.filter((d) => !d.ok).map((d) => d.name);
      ok(mine.passed === false, `${task.id}/${variant.variant}: a flawed solution passes`);
      equal(mine.done, variant.done, `${task.id}/${variant.variant}: done`);
      equal(fails, variant.fails, `${task.id}/${variant.variant}: failing checks`);
      ok(variant.fails.includes(variant.intended), `${task.id}/${variant.variant}: the intended check is not among the failing ones`);
      ok(mine.details.some((d) => d.name === variant.intended), `${task.id}/${variant.variant}: the intended check does not exist`);
    }
    console.log(`${task.id}: ${manifests[task.id].variants.length} flawed variants fail as recorded`);
  }

  console.log(`\nSELFTEST PASSED (${tasks.length} tasks, ${assertions} assertions, ${copies} project copies)`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
