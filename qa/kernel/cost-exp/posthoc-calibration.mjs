#!/usr/bin/env node
// Post-hoc: token usage and list-price cost of the task set 2 calibration runs, read from the solver transcripts.
//   node posthoc-calibration.mjs --transcripts <dir with workflow folders> --out <file.json>
// A transcript belongs to a calibration run when its first row names a project copy .../<calibN[s]>/<hNN>-r<k>.
// The output holds no path, session id or agent id.
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { usageOfFile, costOf } from './usage.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const NOTE_HELDOUT = 'Rows of the held-out tasks are withheld from the public repository (qa/kernel/PRIVATE.ko.md); totals still include them.';
const arg = (name) => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const root = arg('--transcripts'), out = arg('--out');
if (!root || !out) { console.error('usage: posthoc-calibration.mjs --transcripts <dir> --out <file.json>'); process.exit(2); }
const prices = JSON.parse(readFileSync(join(here, 'prices.json'), 'utf8'));
const ARMS = { calib1: ['default', 1], calib1s: ['lower', 1], calib2: ['default', 2], calib2s: ['lower', 2] };
const passed = new Map();
for (const [file, arm] of [['batch-1-default', 'default'], ['batch-1-sonnet', 'lower'], ['batch-2-default', 'default'], ['batch-2-sonnet', 'lower']]) {
  for (const r of JSON.parse(readFileSync(join(here, '..', 'taskset-2', 'calibration', `${file}.json`), 'utf8')).runs) passed.set(`${arm}:${r.id}:${r.run}`, r.passed);
}
const files = [];
const walk = (dir) => { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else if (/^agent-.*\.jsonl$/.test(name)) files.push(p); } };
walk(root);
const runs = [], duplicates = [];
for (const file of files) {
  const firstLine = readFileSync(file, 'utf8').split('\n', 1)[0];
  const m = /\/(calib[12]s?)\/(h\d\d)-r(\d)\b/.exec(firstLine); if (!m) continue;
  const [arm, batch] = ARMS[m[1]]; const id = m[2], run = Number(m[3]);
  const u = usageOfFile(file); const names = Object.keys(u.models);
  const row = { arm, batch, id, run, passed: passed.get(`${arm}:${id}:${run}`) ?? null, model: names.length === 1 ? names[0] : null, ...(names.length === 1 ? u.models[names[0]] : {}), toolCalls: u.toolCalls, seconds: u.seconds, ...costOf(u.models, prices) };
  if (runs.some((r) => r.arm === arm && r.id === id && r.run === run)) duplicates.push(`${arm}:${id}:${run}`); else runs.push(row);
}
runs.sort((a, b) => a.arm.localeCompare(b.arm) || a.id.localeCompare(b.id) || a.run - b.run);
const sum = (rows, k) => rows.reduce((s, r) => s + (r[k] ?? 0), 0);
const totals = {};
for (const arm of ['default', 'lower']) for (const batch of [1, 2, 'all']) {
  const rows = runs.filter((r) => r.arm === arm && (batch === 'all' || r.batch === batch));
  totals[`${arm}:${batch}`] = { runs: rows.length, passed: rows.filter((r) => r.passed).length, models: [...new Set(rows.map((r) => r.model))], turns: sum(rows, 'turns'), input: sum(rows, 'input'), output: sum(rows, 'output'), cacheRead: sum(rows, 'cacheRead'), cacheWrite5m: sum(rows, 'cacheWrite5m'), cacheWrite1h: sum(rows, 'cacheWrite1h'), cacheWriteUnsplit: sum(rows, 'cacheWriteUnsplit'), seconds: sum(rows, 'seconds'), usd: Math.round(sum(rows, 'usd') * 100) / 100 };
}
const perTask = [...new Set(runs.map((r) => r.id))].sort().map((id) => {
  const of = (arm) => runs.filter((r) => r.id === id && r.arm === arm);
  const d = of('default'), l = of('lower');
  return { id, defaultUsd: Math.round(sum(d, 'usd') * 100) / 100, lowerUsd: Math.round(sum(l, 'usd') * 100) / 100, defaultPassed: `${d.filter((r) => r.passed).length}/${d.length}`, lowerPassed: `${l.filter((r) => r.passed).length}/${l.length}`, defaultSeconds: sum(d, 'seconds'), lowerSeconds: sum(l, 'seconds') };
});
// The output is published; the rows of the held-out tasks are not (qa/kernel/PRIVATE.ko.md). The totals include them.
const heldoutFile = JSON.parse(readFileSync(join(here, '..', 'taskset-2', 'tasks-heldout.json'), 'utf8'));
const heldout = new Set((Array.isArray(heldoutFile) ? heldoutFile : heldoutFile.tasks).map((t) => t.id));
const shown = (rows) => rows.filter((r) => !heldout.has(r.id));
writeFileSync(out, JSON.stringify({ schema: 1, generatedBy: 'qa/kernel/cost-exp/posthoc-calibration.mjs', prices: { source: prices.source, checked: prices.checked }, note: 'Post-hoc. The calibration was not pre-registered as a cost comparison. Two runs per task, each in a fresh project copy, no Main session. ' + NOTE_HELDOUT, duplicates, totals, perTask: shown(perTask), runs: shown(runs) }, null, 1) + '\n');
console.log(JSON.stringify({ runs: runs.length, duplicates, totals }, null, 1));
