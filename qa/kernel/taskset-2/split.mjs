#!/usr/bin/env node
// Assigns the candidates to dev and held-out by the rule of CALIBRATION.md and writes tasks-dev.json and
// tasks-heldout.json. Nothing is chosen by hand: within each stratum (pass counts of the default model and of
// the lower model over the calibration runs) the tasks are taken in id order and alternate dev, held-out,
// starting with dev.
//   node split.mjs            writes the two files
//   node split.mjs --check    exits 1 when the committed files differ from what the rule gives
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => JSON.parse(readFileSync(join(here, name), 'utf8'));
const tasks = readdirSync(join(here, 'candidates')).filter((name) => /^h\d\d\.json$/.test(name)).sort().map((name) => read(`candidates/${name}`));
const excluded = new Set(read('calibration/excluded.json').excluded.map((entry) => entry.id));

function layer(files, id) {
  const runs = files.flatMap((file) => read(`calibration/${file}`).runs).filter((run) => run.id === id);
  if (runs.length !== 2) throw new Error(`${id}: expected 2 calibration runs in ${files.join(', ')}, found ${runs.length}`);
  return `${runs.filter((run) => run.passed).length}/2`;
}
const rows = tasks.filter((task) => !excluded.has(task.id)).map((task) => ({
  task,
  default: layer(['batch-1-default.json', 'batch-2-default.json'], task.id),
  lower: layer(['batch-1-sonnet.json', 'batch-2-sonnet.json'], task.id),
}));
const seen = new Map();
const out = { dev: [], heldout: [] };
for (const row of rows) {
  const stratum = `${row.default} ${row.lower}`;
  const n = seen.get(stratum) ?? 0;
  seen.set(stratum, n + 1);
  out[n % 2 === 0 ? 'dev' : 'heldout'].push({ ...row.task, calibration: { default: row.default, lower: row.lower } });
}
const files = {
  'tasks-dev.json': { schema: 1, split: 'dev', project: 'harborline', note: 'May be looked at while routing rules, prompts or settings are changed. Model-authored synthetic material.', tasks: out.dev },
  'tasks-heldout.json': { schema: 1, split: 'heldout', project: 'harborline', note: 'For ONE final comparison. Not to be used for tuning. Model-authored synthetic material.', tasks: out.heldout },
};
let stale = false;
for (const [name, value] of Object.entries(files)) {
  const text = JSON.stringify(value, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    let current = null;
    try { current = readFileSync(join(here, name), 'utf8'); } catch { /* missing */ }
    if (current !== text) { console.error(`${name} is out of date`); stale = true; }
  } else writeFileSync(join(here, name), text);
}
if (stale) process.exit(1);
console.log(`dev ${out.dev.map((t) => t.id).join(' ')}\nheld-out ${out.heldout.map((t) => t.id).join(' ')}\nstrata ${[...seen].map(([k, v]) => `[${k}] ${v}`).join(', ')}`);
