#!/usr/bin/env node
// Records what the cost experiment fixes before its first session starts (PROTOCOL.md sections 3 and 4, rule 3).
//   node freeze.mjs           writes FROZEN.json
//   node freeze.mjs --check   exits 1 when a fixed input differs from FROZEN.json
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
// PROTOCOL.md itself is not hashed: its configuration table and its deviation table are filled in later; git history
// is its record.
// --check fails on every difference except one kind: a change of analyze.mjs or compare.mjs is reported and does not
// fail the check, because rule 3 allows repairing HOW the analysis reads real files (never what a result means) when
// that is recorded in PROTOCOL.md section 8. `--check --strict` fails on that too.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const TASKSET = join(here, '..', 'taskset-2');
export const ANALYSIS_TOOLS = ['analyze.mjs', 'compare.mjs'];
const NOT_A_TOOL = (name) => name === 'freeze.mjs' || name === 'posthoc-calibration.mjs' || /\.test\.mjs$/.test(name) || /-fixtures\.mjs$/.test(name) || ANALYSIS_TOOLS.includes(name);
const sha = (data) => createHash('sha256').update(data).digest('hex');
const hashOf = (file) => (existsSync(file) ? sha(readFileSync(file)) : null);

export function snapshot(dir = here) {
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

/** What differs between a stored snapshot and the current one: { fixed: [...], analysis: [...] } (names only). */
export function differences(stored, now) {
  if (stored === null || typeof stored !== 'object') return { fixed: ['FROZEN.json is missing or unreadable'], analysis: [] };
  const fixed = [], analysis = [];
  const group = (key, into) => {
    const [a, b] = [stored[key] ?? {}, now[key] ?? {}];
    for (const name of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) if (a[name] !== b[name]) into.push(`${key}/${name}`);
  };
  for (const key of ['schema', 'prices.json', 'session-prefix.txt', 'session-prompt.txt', 'baseRegistry']) if (stored[key] !== now[key]) fixed.push(key);
  group('tools', fixed); group('taskset2', fixed); group('analysisTools', analysis);
  return { fixed, analysis };
}

/** Inputs the experiment cannot start without, and material that is not what task set 2 froze. */
export function problems(now) {
  const out = [];
  for (const key of ['prices.json', 'session-prefix.txt', 'session-prompt.txt', 'baseRegistry']) if (now[key] === null) out.push(`${key} does not exist`);
  for (const [name, hash] of Object.entries({ ...now.taskset2, ...now.analysisTools })) if (hash === null) out.push(`${name} does not exist`);
  let frozen = null;
  try { frozen = JSON.parse(readFileSync(join(TASKSET, 'FROZEN.json'), 'utf8')); } catch { /* reported above */ }
  for (const name of ['tasks-dev.json', 'main-prompt-dev.txt']) if (frozen && frozen[name] !== now.taskset2[name]) out.push(`../taskset-2/${name} is not the file ../taskset-2/FROZEN.json records`);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const now = snapshot();
  const target = join(here, 'FROZEN.json');
  const missing = problems(now);
  if (process.argv.includes('--check')) {
    let stored = null;
    try { stored = JSON.parse(readFileSync(target, 'utf8')); } catch { /* missing */ }
    const diff = differences(stored, now);
    const strict = process.argv.includes('--strict');
    if (diff.analysis.length) console.error(`changed since the freeze: ${diff.analysis.join(', ')} (allowed only as a repair of how real files are read, recorded in PROTOCOL.md section 8)`);
    const failing = [...diff.fixed, ...missing, ...(strict ? diff.analysis : [])];
    if (failing.length) { console.error(`not as frozen: ${failing.join(', ')}`); process.exit(1); }
    console.log(`as frozen: prices.json ${now['prices.json'].slice(0, 12)}, session-prompt.txt ${now['session-prompt.txt'].slice(0, 12)}, ${Object.keys(now.tools).length} tool(s), task set 2 ${now.taskset2['FROZEN.json'].slice(0, 12)}`);
  } else {
    if (missing.length) { console.error(`not ready to freeze, nothing written: ${missing.join(', ')}`); process.exit(1); }
    writeFileSync(target, JSON.stringify(now, null, 2) + '\n');
    console.log(`wrote FROZEN.json (${Object.keys(now.tools).length} tool(s))`);
  }
}
