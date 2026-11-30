#!/usr/bin/env node
// Records what the cost experiment fixes before its first session starts (PROTOCOL.md sections 3 and 4, rule 3).
//   node freeze.mjs                   writes FROZEN.json (run 1; written once, before its sessions. Do not rewrite it)
//   node freeze.mjs --check           exits 1 when a fixed input differs from FROZEN.json
//   node freeze.mjs --run 2           writes FROZEN.run2.json (run 2, RUN2.md), once, before the sessions of run 2.
//                                     An existing record is never rewritten (a re-freeze would hide a later change)
//   node freeze.mjs --run 2 --check   exits 1 when a fixed input of run 2 differs from FROZEN.run2.json
// Hashed (SHA-256):
//   prices.json                           the list prices every cost is computed with
//   session-prefix.txt, session-prompt.txt  the pre-registered start of a session; null while a file does not exist
//   tools                                 every *.mjs of this folder that prepares, checks or prices a session
//                                         (tests, test fixtures, this file and the post-hoc calculator are not listed)
//   analysisTools                         analyze.mjs and compare.mjs
//   taskset2                              the hash of ../taskset-2/FROZEN.json (the frozen tasks, Main prompt, template
//                                         and checker; `node ../taskset-2/freeze.mjs --check` checks the material
//                                         itself) and of the three files this experiment reads directly
//   baseRegistry                          ../routing-exp/base-registry.json
// The record of run 2 holds the same, with baseRegistry = base-registry-run2.json of this folder, and in addition:
//   run                                   2
//   RUN2.md                               the pre-registration addendum of run 2, the whole file. Its status line,
//                                         its section 6 (run settings) and its section 8 (deviations) are filled in
//                                         after the freeze, so `--run 2 --check` reports a change of the whole file
//                                         and fails on it only with --strict
//   RUN2.md:rules                         the same file WITHOUT the status line, section 6 and section 8: what is
//                                         pre-registered. Any change of it fails the check. Left out are only the
//                                         first '- 상태:' line above the first section and the first block under each
//                                         of the two headings RUN2_FILLED_LATER; a second status line, a second such
//                                         block or any other section 6/8 heading is part of the rules. Text typed
//                                         INSIDE section 6 or 8 is not covered: those sections hold settings and
//                                         deviations, and a reading rule written there is not pre-registered
//   PROTOCOL.md                           the whole file. Run 2 reads its rules 12, 14, 15, 17, 18 and its sections
//                                         2 and 5; its tables were filled in for run 1 and it is not edited again
//   product                               version and tree hash of orchestration/ (the tree hash of patch-arm-l.mjs:
//                                         no node_modules, env files, state or logs)
// Run 1 is finished. Three tools were changed or added afterwards so that run 2 can start from its own base registry
// and check the judge (RUN2_TOOLS). `--check` of run 1 names them and does not fail on them; `--check --strict` does.
// Every other difference fails the check of run 1 as before. The tools as run 1 used them are in git history at the
// commit PROTOCOL.md section 3 names.
// The record of run 1 does not hash PROTOCOL.md: its configuration table and its deviation table were filled in after
// that freeze; git history is its record. The record of run 2 does (above).
// --check fails on every difference except one kind: a change of analyze.mjs or compare.mjs is reported and does not
// fail the check, because rule 3 allows repairing HOW the analysis reads real files (never what a result means) when
// that is recorded in PROTOCOL.md section 8. `--check --strict` fails on that too.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listFiles, treeHash } from './patch-arm-l.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const TASKSET = join(here, '..', 'taskset-2');
const PRODUCT = join(here, '..', '..', '..', 'orchestration');
/** Tools changed (make-arm-config, verify-arm-install) or added (judge-check) after run 1 finished, for run 2. */
export const RUN2_TOOLS = Object.freeze(['judge-check.mjs', 'make-arm-config.mjs', 'verify-arm-install.mjs']);
export const frozenFile = (run) => (run === 2 ? 'FROZEN.run2.json' : 'FROZEN.json');
export const ANALYSIS_TOOLS = ['analyze.mjs', 'compare.mjs'];
const NOT_A_TOOL = (name) => name === 'freeze.mjs' || name === 'posthoc-calibration.mjs' || /\.test\.mjs$/.test(name) || /-fixtures\.mjs$/.test(name) || ANALYSIS_TOOLS.includes(name);
const sha = (data) => createHash('sha256').update(data).digest('hex');
const hashOf = (file) => (existsSync(file) ? sha(readFileSync(file)) : null);

export function snapshot(dir = here, { run = 1 } = {}) {
  if (run === 2) return snapshotRun2(dir);
  const tools = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.mjs') && !NOT_A_TOOL(entry.name)).map((entry) => entry.name).sort();
  return {
    schema: 1,
    note: 'SHA-256 of the fixed inputs of the cost experiment. null = the file did not exist when this was written.',
    'prices.json': hashOf(join(dir, 'prices.json')),
    'session-prefix.txt': hashOf(join(dir, 'session-prefix.txt')),
    'session-prompt.txt': hashOf(join(dir, 'session-prompt.txt')),
    tools: Object.fromEntries(tools.map((name) => [name, hashOf(join(dir, name))])),
    analysisTools: Object.fromEntries(ANALYSIS_TOOLS.map((name) => [name, hashOf(join(dir, name))])),
    taskset2: {
      'FROZEN.json': hashOf(join(TASKSET, 'FROZEN.json')),
      'tasks-dev.json': hashOf(join(TASKSET, 'tasks-dev.json')),
      'main-prompt-dev.txt': hashOf(join(TASKSET, 'main-prompt-dev.txt')),
      'checkers/check.mjs': hashOf(join(TASKSET, 'checkers', 'check.mjs')),
    },
    baseRegistry: hashOf(join(here, '..', 'routing-exp', 'base-registry.json')),
  };
}

/** The two sections of RUN2.md that are filled in after the freeze, by the start of their heading line. */
export const RUN2_FILLED_LATER = Object.freeze(['## 6. 실행 설정', '## 8. 편차 기록']);

/**
 * RUN2.md without what is filled in after the freeze: the status line, section 6 and section 8. Only the FIRST
 * '- 상태:' line above the first section and the FIRST block under each heading of RUN2_FILLED_LATER are left out.
 * Anything else stays in, so a second status line, a repeated section or another heading numbered 6 or 8 changes
 * the result.
 */
export function run2Rules(text) {
  const kept = [];
  const used = new Set();
  let skipping = false, header = true, statusSeen = false;
  for (const line of text.split('\n')) {
    if (/^## /.test(line)) {
      header = false;
      const heading = RUN2_FILLED_LATER.find((start) => line === start || line.startsWith(`${start} `));
      skipping = heading !== undefined && !used.has(heading);
      if (skipping) used.add(heading);
    }
    if (skipping) continue;
    if (header && !statusSeen && /^- 상태:/.test(line)) { statusSeen = true; continue; }
    kept.push(line);
  }
  return kept.join('\n');
}

/** The fixed inputs of run 2: those of run 1 with the run-2 base registry, plus RUN2.md and the product. */
function snapshotRun2(dir) {
  const { schema, note, baseRegistry: _run1Base, ...rest } = snapshot(dir);
  let product = { version: null, files: null, sha256: null };
  try {
    const files = listFiles(PRODUCT);
    product = { version: JSON.parse(readFileSync(join(PRODUCT, 'package.json'), 'utf8')).version ?? null, files: files.length, sha256: treeHash(PRODUCT, files) };
  } catch { /* reported by problems() */ }
  return { schema, note: 'SHA-256 of the fixed inputs of run 2 of the cost experiment (RUN2.md). null = the file did not exist when this was written.',
    run: 2, 'RUN2.md': hashOf(join(dir, 'RUN2.md')), 'RUN2.md:rules': existsSync(join(dir, 'RUN2.md')) ? sha(run2Rules(readFileSync(join(dir, 'RUN2.md'), 'utf8'))) : null,
    'PROTOCOL.md': hashOf(join(dir, 'PROTOCOL.md')), ...rest, baseRegistry: hashOf(join(dir, 'base-registry-run2.json')), product };
}

/** What differs between a stored snapshot and the current one: { fixed: [...], analysis: [...] } (names only). */
export function differences(stored, now) {
  if (stored === null || typeof stored !== 'object') return { fixed: [`${frozenFile(now.run)} is missing or unreadable`], analysis: [] };
  const fixed = [], analysis = [];
  const group = (key, into) => {
    const [a, b] = [stored[key] ?? {}, now[key] ?? {}];
    for (const name of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) if (a[name] !== b[name]) into.push(`${key}/${name}`);
  };
  for (const key of ['schema', 'prices.json', 'session-prefix.txt', 'session-prompt.txt', 'baseRegistry']) if (stored[key] !== now[key]) fixed.push(key);
  group('tools', fixed); group('taskset2', fixed); group('analysisTools', analysis);
  if (stored.run === 2 || now.run === 2) {
    for (const key of ['run', 'RUN2.md', 'RUN2.md:rules', 'PROTOCOL.md']) if (stored[key] !== now[key]) fixed.push(key);
    group('product', fixed);
  }
  return { fixed, analysis };
}

/** Inputs the experiment cannot start without, and material that is not what task set 2 froze. */
export function problems(now) {
  const out = [];
  for (const key of ['prices.json', 'session-prefix.txt', 'session-prompt.txt', 'baseRegistry']) if (now[key] === null) out.push(`${key} does not exist`);
  for (const [name, hash] of Object.entries({ ...now.taskset2, ...now.analysisTools })) if (hash === null) out.push(`${name} does not exist`);
  if (now.run === 2) {
    if (now['RUN2.md'] === null) out.push('RUN2.md does not exist');
    if (now['PROTOCOL.md'] === null) out.push('PROTOCOL.md does not exist');
    if (now.product?.sha256 == null) out.push('the product (orchestration/) cannot be read');
    for (const name of RUN2_TOOLS) if (now.tools[name] == null) out.push(`${name} does not exist`);
  }
  let frozen = null;
  try { frozen = JSON.parse(readFileSync(join(TASKSET, 'FROZEN.json'), 'utf8')); } catch { /* reported above */ }
  for (const name of ['tasks-dev.json', 'main-prompt-dev.txt']) if (frozen && frozen[name] !== now.taskset2[name]) out.push(`../taskset-2/${name} is not the file ../taskset-2/FROZEN.json records`);
  return out;
}

/** Why a record is not written: a record that exists is never rewritten, for either run. null = it may be written. */
export function writeRefusal(run, exists) {
  if (!exists) return null;
  return run === 2
    ? 'FROZEN.run2.json exists: not rewritten. The record of run 2 is written once, before its sessions; a change after that is a deviation (RUN2.md section 8), not a new freeze'
    : 'FROZEN.json is the record of run 1, which is finished: not rewritten. For run 2 use --run 2';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf('--run');
  const run = at < 0 ? 1 : Number(argv[at + 1]);
  const flags = argv.filter((arg, index) => at < 0 || (index !== at && index !== at + 1));
  if (![1, 2].includes(run) || flags.some((arg) => !['--check', '--strict'].includes(arg))) { console.error('usage: freeze.mjs [--run 2] [--check [--strict]]'); process.exit(64); }
  const now = snapshot(here, { run });
  const name = frozenFile(run);
  const target = join(here, name);
  const missing = problems(now);
  if (flags.includes('--check')) {
    let stored = null;
    try { stored = JSON.parse(readFileSync(target, 'utf8')); } catch { /* missing */ }
    const diff = differences(stored, now);
    const strict = flags.includes('--strict');
    // Reported, and failing only with --strict:
    //   run 1: the tools changed or added for run 2 after run 1 finished (RUN2_TOOLS)
    //   run 2: RUN2.md as a whole (status line, section 6, section 8); its pre-registered part is RUN2.md:rules
    const later = diff.fixed.filter((entry) => (run === 1 ? RUN2_TOOLS.map((tool) => `tools/${tool}`).includes(entry) : entry === 'RUN2.md'));
    const fixed = diff.fixed.filter((entry) => !later.includes(entry));
    if (diff.analysis.length) console.error(`changed since the freeze: ${diff.analysis.join(', ')} (allowed only as a repair of how real files are read, recorded in ${run === 2 ? 'the deviation table of RUN2.md' : 'PROTOCOL.md section 8'})`);
    if (later.length) console.error(run === 1
      ? `changed after run 1 finished, for run 2 (RUN2.md): ${later.join(', ')}. The tools run 1 used are in git history`
      : `changed since the freeze: ${later.join(', ')} (allowed only in the status line, section 6 and section 8; RUN2.md:rules covers the rest)`);
    const failing = [...fixed, ...missing, ...(strict ? [...diff.analysis, ...later] : [])];
    if (failing.length) { console.error(`not as frozen (${name}): ${failing.join(', ')}`); process.exit(1); }
    console.log(`as frozen (${name}): prices.json ${now['prices.json'].slice(0, 12)}, session-prompt.txt ${now['session-prompt.txt'].slice(0, 12)}, ${Object.keys(now.tools).length} tool(s), task set 2 ${now.taskset2['FROZEN.json'].slice(0, 12)}${run === 2 ? `, base ${now.baseRegistry.slice(0, 12)}, product ${now.product.version} ${now.product.sha256.slice(0, 12)}` : ''}`);
  } else {
    if (flags.length) { console.error('--strict needs --check'); process.exit(64); }
    const refusal = writeRefusal(run, existsSync(target));
    if (refusal) { console.error(refusal); process.exit(1); }
    if (missing.length) { console.error(`not ready to freeze, nothing written: ${missing.join(', ')}`); process.exit(1); }
    writeFileSync(target, JSON.stringify(now, null, 2) + '\n');
    console.log(`wrote ${name} (${Object.keys(now.tools).length} tool(s))`);
  }
}
