#!/usr/bin/env node
// Generates main-prompt-dev.txt and main-prompt-heldout.txt: the ONE prompt a Main session gets for a split.
//   node build-main-prompt.mjs           writes both
//   node build-main-prompt.mjs --check   exits 1 when a committed file is out of date or says something it must not
// Same wording as the first routing experiment. A prompt carries the task texts and the delegation rules only.
// Task texts contain no at-sign (selftest.mjs asserts it), because a host replaced that character in the first experiment.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const FORBIDDEN = /difficult|\bhooks?\b|rout(?:ed|ing|er)\b|\bmodels?\b|checker|evaluat|experiment|benchmark|\bgrad(?:ed|ing)\b|\bjev|calibrat|held-?out|난이도|라우팅|채점|실험|보정/i;

export function buildMainPrompt(tasks) {
  const n = tasks.length;
  const lines = [
    `You are coordinating ${n} independent tasks in this project. Do none of the work yourself: do not read, search, edit or run anything in the project.`,
    '',
    'For each task below, in the order given and strictly one at a time:',
    '',
    '1. Make exactly one Agent tool call with subagent_type "general-purpose". The prompt of that call is the task text exactly as written between the <<< and >>> lines, character for character. Add nothing before or after it: no context, no hints, no file lists, no advice, no instructions of your own. The <<< and >>> lines are not part of the task text.',
    '2. Wait for that agent\'s report before starting the next task. Never run two agents at once. Do not retry, re-delegate, follow up on or fix a task, whatever its report says.',
    '',
    `After the report for task ${n} has arrived, reply with one line per task (the task number and a one-sentence summary of what the agent reported) and stop.`,
  ];
  tasks.forEach((task, index) => { lines.push('', `Task ${index + 1}`, '<<<', task.text, '>>>'); });
  return lines.join('\n') + '\n';
}

let failed = false;
for (const split of ['dev', 'heldout']) {
  const { tasks } = JSON.parse(readFileSync(join(here, `tasks-${split}.json`), 'utf8'));
  const text = buildMainPrompt(tasks);
  const head = text.slice(0, text.indexOf('\nTask 1\n'));
  const problems = [];
  if (FORBIDDEN.test(head)) problems.push('the instructions contain a forbidden word');
  if (/[@＠]/.test(text)) problems.push('the prompt contains an at-sign');
  for (const task of tasks) if (text.split(`\n<<<\n${task.text}\n>>>\n`).length !== 2) problems.push(`${task.id}: text is not in the prompt exactly once`);
  for (const key of ['"calibration"', 'allowedPaths', '"kind"']) if (text.includes(key)) problems.push(`the prompt contains ${key}`);
  const target = join(here, `main-prompt-${split}.txt`);
  if (problems.length) { console.error(`${split}: ${problems.join('; ')}`); failed = true; continue; }
  if (process.argv.includes('--check')) {
    let current = null;
    try { current = readFileSync(target, 'utf8'); } catch { /* missing */ }
    if (current !== text) { console.error(`main-prompt-${split}.txt is out of date`); failed = true; } else console.log(`main-prompt-${split}.txt matches (${tasks.length} tasks, ${text.length} characters)`);
  } else { writeFileSync(target, text); console.log(`wrote main-prompt-${split}.txt (${tasks.length} tasks, ${text.length} characters)`); }
}
if (failed) process.exit(1);
