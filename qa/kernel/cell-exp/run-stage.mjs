#!/usr/bin/env node
// Runs one stage of the cell experiment from cells.json (PROTOCOL.md sections 2 and 5).
//   node run-stage.mjs --stage <n> --work <dir outside any git repository> --copies <another such dir> --results <dir>
//        [--parallel-claude 1] [--parallel-codex 1] [--only-cell a,b] [--only-model a,b]
//        [--timeout-minutes <n>, stage 0 only: the time limit of a counted run is part of the benchmark]
//        [--claude-bin <file>] [--codex-bin <file>] [--codex-ephemeral] [--private-tasks <dir>] [--redo-interrupted] [--clear-codex-home] [--dry-run]
//   stage 0     the first listed effort of every model on the smoke task only; records go to <work>/records/smoke
//               and ledger lines are marked smoke: never counted
//   stage 3     replicate 2 of the cells report.mjs selects by the pre-registered rule (reads the ledger)
//   stage n     (1, 2, 4, ...) the cells cells.json puts into that stage, on every task, replicate 1
// --results names the folder whose ledger.jsonl gets one appended line per attempt (required unless --dry-run).
// --copies names the folder the project copies are made in (required unless --dry-run): a folder of its own, outside
// --work (neither inside nor above it). A read above a copy is detected by the audit, not prevented.
// A run the runner refused to start (run-cell.mjs wrote no result) is reported as runner_error WITH the reason the
// runner gave, on the console and in the stage log. It has no ledger line: nothing ran.
// The first Codex run on a Codex home the CLI has not set up yet is run alone: two sessions that start at once in a
// fresh home both install the CLI's system skills there (seen in stage 0 as an error on stderr).
// Resumable: the attempts of a run are read from the work folder AND from the ledger (a new work folder does not
// make a run new). A (cell, task, replicate) whose last attempt has a result is skipped, except that one whose last
// attempt failed for an infrastructure reason gets at most `maxInfraRetries` more attempts; a model that is not
// entitled is never tried again. After `stopModelAfterConsecutiveInfraFailures` infrastructure failures in a row
// the remaining runs of that model are left for a later invocation. Every decision is appended to
// <work>/stage-log.jsonl.
// Every stage but 0 starts only when `freeze.mjs --check` passes. --dry-run starts nothing and writes nothing: it
// prints the planned runs with the exact command lines (the prompt as its hash, local paths as placeholders).
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COUNTED, LEDGER_FILE, attemptDir, cellInfo, enclosingGitRepo, here, loadCells, loadTaskSet, parseArgs, readAttempts, readJson, readLedger } from './lib.mjs';
import { check as freezeCheck } from './freeze.mjs';
import { collect, stage3Plan } from './report.mjs';
import { runCell } from './run-cell.mjs';
import { sandboxUsable } from './outer-sandbox.mjs';

/**
 * The runs of a stage, in order: [{ cell, model, cli, task, label, rep, smoke }]. `label` is what stands for the
 * task on disk and in the ledger (the id, or a hash for a private set). Stage 3 needs the records of the ledger.
 */
export function planStage(cells, stage, records = [], taskset = null) {
  const tasks = taskset?.taskIds ?? cells.tasks, smokeTask = taskset?.smokeTask ?? cells.smokeTask, label = taskset?.label ?? ((id) => id);
  const item = (id, task, rep, smoke) => { const info = cellInfo(cells, id); return { cell: id, model: info.model, cli: info.cli, task, label: label(task), rep, smoke }; };
  if (stage === 0) return Object.entries(cells.models).map(([key, model]) => item(`${key}-${model.efforts[0].effort}`, smokeTask, 1, true));
  if (stage === 3) return stage3Plan(records, cells).runs.map((run) => item(run.cell, run.task, run.rep, false));
  if (Number.isInteger(stage) && stage >= 1) return cells.cells.filter((c) => c.stage === stage).flatMap((c) => tasks.map((task) => item(c.id, task, 1, false)));
  throw new Error('--stage is 0 or a stage number of cells.json');
}

/**
 * What to do with one run, given its attempts on disk ([{ attempt, result }]):
 *   { action: 'run', attempt }   start this attempt       { action: 'skip', why }   nothing to do, ever or for now
 *   { action: 'blocked', why }   an attempt was interrupted (no result): the operator decides (--redo-interrupted)
 */
export function nextAction(attempts, maxInfraRetries) {
  if (attempts.length === 0) return { action: 'run', attempt: 1 };
  const last = attempts.at(-1);
  if (last.result === null) return { action: 'blocked', why: `attempt ${last.attempt} was interrupted before it wrote a result` };
  const { status, infraReason } = last.result;
  if (COUNTED.includes(status)) return { action: 'skip', why: `done (${status})` };
  if (status === 'infrastructure-failure') {
    if (infraReason === 'not_entitled') return { action: 'skip', why: 'the model is not entitled on this account: recorded as not run' };
    const failures = attempts.filter((a) => a.result?.status === 'infrastructure-failure').length;
    if (failures > maxInfraRetries) return { action: 'skip', why: `infrastructure failure (${infraReason}), no repeat left` };
    return { action: 'run', attempt: last.attempt + 1 };
  }
  return { action: 'skip', why: `${status}: never repeated automatically and never counted` };
}

/**
 * Runs a plan with one pool per CLI. `runOne(item, attempt)` resolves to a result record ({ status, infraReason }).
 * `readState(item)` returns the attempts on disk. Returns { started, skipped, blocked, stopped }.
 * `soloFirst[cli]` true: the first run of that CLI that is started runs alone, the pool starts after it.
 */
export async function runPlan({ plan, cells, parallel, readState, runOne, log = () => {}, soloFirst = {} }) {
  const { maxInfraRetries, stopModelAfterConsecutiveInfraFailures: stopAfter } = cells.run;
  const consecutive = {}, stopped = {}; const started = [], skipped = [], blocked = [];
  const worker = async (queue, onlyOne = false) => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      const label = { cell: item.cell, task: item.label ?? item.task, rep: item.rep };
      if (stopped[item.model]) { skipped.push({ ...label, why: `model stopped: ${stopped[item.model]}` }); log({ event: 'skip', ...label, why: `model stopped: ${stopped[item.model]}` }); continue; }
      const next = nextAction(readState(item), maxInfraRetries);
      if (next.action === 'blocked') { blocked.push({ ...label, why: next.why }); log({ event: 'blocked', ...label, why: next.why }); continue; }
      if (next.action === 'skip') { skipped.push({ ...label, why: next.why }); log({ event: 'skip', ...label, why: next.why }); continue; }
      log({ event: 'start', ...label, attempt: next.attempt });
      const result = await runOne(item, next.attempt);
      started.push({ ...label, attempt: next.attempt, status: result.status, infraReason: result.infraReason ?? null, ...(result.error ? { error: result.error } : {}) });
      log({ event: 'end', ...label, attempt: next.attempt, status: result.status, infraReason: result.infraReason ?? null, pass: result.checker?.passed ?? null, ...(result.error ? { error: result.error } : {}) });
      if (result.status === 'infrastructure-failure' || result.status === 'runner_error') {
        consecutive[item.model] = (consecutive[item.model] ?? 0) + 1;
        if (result.infraReason === 'not_entitled') stopped[item.model] = 'not entitled on this account';
        else if (consecutive[item.model] >= stopAfter) stopped[item.model] = `${consecutive[item.model]} infrastructure failures in a row (last: ${result.infraReason ?? result.status})`;
        else if (result.status === 'infrastructure-failure') queue.push(item); // the one allowed repeat, after the other runs of this CLI
        if (stopped[item.model]) log({ event: 'model-stopped', model: item.model, why: stopped[item.model] });
      } else consecutive[item.model] = 0;
      if (onlyOne) return;
    }
  };
  await Promise.all(['claude', 'codex'].map(async (cli) => {
    const queue = plan.filter((item) => item.cli === cli);
    if (soloFirst[cli]) await worker(queue, true);
    await Promise.all(Array.from({ length: Math.max(1, parallel[cli]) }, () => worker(queue)));
  }));
  return { started, skipped, blocked, stopped };
}

const quote = (arg) => (/^[A-Za-z0-9_\-.,=:/@]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`);

const onDisk = (item) => ({ ...item, task: item.label ?? item.task });

/**
 * The attempts of one run as the ledger and the work folder know them, by attempt number (the work folder wins for
 * a number both have). The ledger counts even when the work folder is new: a run that has a line is not run again.
 */
export function attemptsOf(ledgerLines, benchmarkVersion, work, item) {
  const run = onDisk(item), byNumber = new Map();
  for (const line of ledgerLines) {
    if (line.kind !== 'run' || line.benchmarkVersion !== benchmarkVersion || (line.smoke === true) !== (run.smoke === true) || line.cell !== run.cell || line.task !== run.task || (line.rep ?? 1) !== run.rep) continue;
    byNumber.set(line.attempt ?? 1, { attempt: line.attempt ?? 1, result: { status: line.status, infraReason: line.infraReason ?? null } });
  }
  for (const entry of readAttempts(work, run)) byNumber.set(entry.attempt, entry);
  return [...byNumber.values()].sort((a, b) => a.attempt - b.attempt);
}

/** The lines --dry-run prints. Starts nothing and writes nothing. */
export async function dryRun({ plan, cells, work, options = {}, readState = (item) => readAttempts(work, onDisk(item)) }) {
  const lines = [];
  for (const item of plan) {
    const next = nextAction(readState(item), cells.run.maxInfraRetries);
    const head = `[${item.cli}] ${item.cell} ${item.label ?? item.task} rep${item.rep}`;
    if (next.action !== 'run') { lines.push(`${head}: ${next.action} (${next.why})`); continue; }
    const launch = await runCell({ ...options, cells, cell: item.cell, task: item.task, work, rep: item.rep, attempt: next.attempt, smoke: item.smoke, dryRun: true });
    lines.push(`${head} attempt${next.attempt}: ${[...(launch.wrapper ? [launch.wrapper, '-f', '<profile of the run>'] : []), launch.bin ?? `<${item.cli} not found on PATH>`, ...launch.argv].map(quote).join(' ')}`);
    for (const why of launch.notRunnable ?? []) lines.push(`  NOT RUNNABLE as things are: ${why}`);
  }
  return lines;
}

function runOneProcess(work, options) {
  return (item, attempt) => new Promise((done) => {
    const argv = [join(here, 'run-cell.mjs'), '--cell', item.cell, '--task', item.task, '--work', work, '--results', options.results, '--rep', String(item.rep), '--attempt', String(attempt)];
    if (item.smoke) argv.push('--smoke');
    for (const [flag, value] of [['--copies', options.copies], ['--timeout-minutes', options.timeoutMinutes], ['--claude-bin', options.claudeBin], ['--codex-bin', options.codexBin], ['--private-tasks', options.privateTasks]]) if (value !== undefined) argv.push(flag, String(value));
    if (options.codexEphemeral) argv.push('--codex-ephemeral');
    if (options.clearCodexHome) argv.push('--clear-codex-home');
    // The arguments go in on standard input: a command line that names the cell and the task could be read by the run itself.
    // The runner's own stderr is passed on and its end is kept: when it refuses to start a run, that is the only place the reason is.
    const child = spawn(process.execPath, [argv[0], '--args-stdin'], { stdio: ['pipe', 'ignore', 'pipe'] });
    child.stdin.on('error', () => {}); child.stdin.end(JSON.stringify(argv.slice(1)));
    let tail = '';
    child.stderr.on('data', (chunk) => { process.stderr.write(chunk); tail = (tail + chunk).slice(-2000); });
    const why = () => tail.trim().split('\n').at(-1)?.slice(0, 500) || 'the runner wrote no result and no message';
    child.on('error', (error) => done({ status: 'runner_error', infraReason: null, error: String(error.message ?? error).slice(0, 500) }));
    child.on('close', () => {
      try { done(readJson(join(attemptDir(work, onDisk(item), attempt), 'result.json'))); } catch { done({ status: 'runner_error', infraReason: null, error: why() }); }
    });
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const a = parseArgs(process.argv.slice(2), ['dry-run', 'codex-ephemeral', 'redo-interrupted', 'clear-codex-home']);
    const stage = Number(a.stage);
    const usage = 'usage: run-stage.mjs --stage <n> --work <dir> --copies <dir> --results <dir> [--parallel-claude 1] [--parallel-codex 1] [--timeout-minutes <n>, stage 0 only] [--only-cell a,b] [--only-model a,b] [--claude-bin <file>] [--codex-bin <file>] [--codex-ephemeral] [--private-tasks <dir>] [--redo-interrupted] [--clear-codex-home] [--dry-run]';
    if (a.stage === undefined || !Number.isInteger(stage) || stage < 0 || !a.work) throw new Error(usage);
    if (!a['dry-run'] && !a.results) throw new Error(`--results is required: the folder whose ${LEDGER_FILE} gets one line per attempt\n${usage}`);
    if (!a['dry-run'] && !a.copies) throw new Error(`--copies is required: a folder of its own for the project copies, outside every git repository, neither inside nor above --work\n${usage}`);
    const cells = loadCells();
    if (a['timeout-minutes'] !== undefined) {
      if (stage !== 0) throw new Error(`--timeout-minutes is for stage 0 only: a counted run uses the ${cells.run.timeoutMinutes} minutes of cells.json (another limit is another benchmark version)`);
      if (!(Number(a['timeout-minutes']) > 0) || !Number.isFinite(Number(a['timeout-minutes']))) throw new Error('--timeout-minutes is a positive number');
    }
    const taskset = loadTaskSet(cells, a['private-tasks'] ?? null);
    const work = resolve(a.work);
    if (enclosingGitRepo(work)) throw new Error('the work directory is inside a git repository: choose a directory outside every repository');
    const onlyCell = a['only-cell'] ? a['only-cell'].split(',') : null, onlyModel = a['only-model'] ? a['only-model'].split(',') : null;
    for (const id of onlyCell ?? []) cellInfo(cells, id);
    for (const key of onlyModel ?? []) if (!cells.models[key]) throw new Error(`unknown model: ${key}`);
    const ledger = a.results ? join(resolve(a.results), LEDGER_FILE) : null;
    if (stage === 3 && !(ledger && existsSync(ledger))) throw new Error('stage 3 is planned from the ledger: give --results with the ledger of stages 1 and 2');
    const ledgerLines = ledger && existsSync(ledger) ? readLedger(ledger) : [];
    const records = stage === 3 ? collect(ledgerLines).filter((r) => r.benchmarkVersion === taskset.benchmarkVersion) : [];
    const readState = (item) => attemptsOf(ledgerLines, taskset.benchmarkVersion, work, item);
    const plan = planStage(cells, stage, records, taskset).filter((item) => (!onlyCell || onlyCell.includes(item.cell)) && (!onlyModel || onlyModel.includes(item.model)));
    if (plan.length === 0 && stage !== 3) throw new Error(`no cell of cells.json is in stage ${stage}`);
    const parallel = { claude: Number(a['parallel-claude'] ?? cells.run.parallel.claude), codex: Number(a['parallel-codex'] ?? cells.run.parallel.codex) };
    if (!Number.isInteger(parallel.claude) || !Number.isInteger(parallel.codex) || parallel.claude < 1 || parallel.codex < 1) throw new Error('--parallel-claude and --parallel-codex are whole numbers from 1');
    // Inside the outer sandbox a Codex run can read the sessions folder of its home, where a run in progress keeps its record.
    if (cells.cli.outer !== undefined && parallel.codex !== 1) throw new Error('with the outer sandbox Codex runs go one at a time (--parallel-codex 1): a run in progress keeps its session record in the Codex home, where a second run could read it');
    // The command lines of the user's processes can be listed inside the sandbox (no profile rule hides them), and the Claude
    // runs share the readable part of one home: two Claude runs at once could see each other's commands as they are typed.
    if (cells.cli.outer !== undefined && parallel.claude !== 1) throw new Error('with the outer sandbox Claude runs go one at a time (--parallel-claude 1): the command lines of a run in progress can be listed by another run of the same user');
    const options = { copies: a.copies ? resolve(a.copies) : undefined, timeoutMinutes: a['timeout-minutes'], claudeBin: a['claude-bin'], codexBin: a['codex-bin'], codexEphemeral: a['codex-ephemeral'] === true, clearCodexHome: a['clear-codex-home'] === true, privateTasks: a['private-tasks'], results: a.results ? resolve(a.results) : undefined };
    const frozen = stage === 0 ? null : freezeCheck();
    if (a['dry-run']) {
      console.log(`stage ${stage}: ${plan.length} planned run(s), at most ${parallel.claude} claude and ${parallel.codex} codex at once, timeout ${options.timeoutMinutes ?? cells.run.timeoutMinutes} min, compaction at ${cells.run.autoCompactTokens} tokens, benchmark ${taskset.benchmarkVersion}`);
      if (frozen && !frozen.ok) console.log(`NOT FROZEN: a real run of stage ${stage} would refuse to start (${frozen.messages.at(-1)})`);
      for (const line of await dryRun({ plan, cells, work, options, readState })) console.log(line);
      console.log('dry run: nothing was started, nothing was written');
      process.exit(0);
    }
    if (frozen && !frozen.ok) throw new Error(`stage ${stage} needs the freeze record: ${frozen.messages.join('; ')}`);
    if (cells.cli.outer !== undefined) { const can = sandboxUsable(); if (!can.usable) throw new Error(`the outer sandbox cannot be started: ${can.why}`); }
    mkdirSync(work, { recursive: true });
    const logFile = join(work, 'stage-log.jsonl');
    const log = (entry) => appendFileSync(logFile, JSON.stringify({ at: new Date().toISOString(), stage, ...entry }) + '\n');
    if (a['redo-interrupted']) for (const item of plan) {
      const last = readAttempts(work, onDisk(item)).at(-1);
      if (last && last.result === null) { const dir = attemptDir(work, onDisk(item), last.attempt); renameSync(dir, `${dir}.interrupted-${Date.now()}`); log({ event: 'interrupted-attempt-set-aside', cell: item.cell, task: item.label, rep: item.rep, attempt: last.attempt }); }
    }
    log({ event: 'stage-start', planned: plan.length, parallel, onlyCell, onlyModel });
    // A Codex home without the CLI's system skills has not been used yet: its first session sets it up, alone.
    const codexHome = process.env.CODEX_HOME ?? join(homedir(), '.codex');
    const soloFirst = { codex: !existsSync(join(codexHome, 'skills', '.system')) };
    const summary = await runPlan({ plan, cells, parallel, readState, runOne: runOneProcess(work, options), log, soloFirst });
    log({ event: 'stage-end', started: summary.started.length, skipped: summary.skipped.length, blocked: summary.blocked.length, stopped: summary.stopped });
    const count = (status) => summary.started.filter((s) => s.status === status).length;
    console.log(`stage ${stage}: started ${summary.started.length} (${['passed', 'failed', 'timeout', 'infrastructure-failure', 'misconfigured', 'contaminated', 'needs-review', 'runner_error'].map((s) => `${s} ${count(s)}`).join(', ')}), skipped ${summary.skipped.length}, blocked ${summary.blocked.length}`);
    for (const s of summary.started.filter((entry) => entry.status === 'runner_error')) console.log(`runner error: ${s.cell} ${s.task} rep${s.rep}: ${s.error ?? 'no reason recorded'}`);
    for (const [model, why] of Object.entries(summary.stopped)) console.log(`model stopped: ${model}: ${why}`);
    for (const b of summary.blocked) console.log(`blocked: ${b.cell} ${b.task} rep${b.rep}: ${b.why} (rerun with --redo-interrupted to set it aside and repeat it; record it in PROTOCOL.md section 10)`);
    const bad = summary.started.filter((s) => ['misconfigured', 'contaminated', 'needs-review'].includes(s.status));
    if (bad.length) console.log(`NOT COUNTED: ${bad.map((s) => `${s.cell}/${s.task} ${s.status}`).join(', ')}. Read the result and audit files before running anything else`);
    process.exit(bad.length || Object.keys(summary.stopped).length || summary.blocked.length ? 2 : 0);
  } catch (error) { console.error(String(error.message ?? error)); process.exit(1); }
}
