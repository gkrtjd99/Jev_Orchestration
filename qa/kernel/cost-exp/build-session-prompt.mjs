#!/usr/bin/env node
// Generates session-prompt.txt: the first (and only) message of each arm's session (PROTOCOL.md section 4).
//   node build-session-prompt.mjs           writes session-prompt.txt
//   node build-session-prompt.mjs --check   exits 1 when the committed file is out of date or a part is not as registered
// session-prompt.txt = session-prefix.txt (one paragraph) + one blank line + ../taskset-2/main-prompt-dev.txt.
// The Main prompt is taken byte for byte; this tool does not regenerate it (../taskset-2/build-main-prompt.mjs does).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const PREFIX_FILE = join(here, 'session-prefix.txt');
export const MAIN_PROMPT_FILE = join(here, '..', 'taskset-2', 'main-prompt-dev.txt');
export const SESSION_PROMPT_FILE = join(here, 'session-prompt.txt');
// The words the Main prompt's own instructions must not contain (../taskset-2/build-main-prompt.mjs), so that the
// paragraph in front of it says nothing about what is measured either.
export const FORBIDDEN = /difficult|\bhooks?\b|rout(?:ed|ing|er)\b|\bmodels?\b|checker|evaluat|experiment|benchmark|\bgrad(?:ed|ing)\b|\bjev|calibrat|held-?out|난이도|라우팅|채점|실험|보정/i;
const AT_SIGN = /[@＠]/;

/** prefix paragraph + blank line + Main prompt. Pure. */
export function buildSessionPrompt(prefix, mainPrompt) {
  return `${prefix.replace(/\n+$/, '')}\n\n${mainPrompt}`;
}

/** What is wrong with the two parts; empty when both are as registered. */
export function problems(prefix, mainPrompt) {
  const out = [];
  const body = prefix.replace(/\n$/, '');
  if (body.trim() === '') out.push('session-prefix.txt is empty');
  if (body.includes('\n')) out.push('session-prefix.txt is not one paragraph on one line');
  if (body !== body.trim()) out.push('session-prefix.txt has leading or trailing white space');
  if (!prefix.endsWith('\n') || prefix.endsWith('\n\n')) out.push('session-prefix.txt must end in exactly one newline');
  if (AT_SIGN.test(prefix)) out.push('session-prefix.txt contains an at-sign');
  if (/[^\x20-\x7e\n]/.test(prefix)) out.push('session-prefix.txt contains a character outside printable ASCII');
  if (FORBIDDEN.test(prefix)) out.push('session-prefix.txt contains a word that says what is measured');
  if (body.length > 400) out.push('session-prefix.txt is longer than one short paragraph (400 characters)');
  for (const [need, pattern] of [['a disposable synthetic project', /disposable synthetic project/i], ['exactly once', /exactly once/i], ['then stop', /then stop/i],
    ['no branches or worktrees', /do not create branches or worktrees/i], ['no questions', /do not ask questions/i]]) {
    if (!pattern.test(body)) out.push(`session-prefix.txt does not say: ${need}`);
  }
  if (AT_SIGN.test(mainPrompt)) out.push('main-prompt-dev.txt contains an at-sign');
  if (!mainPrompt.endsWith('\n') || mainPrompt.trim() === '') out.push('main-prompt-dev.txt is empty or does not end in a newline');
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const prefix = readFileSync(PREFIX_FILE, 'utf8');
  const mainPrompt = readFileSync(MAIN_PROMPT_FILE, 'utf8');
  const found = problems(prefix, mainPrompt);
  const text = buildSessionPrompt(prefix, mainPrompt);
  if (process.argv.includes('--check')) {
    let stored = null;
    try { stored = readFileSync(SESSION_PROMPT_FILE, 'utf8'); } catch { /* reported below */ }
    if (stored !== text) found.push(stored === null ? 'session-prompt.txt is missing' : 'session-prompt.txt is out of date');
    for (const problem of found) console.error(problem);
    if (found.length === 0) console.log('session-prompt.txt matches session-prefix.txt and main-prompt-dev.txt');
    process.exitCode = found.length === 0 ? 0 : 1;
  } else if (found.length) {
    for (const problem of found) console.error(problem);
    process.exitCode = 1;
  } else {
    writeFileSync(SESSION_PROMPT_FILE, text);
    console.log(`session-prompt.txt written (${text.length} characters)`);
  }
}
