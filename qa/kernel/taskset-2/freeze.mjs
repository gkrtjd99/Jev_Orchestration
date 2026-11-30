#!/usr/bin/env node
// Hashes of the frozen material of task set 2.
//   node freeze.mjs           writes FROZEN.json
//   node freeze.mjs --check   exits 1 when anything differs from FROZEN.json
// A tree hash is the SHA-256 of "<path>\0<file hash>" lines, sorted by path.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const filesOf = (root, base = root) => readdirSync(root, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory()
  ? filesOf(join(root, entry.name), base) : [relative(base, join(root, entry.name))])).filter((file) => !file.endsWith('.DS_Store')).sort();
const tree = (name) => { const files = filesOf(join(here, name)); return { files: files.length, sha256: sha(files.map((file) => `${file}\0${sha(readFileSync(join(here, name, file)))}`).join('\n')) }; };
const file = (name) => sha(readFileSync(join(here, name)));

const frozen = {
  schema: 1,
  note: 'SHA-256 of the frozen material of task set 2. A tree hash is the hash of "<path>\\0<file hash>" lines, sorted by path.',
  'tasks-dev.json': file('tasks-dev.json'),
  'tasks-heldout.json': file('tasks-heldout.json'),
  'main-prompt-dev.txt': file('main-prompt-dev.txt'),
  'main-prompt-heldout.txt': file('main-prompt-heldout.txt'),
  candidates: tree('candidates'),
  checkers: tree('checkers'),
  template: tree('template'),
  fixtures: tree('fixtures'),
  calibration: tree('calibration'),
};
const text = JSON.stringify(frozen, null, 2) + '\n';
if (process.argv.includes('--check')) {
  let current = null;
  try { current = readFileSync(join(here, 'FROZEN.json'), 'utf8'); } catch { /* missing */ }
  if (current !== text) { console.error('the material differs from FROZEN.json'); process.exit(1); }
  console.log('as frozen');
} else { writeFileSync(join(here, 'FROZEN.json'), text); console.log('wrote FROZEN.json'); }
