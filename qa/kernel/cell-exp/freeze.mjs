#!/usr/bin/env node
// Records what the cell experiment fixes before its first counted run (PROTOCOL.md section 3).
//   node freeze.mjs                    writes FROZEN.json, once. An existing record is never rewritten
//   node freeze.mjs --check            exits 1 when there is no record or a fixed input differs from it
//   node freeze.mjs --check --strict   also fails on what --check only reports: a change of PROTOCOL.md as a whole
//                                      (status line, sections 9 and 10) and of a reading tool (READING_TOOLS, rule S8).
//                                      report.mjs is NOT a reading tool: it holds the verdict rules and is fixed
//   node freeze.mjs --print            prints the current hashes and writes nothing
// Hashed (SHA-256):
//   PROTOCOL.md:rules   PROTOCOL.md without its status line and without the two sections that are filled in after
//                       the freeze (FILLED_LATER: run settings, deviations). This is what is pre-registered.
//   PROTOCOL.md         the whole file. A change of it alone is reported and fails only with --strict
//   prompt.txt, version.json (benchmark version, harness version, benchmark fingerprint)
//   cells               cells.json in parts: `benchmark` (everything but models, hypotheses and the note), then one
//                       hash per model and per hypothesis. A frozen model or hypothesis must not change; a NEW model
//                       or hypothesis is reported ("added since the freeze") and does not fail the check, so a model
//                       can be added later under the same frozen conditions (ADDING_A_MODEL.md)
//   prices              prices.json in the same way: one hash per model (numbers and basis), `rest` for the rules
//   tools               every *.mjs of this folder except tests, their stand-ins (test-doubles.mjs) and this file (the runner, the
//                       outer sandbox and its self-test, the audit, the readers, the report)
//   dependencies        files outside this folder that the tools import
//   taskset2            ../taskset-2/FROZEN.json (its first 12 hex digits are the task-set freeze id), the dev task
//                       file, the checker entry point, and the tree hashes of the template, of the checkers and of
//                       the candidate records (the checker reads those at score time: task list, allowed paths)
// The held-out task files (the task list and the main prompt of that split) are never opened: not hashed here, not
// read. The candidate records are one file per task of BOTH splits; they are hashed as bytes and not parsed here.
// Stage 0 (smoke) may run before the record exists; run-stage.mjs refuses stages 1 to 3 without a matching record.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RECORDED_FINGERPRINT, TASKSET, benchmarkFingerprint, here, loadCells, readJson, sha256, treeHash } from './lib.mjs';

export { treeHash };

/** The two sections of PROTOCOL.md that are filled in after the freeze, by the start of their heading line. */
export const FILLED_LATER = Object.freeze(['## 9. 실행 설정', '## 10. 편차 기록']);
export const DEPENDENCIES = Object.freeze(['../cost-exp/usage.mjs']);
/**
 * Tools that only READ files a CLI wrote. Rule S8 allows repairing how they read real files (never what a result
 * means). report.mjs is not one of them: it reads the ledger the runner writes and holds the verdict rules, the
 * choice of replicates and the stage 3 selection, so a change of it fails the check like any other fixed tool.
 */
export const READING_TOOLS = Object.freeze(['claude-usage.mjs', 'codex-usage.mjs']);
const hashOf = (file) => (existsSync(file) ? sha256(readFileSync(file)) : null);
const hashJson = (value) => sha256(JSON.stringify(value));
const perKey = (object, extra = () => null) => Object.fromEntries(Object.entries(object ?? {}).map(([key, value]) => [key, hashJson([value, extra(key)])]));

/** cells.json in the parts the freeze treats differently. Null when the file is missing. */
export function cellsParts(file) {
  if (!existsSync(file)) return null;
  const { models, hypotheses, note, ...benchmark } = readJson(file);
  return { benchmark: hashJson(benchmark), models: perKey(models), hypotheses: Object.fromEntries((hypotheses ?? []).map((h) => [h.id, hashJson(h)])) };
}
/** prices.json: one hash per model (its numbers and their basis) and one for the rules around them. */
export function pricesParts(file) {
  if (!existsSync(file)) return null;
  const { models, basis, version, checked, note, ...rest } = readJson(file);
  return { rest: hashJson(rest), models: perKey(models, (id) => basis?.[id] ?? null) };
}

/** PROTOCOL.md without the first '- 상태:' line above the first section and the first block under each FILLED_LATER heading. */
export function protocolRules(text) {
  const kept = []; const used = new Set();
  let skipping = false, header = true, statusSeen = false;
  for (const line of text.split('\n')) {
    if (/^## /.test(line)) {
      header = false;
      const heading = FILLED_LATER.find((start) => line === start || line.startsWith(`${start} `));
      skipping = heading !== undefined && !used.has(heading);
      if (skipping) used.add(heading);
    }
    if (skipping) continue;
    if (header && !statusSeen && /^- 상태:/.test(line)) { statusSeen = true; continue; }
    kept.push(line);
  }
  return kept.join('\n');
}

export function snapshot(dir = here, taskset = TASKSET) {
  const tools = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.mjs') && entry.name !== 'freeze.mjs' && entry.name !== 'test-doubles.mjs' && !/\.test\.mjs$/.test(entry.name)).map((entry) => entry.name).sort();
  const protocol = join(dir, 'PROTOCOL.md');
  return {
    schema: 1,
    note: 'SHA-256 of the fixed inputs of the cell experiment. Written once, before the first counted run.',
    'PROTOCOL.md:rules': existsSync(protocol) ? sha256(protocolRules(readFileSync(protocol, 'utf8'))) : null,
    'PROTOCOL.md': hashOf(protocol),
    cells: cellsParts(join(dir, 'cells.json')),
    prices: pricesParts(join(dir, 'prices.json')),
    'prompt.txt': hashOf(join(dir, 'prompt.txt')),
    'version.json': hashOf(join(dir, 'version.json')),
    tools: Object.fromEntries(tools.map((name) => [name, hashOf(join(dir, name))])),
    dependencies: Object.fromEntries(DEPENDENCIES.map((name) => [name, hashOf(join(dir, name))])),
    taskset2: {
      freezeId: hashOf(join(taskset, 'FROZEN.json'))?.slice(0, 12) ?? null,
      'FROZEN.json': hashOf(join(taskset, 'FROZEN.json')),
      'tasks-dev.json': hashOf(join(taskset, 'tasks-dev.json')),
      'checkers/check.mjs': hashOf(join(taskset, 'checkers', 'check.mjs')),
      template: treeHash(join(taskset, 'template'))?.sha256 ?? null,
      checkers: treeHash(join(taskset, 'checkers'))?.sha256 ?? null,
      candidates: treeHash(join(taskset, 'candidates'))?.sha256 ?? null,
    },
  };
}

/**
 * Names of what differs between a stored record and the current state: { fixed, later, added }.
 *   fixed  a frozen input changed: the check fails
 *   later  PROTOCOL.md as a whole or a reading tool changed: reported, failing only with --strict
 *   added  a model, a price entry or a hypothesis that the record does not know: reported, never failing
 */
export function differences(stored, now) {
  if (stored === null || typeof stored !== 'object') return { fixed: ['FROZEN.json is missing or unreadable'], later: [], added: [] };
  const fixed = [], later = [], added = [];
  for (const key of ['schema', 'PROTOCOL.md:rules', 'prompt.txt', 'version.json']) if (stored[key] !== now[key]) fixed.push(key);
  if (stored['PROTOCOL.md'] !== now['PROTOCOL.md']) later.push('PROTOCOL.md');
  if (stored.cells?.benchmark !== now.cells?.benchmark) fixed.push('cells.json (tasks, sizes, run or cli)');
  if (stored.prices?.rest !== now.prices?.rest) fixed.push('prices.json (rules)');
  for (const [file, part] of [['cells.json', 'models'], ['cells.json', 'hypotheses'], ['prices.json', 'models']]) {
    const [a, b] = [stored[file.split('.')[0]]?.[part] ?? {}, now[file.split('.')[0]]?.[part] ?? {}];
    for (const name of Object.keys(a).sort()) if (a[name] !== b[name]) fixed.push(`${file} ${part}/${name}`);
    for (const name of Object.keys(b).sort()) if (!(name in a)) added.push(`${file} ${part}/${name}`);
  }
  for (const key of ['tools', 'dependencies', 'taskset2']) {
    const [a, b] = [stored[key] ?? {}, now[key] ?? {}];
    for (const name of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) if (a[name] !== b[name]) (key === 'tools' && READING_TOOLS.includes(name) ? later : fixed).push(`${key}/${name}`);
  }
  return { fixed, later, added };
}

/** Inputs the experiment cannot start without, and task-set material that is not what task set 2 froze. */
export function problems(now, taskset = TASKSET) {
  const out = [];
  for (const key of ['PROTOCOL.md', 'prompt.txt', 'version.json']) if (now[key] === null) out.push(`${key} does not exist`);
  for (const [key, file] of [['cells', 'cells.json'], ['prices', 'prices.json']]) if (now[key] === null) out.push(`${file} does not exist`);
  for (const [name, hash] of Object.entries({ ...now.dependencies, ...now.taskset2 })) if (hash === null) out.push(`${name} does not exist`);
  let frozen = null;
  try { frozen = readJson(join(taskset, 'FROZEN.json')); } catch { /* reported above */ }
  if (frozen) {
    if (frozen['tasks-dev.json'] !== now.taskset2['tasks-dev.json']) out.push('../taskset-2/tasks-dev.json is not the file ../taskset-2/FROZEN.json records');
    if (frozen.template?.sha256 !== now.taskset2.template) out.push('../taskset-2/template is not the tree ../taskset-2/FROZEN.json records');
    if (frozen.checkers?.sha256 !== now.taskset2.checkers) out.push('../taskset-2/checkers is not the tree ../taskset-2/FROZEN.json records');
    if (frozen.candidates?.sha256 !== now.taskset2.candidates) out.push('../taskset-2/candidates is not the tree ../taskset-2/FROZEN.json records');
  }
  // The benchmark version must stand for what is in the folder now (tasks, prompt, checker, template, limits, isolation, reading rules).
  if (taskset === TASKSET) {
    try { if (benchmarkFingerprint(loadCells()) !== RECORDED_FINGERPRINT) out.push('version.json: benchmarkFingerprint is not the fingerprint of the current benchmark inputs (a change of them needs a new benchmarkVersion)'); }
    catch (error) { out.push(`the benchmark fingerprint cannot be computed: ${String(error.message ?? error)}`); }
  }
  return out;
}

/** The stored freeze record, or null when there is none (or it cannot be read). */
export function frozenRecord(dir = here) { try { return readJson(join(dir, 'FROZEN.json')); } catch { return null; } }

/** { ok, messages }: whether the current state is the frozen one. Used by `--check` and by run-stage.mjs. */
export function check({ dir = here, taskset = TASKSET, strict = false } = {}) {
  const now = snapshot(dir, taskset);
  let stored = null;
  try { stored = readJson(join(dir, 'FROZEN.json')); } catch { /* missing */ }
  const diff = differences(stored, now), missing = problems(now, taskset);
  const failing = [...diff.fixed, ...missing, ...(strict ? diff.later : [])];
  const messages = [];
  if (diff.later.length) messages.push(`changed since the freeze: ${diff.later.join(', ')} (PROTOCOL.md: allowed only in the status line and the sections ${FILLED_LATER.join(', ')}; a reading tool: allowed only as a repair of how real files are read, recorded in PROTOCOL.md section 10)`);
  if (diff.added.length) messages.push(`added since the freeze (allowed; record it in PROTOCOL.md section 10): ${diff.added.join(', ')}`);
  if (failing.length) messages.push(`not as frozen: ${failing.join(', ')}`);
  else messages.push(`as frozen: rules ${now['PROTOCOL.md:rules'].slice(0, 12)}, benchmark part of cells.json ${now.cells.benchmark.slice(0, 12)}, ${Object.keys(now.cells.models).length} model(s), prompt.txt ${now['prompt.txt'].slice(0, 12)}, ${Object.keys(now.tools).length} tool(s), task set 2 ${now.taskset2.freezeId}`);
  return { ok: failing.length === 0, messages };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const flags = process.argv.slice(2);
  if (flags.some((arg) => !['--check', '--strict', '--print'].includes(arg)) || (flags.includes('--strict') && !flags.includes('--check'))) { console.error('usage: freeze.mjs [--check [--strict] | --print]'); process.exit(64); }
  if (flags.includes('--print')) { console.log(JSON.stringify(snapshot(), null, 2)); process.exit(0); }
  if (flags.includes('--check')) {
    const { ok, messages } = check({ strict: flags.includes('--strict') });
    for (const message of messages) (ok ? console.log : console.error)(message);
    process.exit(ok ? 0 : 1);
  }
  const target = join(here, 'FROZEN.json');
  if (existsSync(target)) { console.error('FROZEN.json exists: not rewritten. A change after the freeze is a deviation (PROTOCOL.md section 10), not a new freeze'); process.exit(1); }
  const now = snapshot(), missing = problems(now);
  if (missing.length) { console.error(`not ready to freeze, nothing written: ${missing.join(', ')}`); process.exit(1); }
  writeFileSync(target, JSON.stringify(now, null, 2) + '\n');
  console.log(`wrote FROZEN.json (${Object.keys(now.tools).length} tool(s), task set 2 ${now.taskset2.freezeId})`);
}
