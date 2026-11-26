#!/usr/bin/env node
// Builds every table of the cell experiment from the ledger, and from nothing else (PROTOCOL.md section 6): per
// cell the passes, the list-price cost (or its bounds), output tokens, wall time, compactions and requests above the
// price thresholds; the same by task size; then every hypothesis by its mechanical rule.
//   node report.mjs (--results <dir> | --ledger <file>) [--json | --markdown] [--out <file>]
//     --markdown   the tables as Markdown with Korean headings, for a results README to include as they are
// The ledger is <results>/ledger.jsonl, written by run-cell.mjs (one line per attempt) and audit.mjs --review.
// Refused, with the reason and nothing printed:
//   - a line whose verdict was not produced by the checker step (no checker output hash, checker not run after
//     the solver exited, not on the read-only snapshot, or a status that contradicts the checker's verdict)
//   - a line that contradicts itself: a counted status with a model or effort that was not confirmed, with a
//     verification problem or with an audit that is not clean
//   - one benchmark version with two fingerprints or two time limits, one cell with two models, efforts or CLIs
//   - two lines with the same attempt number for one run, attempts out of order, two reviews of one run, a review of
//     a run that is not there or does not need one
// A run that has a counted (or needs-review) line keeps that line whatever follows: later lines of the same run are
// listed as reruns and never used (PROTOCOL.md S1).
// This file holds the reading rules and is a FIXED tool: freeze.mjs fails when it changes after the freeze. The
// state of the freeze record is printed at the top of every report.
// Lines of different benchmark versions are never put into one table: each version gets its own, labelled section.
// Hypotheses and the stage 3 plan are computed for the current benchmark version only.
// Offline and read-only. The output holds no path, no session id and no prompt text.
// Verdicts: supported | not supported | not distinguishable | not computable.
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BENCHMARK_VERSION, COST_RULES, COUNTED, LEDGER_FILE, READING_RULES, RECORDED_FINGERPRINT, STATUSES, loadCells, micro, parseArgs, ratioOf, readLedger, tasksOf } from './lib.mjs';
import { check as freezeCheck, frozenRecord } from './freeze.mjs';

export { COST_RULES };

/** Cost ratio from which two cells are called different (PROTOCOL.md rule R2). */
export const COST_RATIO = READING_RULES.costRatio;

const HASH = /^[0-9a-f]{64}$/;
/** Why a run line of the ledger cannot be used, or null. A verdict counts only when the checker step produced it. */
export function lineProblem(line) {
  if (line.kind === 'review') return typeof line.runId === 'string' && ['cleared', 'contaminated'].includes(line.decision) ? null : 'a review line without a run id or a decision';
  if (line.kind !== 'run') return 'neither a run line nor a review line';
  if (!STATUSES.includes(line.status)) return `unknown status ${line.status}`;
  if (typeof line.benchmarkVersion !== 'string' || !HASH.test(line.benchmarkFingerprint ?? '')) return 'no benchmark version or fingerprint';
  for (const field of ['cell', 'task', 'model', 'effort', 'cli']) if (typeof line[field] !== 'string') return `no ${field}`;
  const hasVerdict = line.pass !== null && line.pass !== undefined;
  if (hasVerdict || COUNTED.includes(line.status) || line.status === 'needs-review') {
    const v = line.verdictSource;
    if (!v || v.step !== 'checker' || !HASH.test(v.checkOutputSha256 ?? '') || !HASH.test(v.checkersSha256 ?? '')) return 'the verdict was not produced by the checker step';
    if (v.afterSolverExit !== true || v.onReadOnlySnapshot !== true) return 'the checker did not run after the solver exited, on the read-only snapshot';
    if (typeof line.pass !== 'boolean') return 'a scored status without a checker verdict';
  }
  if ((line.status === 'passed' && line.pass !== true) || (line.status === 'failed' && line.pass !== false)) return 'the status contradicts the checker verdict';
  // A line that would be counted (now, or after a review clears it) must say of itself that it may be.
  if (COUNTED.includes(line.status) || line.status === 'needs-review') {
    const v = line.verification;
    // The Claude CLI reports no effort: such a line says so itself (effortOk null, basis "requested-not-observable") and is never read as confirmed.
    const effortStands = v && (v.effortOk === true || (v.effortOk === null && line.cli === 'claude' && v.effortBasis === 'requested-not-observable'));
    if (!v || v.modelOk !== true || !effortStands) return 'a scored status without a confirmed model, or with an effort that is neither observed nor established as requested';
    if (!Array.isArray(v.problems) || v.problems.length > 0) return 'a scored status with a verification problem';
    const wanted = line.status === 'needs-review' ? 'needs-review' : 'clean';
    if (line.audit?.verdict !== wanted) return `status ${line.status} with an audit verdict of ${line.audit?.verdict ?? 'nothing'}`;
    if (line.smoke !== true && !(typeof line.timeoutMinutes === 'number' && line.timeoutMinutes > 0)) return 'a scored run without its time limit';
  }
  return null;
}

const slim = (line, review) => {
  const cleared = line.status === 'needs-review' && review?.decision === 'cleared';
  const status = cleared ? (line.timedOut ? 'timeout' : line.pass ? 'passed' : 'failed') : line.status === 'needs-review' && review?.decision === 'contaminated' ? 'contaminated' : line.status;
  const t = line.tokens ?? {};
  return {
    status, reviewed: review?.decision ?? null, reviewBlind: review ? review.verdictVisibleToReviewer === false : null, statusDetail: line.statusDetail ?? null, infraReason: line.infraReason ?? null, timedOut: line.timedOut === true, wallSeconds: line.wallSeconds ?? null,
    passed: typeof line.pass === 'boolean' ? line.pass : null, failedChecks: line.failedChecks ?? null, unattributedChanges: line.unattributedChanges ?? null,
    lowerUsd: line.cost?.lowerUsd ?? null, upperUsd: line.cost?.upperUsd ?? null, costNotes: line.cost?.notes ?? [],
    outputTokens: t.output ?? null, granularity: t.granularity ?? null, compactions: line.compactions ?? null,
    usageCheck: { outputSource: t.outputSource ?? null, inputSideMatchesResult: t.inputSideMatchesResult ?? null, outputGap: t.outputGap ?? null, rolloutSumMatchesTotal: t.rolloutSumMatchesTotal ?? null, rolloutMatchesStream: t.rolloutMatchesStream ?? null },
    over272k: line.thresholdCrossings?.requestsAbove272k ?? null, tierAbove: line.thresholdCrossings?.priceTier?.above ?? null, tierOver: line.thresholdCrossings?.priceTier?.requests ?? null,
    maxRequestInputTokens: line.maxRequestInputTokens ?? null, modelOk: line.verification?.modelOk ?? null, effortOk: line.verification?.effortOk ?? null, effortBasis: line.verification?.effortBasis ?? null,
    builtinPlugins: Array.isArray(line.verification?.builtinPlugins) ? [...line.verification.builtinPlugins].sort() : null, otherModels: line.verification?.otherModels ?? null,
    problems: line.verification?.problems ?? [], warnings: line.verification?.warnings ?? [], audit: line.audit?.verdict ?? null, auditCategories: Object.keys({ ...line.audit?.contaminated, ...line.audit?.unclassified }),
    // what the audit verdict rests on: the reading of the tool calls alone, or (Claude) that reading with the read
    // restriction the OS enforced, which narrows what a reviewer has to rule out and never clears a finding
    // ... or (both CLIs) the outer sandbox around the whole CLI: findings the reading cannot follow are covered and counted
    auditBasis: line.audit?.basis ?? 'pattern', auditNarrowed: line.audit?.narrowedByEnforcement ?? {}, deniedAttempts: line.audit?.deniedAttempts ?? null,
    auditCovered: line.audit?.coveredByOuterSandbox ?? {}, deniedByOuterSandbox: line.audit?.deniedByOuterSandbox ?? {},
    // tool uses the Claude CLI refused that named a place outside the copy (a file tool, a Bash command; `bashGuarded`
    // of the Bash commands named a place the audit guards): the run is counted all the same, and why the CLI refused a
    // Bash command is not established (PROTOCOL.md sections 4.4 and 8). null: not recorded.
    refusedOutside: line.verification?.refusedOutsideCopy ? { fileTools: line.verification.refusedOutsideCopy.fileTools ?? 0, bash: line.verification.refusedOutsideCopy.bash ?? 0, bashGuarded: line.verification.refusedOutsideCopy.bashGuarded ?? 0 } : null,
    model: line.model, effort: line.effort, cli: line.cli, size: line.size ?? null, taskSet: line.taskSet ?? null, timeoutMinutes: line.timeoutMinutes ?? null, attempt: line.attempt ?? 1, rerunOfUncounted: line.rerunOfUncounted === true,
    cliVersion: line.cliVersion ?? null, harnessVersion: line.harnessVersion ?? null, priceVersion: line.priceVersion ?? null,
    date: typeof line.startedAt === 'string' ? line.startedAt.slice(0, 10) : null, runId: line.runId ?? null,
  };
};

/** A status that settles a run: its line stays the line of the run whatever is appended later. */
const settles = (line) => COUNTED.includes(line.status) || line.status === 'needs-review';

/**
 * The ledger as one record per (benchmark version, cell, task, replicate): [{ benchmarkVersion, benchmarkFingerprint,
 * cell, task, rep, smoke, attempts, infraAttempts, final, rerunsIgnored, earlierUncounted }].
 *   final             the FIRST attempt with a counted or needs-review status; when there is none, the last attempt
 *   rerunsIgnored     [{ attempt, status }] of the lines after `final`: a rerun of a settled run, never used (S1)
 *   earlierUncounted  statuses, before `final`, of attempts that were neither counted nor an infrastructure failure
 *                     (a rerun after a misconfigured or contaminated attempt: a deviation, S5), each with the verdict
 *                     of its audit when that was not clean
 * Throws when a line cannot be used or the ledger contradicts itself.
 */
export function collect(lines) {
  const refuse = (text) => { throw new Error(`the ledger is refused: ${text}`); };
  const bad = lines.map((line, index) => [index + 1, lineProblem(line)]).filter(([, problem]) => problem);
  if (bad.length) refuse(`${bad.slice(0, 10).map(([n, problem]) => `line ${n}: ${problem}`).join('; ')}${bad.length > 10 ? `; and ${bad.length - 10} more` : ''}`);
  const fingerprints = new Map(), limits = new Map(), identities = new Map(), runs = new Map();
  for (const line of lines) if (line.kind === 'run') {
    const known = fingerprints.get(line.benchmarkVersion);
    if (known && known !== line.benchmarkFingerprint) refuse(`benchmark version ${line.benchmarkVersion} has two fingerprints. What is measured changed without a new version`);
    fingerprints.set(line.benchmarkVersion, line.benchmarkFingerprint);
    if (line.smoke !== true && settles(line)) {
      const limit = limits.get(line.benchmarkVersion);
      if (limit !== undefined && limit !== line.timeoutMinutes) refuse(`benchmark version ${line.benchmarkVersion} has runs with two time limits (${limit} and ${line.timeoutMinutes} minutes)`);
      limits.set(line.benchmarkVersion, line.timeoutMinutes);
    }
    const cellKey = `${line.benchmarkVersion}|${line.cell}`, identity = [line.model, line.effort, line.cli].join(' / ');
    if (identities.has(cellKey) && identities.get(cellKey) !== identity) refuse(`cell ${line.cell} of benchmark version ${line.benchmarkVersion} names two models, efforts or CLIs (${identities.get(cellKey)}; ${identity})`);
    identities.set(cellKey, identity);
    if (typeof line.runId === 'string') runs.set(line.runId, line);
  }
  const reviews = new Map();
  for (const line of lines) if (line.kind === 'review') {
    if (reviews.has(line.runId)) refuse(`run ${line.runId} has two review lines: a run is reviewed once`);
    if (runs.get(line.runId)?.status !== 'needs-review') refuse(`a review line names run ${line.runId}, which ${runs.has(line.runId) ? 'does not need a review' : 'is not in the ledger'}`);
    reviews.set(line.runId, line);
  }
  const groups = new Map();
  for (const line of lines) if (line.kind === 'run') {
    const key = [line.benchmarkVersion, line.smoke === true, line.cell, line.task, line.rep ?? 1].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(line);
  }
  return [...groups.values()].map((attempts) => {
    attempts.forEach((line, i) => { if (i > 0 && (line.attempt ?? 1) <= (attempts[i - 1].attempt ?? 1)) refuse(`${line.cell}/${line.task} rep ${line.rep ?? 1}: attempt ${line.attempt ?? 1} follows attempt ${attempts[i - 1].attempt ?? 1} (an attempt number is used once, in order)`); });
    const at = attempts.findIndex(settles);
    const chosen = at === -1 ? attempts.at(-1) : attempts[at];
    const before = at === -1 ? attempts.slice(0, -1) : attempts.slice(0, at);
    return { benchmarkVersion: chosen.benchmarkVersion, benchmarkFingerprint: chosen.benchmarkFingerprint, cell: chosen.cell, task: chosen.task, rep: chosen.rep ?? 1, smoke: chosen.smoke === true,
      attempts: attempts.length, infraAttempts: attempts.filter((line) => line.status === 'infrastructure-failure').length, final: slim(chosen, reviews.get(chosen.runId)),
      rerunsIgnored: at === -1 ? [] : attempts.slice(at + 1).map((line) => ({ attempt: line.attempt ?? 1, status: line.status })),
      // what the audit of such an attempt said goes with its status: a misconfigured attempt whose audit left a
      // question (a refused attempt on an answer zone) is not settled by the run that replaced it
      earlierUncounted: before.filter((line) => line.status !== 'infrastructure-failure').map((line) => (line.status !== 'contaminated' && ['needs-review', 'contaminated'].includes(line.audit?.verdict) ? `${line.status} (audit: ${line.audit.verdict}${line.audit.deniedAttempts ? `, denied attempts ${line.audit.deniedAttempts}` : ''})` : line.status)) };
  });
}

const sumOrNull = (values) => (values.some((v) => v === null || v === undefined) ? null : values.reduce((a, v) => a + v, 0));
const oneVersion = (records) => {
  const versions = new Set(records.map((r) => r.benchmarkVersion));
  if (versions.size > 1) throw new Error(`results of different benchmark versions are never put into one table (${[...versions].join(', ')})`);
};

/**
 * One cell over a task set and replicates, within ONE benchmark version. `complete` = every expected run is counted
 * and scored. `perReplicate` is the number of tasks one replicate is expected to have (default: the tasks given;
 * null = not known, then nothing is ever complete). Costs are summed in whole micro-dollars.
 */
export function aggregate(records, cell, tasks, reps = [1], perReplicate = tasks.length) {
  oneVersion(records);
  const mine = new Map(records.filter((r) => !r.smoke && r.cell === cell).map((r) => [`${r.task}|${r.rep}`, r]));
  const counted = [], notCounted = [], passedTasks = [];
  let infraAttempts = 0;
  for (const rep of reps) for (const task of tasks) {
    const record = mine.get(`${task}|${rep}`);
    if (record) infraAttempts += record.infraAttempts;
    if (record && COUNTED.includes(record.final.status) && record.final.passed !== null) { counted.push(record.final); if (record.final.passed) passedTasks.push(`${task}|${rep}`); }
    else notCounted.push({ task, rep, status: record ? record.final.status : 'not run', reason: record?.final.infraReason ?? record?.final.statusDetail ?? null });
  }
  const lower = sumOrNull(counted.map((f) => (f.lowerUsd === null ? null : micro(f.lowerUsd)))), upper = sumOrNull(counted.map((f) => (f.upperUsd === null ? null : micro(f.upperUsd))));
  const tiered = counted.filter((f) => f.tierAbove !== null);
  const distinct = (field) => [...new Set(counted.map((f) => f[field]).filter((v) => v !== null))].sort();
  const expected = perReplicate === null ? null : perReplicate * reps.length;
  return {
    cell, expected, counted: counted.length, complete: expected !== null && notCounted.length === 0 && counted.length === expected, passed: counted.filter((f) => f.passed).length, passedTasks,
    cost: counted.length === 0 || lower === null || upper === null ? null : { lower: lower / 1e6, upper: upper / 1e6 },
    outputTokens: counted.length ? sumOrNull(counted.map((f) => f.outputTokens)) : null,
    wallSeconds: counted.length ? Math.round(sumOrNull(counted.map((f) => f.wallSeconds)) ?? NaN) || null : null,
    runsCompacted: counted.length === 0 || counted.some((f) => f.compactions === null) ? null : counted.filter((f) => f.compactions > 0).length,
    requestsOver272k: counted.length ? sumOrNull(counted.map((f) => f.over272k)) : null,
    priceTierAbove: tiered.length ? tiered[0].tierAbove : null, requestsOverPriceTier: tiered.length ? sumOrNull(tiered.map((f) => f.tierOver)) : null,
    timeouts: counted.filter((f) => f.timedOut).length, cliErrors: counted.filter((f) => f.statusDetail === 'cli-error').length, infraAttempts, notCounted,
    cliVersions: distinct('cliVersion'), dates: distinct('date'), harnessVersions: distinct('harnessVersion'), priceVersions: distinct('priceVersion'),
    // the built-in plugin sets the counted sessions report (Claude), each once: more than one = not one condition
    pluginSets: [...new Set(counted.filter((f) => f.builtinPlugins !== null).map((f) => JSON.stringify(f.builtinPlugins)))].sort().map((text) => JSON.parse(text)),
    // how often the counted runs of the cell met a refusal of the CLI for a place outside the copy: { runs, bash,
    // fileTools }, or null when no counted line records it (a Codex cell, a ledger of an earlier harness)
    refusedOutsideCopy: refusedOutsideOf(counted),
  };
}

function refusedOutsideOf(counted) {
  const known = counted.filter((f) => f.refusedOutside);
  if (known.length === 0) return null;
  const sum = (field) => known.reduce((total, f) => total + f.refusedOutside[field], 0);
  return { runs: known.filter((f) => f.refusedOutside.bash + f.refusedOutside.fileTools > 0).length, bash: sum('bash'), bashGuarded: sum('bashGuarded'), fileTools: sum('fileTools') };
}

/** Passes compared over k replicates: a difference of up to k (1 per 10-task pass) is not distinguishable. */
export function passRelation(d, k = 1) { return d === 0 ? 'same' : d > k ? 'more' : d < -k ? 'fewer' : 'indistinct'; }

// The threshold 1.2 as the fraction 6/5. Every comparison with it is a cross-multiplication of whole micro-dollars:
// a ratio of exactly 1.2 (or exactly 1/1.2) must fall on the side the rule names, which a floating-point quotient
// does not guarantee.
const [NUM, DEN] = READING_RULES.costRatioFraction;
/** The four bounds of a ratio in micro-dollars. A ratio given as plain numbers (tests) is taken against a base of 1. */
const boundsOf = (ratio) => ratio.micro ?? { testLower: micro(ratio.lower), testUpper: micro(ratio.upper), baseLower: 1e6, baseUpper: 1e6 };
/** Where the interval of a cost ratio (test / base) lies: 'below' (< 1.2), 'atLeast' (>= 1.2), or null when it straddles 1.2 or is unknown. */
export function costSide(ratio) {
  if (ratio === null) return null;
  const b = boundsOf(ratio);
  return DEN * b.testUpper < NUM * b.baseLower ? 'below' : DEN * b.testLower >= NUM * b.baseUpper ? 'atLeast' : null;
}
/** 'cheaper' (<= 1/1.2), 'band' (between 1/1.2 and 1.2), 'dearer' (>= 1.2), or null. */
export function costBand(ratio) {
  if (ratio === null) return null;
  const b = boundsOf(ratio);
  if (NUM * b.testUpper <= DEN * b.baseLower) return 'cheaper';
  if (DEN * b.testLower >= NUM * b.baseUpper) return 'dearer';
  return NUM * b.testLower > DEN * b.baseUpper && DEN * b.testUpper < NUM * b.baseLower ? 'band' : null;
}

/** The pre-registered rules. d = passes(test) - passes(base); ratio = cost(test) / cost(base) as an interval. */
export const RULES = {
  // H1: the higher effort (test) is worth it when it passes more, or the same at less than 1.2 times the cost.
  higherEffortWorthIt(d, ratio, k) {
    const rel = passRelation(d, k);
    if (rel === 'more') return 'supported';
    if (rel === 'fewer') return 'not supported';
    if (rel === 'indistinct') return 'not distinguishable';
    const side = costSide(ratio);
    return side === 'below' ? 'supported' : side === 'atLeast' ? 'not supported' : 'not computable';
  },
  // H2: the cheaper slot (test) does not pass less and costs 1/1.2 or less.
  cheaperAndNotWorse(d, ratio, k) {
    const rel = passRelation(d, k);
    if (rel === 'fewer') return 'not supported';
    if (rel === 'indistinct' && d < 0) return 'not distinguishable';
    const band = costBand(ratio);
    return band === 'cheaper' ? 'supported' : band === 'band' ? 'not distinguishable' : band === 'dearer' ? 'not supported' : 'not computable';
  },
  // H3: the higher effort (test) passes more.
  morePasses(d, _ratio, k) { const rel = passRelation(d, k); return rel === 'more' ? 'supported' : rel === 'indistinct' ? 'not distinguishable' : 'not supported'; },
  // H4: the lower effort (test) does not pass less. supported -> the lower effort is the choice, not supported -> the higher.
  lowerEffortNotWorse(d, _ratio, k) { const rel = passRelation(d, k); return rel === 'fewer' ? 'not supported' : rel === 'indistinct' && d < 0 ? 'not distinguishable' : 'supported'; },
  // H5: test does not pass less and costs less than 1.2 times base.
  notWorseAndCostBelow(d, ratio, k) {
    const rel = passRelation(d, k);
    if (rel === 'fewer') return 'not supported';
    if (rel === 'indistinct' && d < 0) return 'not distinguishable';
    const side = costSide(ratio);
    return side === 'below' ? 'supported' : side === 'atLeast' ? 'not supported' : 'not computable';
  },
  // H6: the higher slot (test) passes the same number (or clearly fewer): it is not needed.
  samePasses(d, _ratio, k) { const rel = passRelation(d, k); return rel === 'indistinct' ? 'not distinguishable' : rel === 'more' ? 'not supported' : 'supported'; },
  // H7: one run of one task against three runs of another effort. Reported, never judged.
  referenceOnly() { return 'not computable'; },
};
const shown = (ratio) => ratio && { lower: Math.round(ratio.lower * 1e6) / 1e6, upper: Math.round(ratio.upper * 1e6) / 1e6 };
const bothPassedRatio = (a, b, records) => {
  const shared = a.passedTasks.filter((key) => b.passedTasks.includes(key));
  if (shared.length === 0) return null;
  const cost = (cell) => {
    const by = new Map(records.filter((r) => !r.smoke && r.cell === cell).map((r) => [`${r.task}|${r.rep}`, r.final]));
    const picked = shared.map((key) => by.get(key));
    const lower = sumOrNull(picked.map((f) => (f.lowerUsd === null ? null : micro(f.lowerUsd)))), upper = sumOrNull(picked.map((f) => (f.upperUsd === null ? null : micro(f.upperUsd))));
    return lower === null || upper === null ? null : { lower: lower / 1e6, upper: upper / 1e6 };
  };
  return { tasks: shared.length, ratio: shown(ratioOf(cost(a.cell), cost(b.cell))) };
};

/**
 * Every hypothesis, pair by pair. Pairs are never combined into one verdict.
 * Replicates (R3): a pair whose two cells are complete on both replicates is read over both. A pair that stage 3
 * selects and that has any replicate-2 line is NOT read from replicate 1 alone: until replicate 2 is complete its
 * verdict is `not computable`. `frozenIds` (ids of the hypotheses in the freeze record, or null without a record)
 * marks a hypothesis that was added later.
 */
export function evaluateHypotheses(records, cells, frozenIds = null) {
  const out = [];
  const plan = stage3Plan(records, cells);
  for (const h of cells.hypotheses) {
    const tasks = tasksOf(cells, h.tasks);
    const registered = frozenIds === null ? 'no freeze record' : frozenIds.includes(h.id) ? 'frozen' : 'added after the freeze';
    for (const pair of h.pairs) {
      const entry = { hypothesis: h.id, rule: h.rule, claim: h.claim, tasks: h.tasks, base: pair.base, test: pair.test, registered };
      if (h.rule === 'referenceOnly') {
        const test = aggregate(records, pair.test, tasks, [1]);
        out.push({ ...entry, verdict: 'not computable', why: 'reference only: one run, another effort; never judged', testCost: test.cost, testPassed: test.complete ? test.passed : null, reference: h.reference });
        continue;
      }
      const two = aggregate(records, pair.base, tasks, [1, 2]).complete && aggregate(records, pair.test, tasks, [1, 2]).complete;
      const selected = plan.pairs.some((p) => p.hypothesis === h.id && p.base === pair.base && p.test === pair.test);
      const started = records.some((r) => !r.smoke && r.rep === 2 && (r.cell === pair.base || r.cell === pair.test) && tasks.includes(r.task));
      if (!two && selected && started) {
        const second = [pair.base, pair.test].flatMap((cell) => aggregate(records, cell, tasks, [2]).notCounted.map((n) => `${cell}/${n.task}`));
        out.push({ ...entry, verdict: 'not computable', why: `replicate 2 was started for this pair and is not complete: ${second.join(', ')}`, replicates: 2, secondReplicate: 'incomplete' });
        continue;
      }
      const reps = two ? [1, 2] : [1];
      const base = aggregate(records, pair.base, tasks, reps), test = aggregate(records, pair.test, tasks, reps);
      if (!base.complete || !test.complete) {
        out.push({ ...entry, verdict: 'not computable', why: `runs missing or not counted: ${[...base.notCounted.map((n) => `${pair.base}/${n.task}`), ...test.notCounted.map((n) => `${pair.test}/${n.task}`)].join(', ')}`, replicates: reps.length });
        continue;
      }
      const d = test.passed - base.passed, ratio = ratioOf(test.cost, base.cost);
      // Sessions of one comparison that did not have the same built-in plugins: named, never corrected for.
      const sets = [...base.pluginSets, ...test.pluginSets];
      const unequal = [...new Set(sets.flat())].filter((name) => !sets.every((set) => set.includes(name))).sort();
      if (unequal.length) entry.pluginsDiffer = unequal;
      const verdict = RULES[h.rule](d, ratio, reps.length);
      // The verdict rests on the cost ratio when the passes alone do not give it.
      const byCost = COST_RULES.includes(h.rule) && verdict !== 'not computable' && RULES[h.rule](d, null, reps.length) === 'not computable';
      out.push({ ...entry, verdict, replicates: reps.length, secondReplicate: two ? 'read' : selected ? 'selected by the stage 3 rule, not run' : null,
        decidedBy: verdict === 'not computable' ? null : byCost ? 'cost' : 'passes',
        basePassed: base.passed, testPassed: test.passed, of: base.expected, passDifference: d,
        baseCost: base.cost, testCost: test.cost, costRatio: shown(ratio), bothPassed: bothPassedRatio(base, test, records),
        why: verdict === 'not computable' ? 'the cost ratio is unknown or its bounds lie on both sides of the threshold' : null });
    }
  }
  return out;
}

/**
 * Stage 3 (PROTOCOL.md section 5, S3): one more replicate for the cells of every pair whose first replicate is complete
 * and has a pass difference of exactly 1, or (rules that read cost only) a cost ratio that may lie between 1/1.2
 * and 1.2. Pairs are taken in the order of cells.json while the total stays within the cap.
 */
export function stage3Plan(records, cells) {
  const runs = new Map(), pairs = [], leftOut = [];
  for (const h of cells.hypotheses) {
    if (h.rule === 'referenceOnly') continue;
    const tasks = tasksOf(cells, h.tasks);
    for (const pair of h.pairs) {
      const base = aggregate(records, pair.base, tasks, [1]), test = aggregate(records, pair.test, tasks, [1]);
      if (!base.complete || !test.complete) continue;
      const d = test.passed - base.passed, ratio = ratioOf(test.cost, base.cost);
      const reasons = [];
      if (Math.abs(d) === 1) reasons.push('pass difference of 1');
      if (COST_RULES.includes(h.rule) && ratio !== null && !['cheaper', 'dearer'].includes(costBand(ratio))) reasons.push('cost ratio between 1/1.2 and 1.2');
      if (reasons.length === 0) continue;
      const wanted = [pair.base, pair.test].flatMap((cell) => tasks.map((task) => `${cell}|${task}`)).filter((key) => !runs.has(key));
      if (runs.size + wanted.length > cells.run.stage3MaxRuns) { leftOut.push({ hypothesis: h.id, base: pair.base, test: pair.test, reasons }); continue; }
      for (const key of wanted) runs.set(key, { cell: key.split('|')[0], task: key.split('|')[1], rep: 2 });
      pairs.push({ hypothesis: h.id, base: pair.base, test: pair.test, reasons });
    }
  }
  const order = (run) => cells.cells.findIndex((c) => c.id === run.cell) * 100 + cells.tasks.indexOf(run.task);
  return { runs: [...runs.values()].sort((a, b) => order(a) - order(b)), pairs, leftOut, cap: cells.run.stage3MaxRuns };
}

const firstSeen = (values) => [...new Set(values)];

/** The state of the freeze record, for the head of a report: { ok, messages, hypotheses: ids in the record | null }. */
export function freezeState() {
  const { ok, messages } = freezeCheck();
  const record = frozenRecord();
  return { ok, messages, hypotheses: record?.cells?.hypotheses ? Object.keys(record.cells.hypotheses) : null };
}

/**
 * The report of a ledger: one section per benchmark version. `lines` are the parsed ledger lines. `freeze` is the
 * result of freezeState() (null = not looked at: the report says so).
 */
export function buildReport(lines, cells = loadCells(), { freeze = null } = {}) {
  const all = collect(lines);
  const versions = firstSeen([BENCHMARK_VERSION, ...all.map((r) => r.benchmarkVersion)]).filter((v) => all.some((r) => r.benchmarkVersion === v) || v === BENCHMARK_VERSION);
  const sections = versions.map((version) => {
    const records = all.filter((r) => r.benchmarkVersion === version);
    const counted = records.filter((r) => !r.smoke);
    const current = version === BENCHMARK_VERSION;
    const otherLimit = current ? counted.find((r) => (COUNTED.includes(r.final.status) || r.final.status === 'needs-review' || r.final.reviewed) && r.final.timeoutMinutes !== cells.run.timeoutMinutes) : null;
    if (otherLimit) throw new Error(`the ledger is refused: ${otherLimit.cell}/${otherLimit.task} ran with a time limit of ${otherLimit.final.timeoutMinutes} minutes; benchmark ${version} has ${cells.run.timeoutMinutes}`);
    // The task universe: cells.json for the current version. For another version the report has only the ledger:
    // the tasks are the ones its lines name, and the denominators are the sizes its lines record (`taskSet`). Where
    // no line records them, nothing of that version is called complete.
    const tasks = current ? cells.tasks : firstSeen(counted.map((r) => r.task)).sort();
    const sizes = current ? cells.sizes : Object.fromEntries(firstSeen(counted.map((r) => r.final.size ?? 'unsized')).sort().map((size) => [size, tasks.filter((t) => counted.some((r) => r.task === t && (r.final.size ?? 'unsized') === size))]));
    const recorded = current ? null : counted.map((r) => r.final.taskSet).find((t) => t && Number.isInteger(t.tasks)) ?? null;
    const expectedOf = (name, set) => (current ? set.length : name === 'all' ? recorded?.tasks ?? null : Number.isInteger(recorded?.sizes?.[name]) ? recorded.sizes[name] : null);
    const cellIds = firstSeen([...(current ? cells.cells.map((c) => c.id) : []), ...counted.map((r) => r.cell)]);
    const sets = { all: tasks, ...sizes };
    const cellRows = cellIds.map((id) => {
      const sample = records.find((r) => r.cell === id)?.final ?? null, declared = cells.cells.find((c) => c.id === id);
      const second = aggregate(records, id, tasks, [2], expectedOf('all', tasks));
      return { cell: id, model: sample?.model ?? (declared ? cells.models[declared.model].id : null), cli: sample?.cli ?? (declared ? cells.models[declared.model].cli : null), effort: sample?.effort ?? declared?.effort ?? null,
        stage: declared?.stage ?? null, ...Object.fromEntries(Object.entries(sets).map(([name, set]) => [name, aggregate(records, id, set, [1], expectedOf(name, set))])),
        replicate2: records.some((r) => !r.smoke && r.cell === id && r.rep === 2) ? second : null };
    });
    const check = (f) => (f.cli === 'claude' ? (f.usageCheck.outputSource === 'result event' ? `output from the result event, input side ${f.usageCheck.inputSideMatchesResult ? 'ok' : 'differs'}` : f.usageCheck.outputSource === 'not known' ? 'output tokens not known' : f.usageCheck.outputGap === null ? 'output total not checked' : `output gap ${f.usageCheck.outputGap}`)
      : `rollout sum ${f.usageCheck.rolloutSumMatchesTotal === null ? 'not checked' : f.usageCheck.rolloutSumMatchesTotal ? 'ok' : 'differs'}, stream ${f.usageCheck.rolloutMatchesStream === null ? 'not checked' : f.usageCheck.rolloutMatchesStream ? 'ok' : 'differs'}`);
    const smoke = records.filter((r) => r.smoke).map((r) => ({ cell: r.cell, task: r.task, attempts: r.attempts, status: r.final.status, statusDetail: r.final.statusDetail, infraReason: r.final.infraReason,
      modelOk: r.final.modelOk, effortOk: r.final.effortOk, effortBasis: r.final.effortBasis, problems: r.final.problems, warnings: r.final.warnings, audit: r.final.audit, auditCategories: r.final.auditCategories, auditBasis: r.final.auditBasis, auditNarrowed: r.final.auditNarrowed, auditCovered: r.final.auditCovered, deniedByOuterSandbox: r.final.deniedByOuterSandbox, deniedAttempts: r.final.deniedAttempts, reviewed: r.final.reviewed, reviewBlind: r.final.reviewBlind, refusedOutside: r.final.refusedOutside,
      costReadable: r.final.lowerUsd !== null, costExact: r.final.lowerUsd !== null && r.final.lowerUsd === r.final.upperUsd, costNotes: r.final.costNotes, usageCheck: check(r.final), granularity: r.final.granularity, passed: r.final.passed, cliVersion: r.final.cliVersion }));
    const notCounted = counted.filter((r) => !COUNTED.includes(r.final.status)).map((r) => ({ cell: r.cell, task: r.task, rep: r.rep, attempts: r.attempts, status: r.final.status,
      reason: r.final.infraReason ?? r.final.statusDetail ?? (r.final.auditCategories.join(', ') || null), problems: r.final.problems, runId: r.final.runId }));
    const repeated = counted.filter((r) => r.infraAttempts > 0).map((r) => ({ cell: r.cell, task: r.task, rep: r.rep, infraAttempts: r.infraAttempts, finalStatus: r.final.status }));
    // Every run a person decided on, stage 0 included: a decision changes the status shown, so it is never silent.
    const reviewed = records.filter((r) => r.final.reviewed).map((r) => ({ cell: r.cell, task: r.task, rep: r.rep, decision: r.final.reviewed, status: r.final.status, blind: r.final.reviewBlind === true, smoke: r.smoke }));
    // Counted runs in whose audit the enforced read restriction narrowed findings: counted because a person cleared them.
    const enforced = counted.filter((r) => COUNTED.includes(r.final.status) && r.final.auditBasis === 'enforced-read-restriction').map((r) => ({ cell: r.cell, task: r.task, rep: r.rep, status: r.final.status, narrowed: r.final.auditNarrowed, deniedAttempts: r.final.deniedAttempts }));
    // Counted runs in which an attempt on a place the audit guards was refused (by the operating system under the outer
    // sandbox, or by the CLI): the attempt did not read the place and the run is counted - and it is never silent.
    const refusedGuarded = counted.filter((r) => COUNTED.includes(r.final.status) && (Object.keys(r.final.deniedByOuterSandbox).length > 0 || r.final.deniedAttempts > 0))
      .map((r) => ({ cell: r.cell, task: r.task, rep: r.rep, status: r.final.status, places: r.final.deniedByOuterSandbox, deniedAttempts: r.final.deniedAttempts }));
    // Deviations from "one run per cell and task": a line after a settled one (ignored), a run after an attempt that was not counted (used).
    const reruns = counted.filter((r) => r.rerunsIgnored.length > 0 || r.earlierUncounted.length > 0).map((r) => ({ cell: r.cell, task: r.task, rep: r.rep, usedAttempt: r.final.attempt, usedStatus: r.final.status,
      ignored: r.rerunsIgnored.map((x) => `attempt ${x.attempt} ${x.status}`), after: r.earlierUncounted }));
    const cliErrors = counted.filter((r) => COUNTED.includes(r.final.status) && r.final.statusDetail === 'cli-error').map((r) => ({ cell: r.cell, task: r.task, rep: r.rep, status: r.final.status }));
    const noCost = counted.filter((r) => COUNTED.includes(r.final.status) && (r.final.lowerUsd === null || r.final.upperUsd === null)).map((r) => ({ cell: r.cell, task: r.task, rep: r.rep, notes: r.final.costNotes }));
    const distinct = (field) => firstSeen(records.map((r) => r.final[field]).filter((v) => v !== null)).sort();
    const fingerprint = records[0]?.benchmarkFingerprint ?? null;
    return { benchmarkVersion: version, benchmarkFingerprint: fingerprint, current, runs: records.length, sizes, tasks,
      // The ledger carries the current version NAME with a fingerprint version.json does not record: its lines were
      // made before what is measured changed. They are shown, and never belong in one ledger with runs made now.
      fingerprintIsRecorded: !current || fingerprint === null || fingerprint === RECORDED_FINGERPRINT,
      denominators: current ? 'cells.json' : recorded ? 'the task-set sizes recorded in the ledger lines' : 'not recorded: only the tasks seen in the ledger, nothing is called complete',
      harnessVersions: distinct('harnessVersion'), priceVersions: distinct('priceVersion'), dates: distinct('date'),
      smoke, cells: cellRows, notCounted, repeatedForInfrastructure: repeated, reviewed, auditOnEnforcement: enforced, refusedGuarded, reruns, cliErrors, countedWithoutCost: noCost,
      hypotheses: current ? evaluateHypotheses(records, cells, freeze ? freeze.hypotheses : null) : null, stage3: current ? stage3Plan(records, cells) : null };
  });
  return { schema: 3, note: 'List prices, not billed amounts. Claude and Codex runs use different agent harnesses and system prompts: cost comparisons across the two are descriptive only. The effort of a Codex run is the one its session recorded; the Claude CLI reports no effort, so the effort of a Claude run is the one requested on the command line (established, not observed). Every verdict is the output of the deterministic checker; no model graded anything. A verdict that rests on the cost ratio of one replicate is one observation, not an estimate: one task can move the total of ten by about the size of the threshold.',
    freeze: freeze ? { ok: freeze.ok, messages: freeze.messages } : null,
    costRatioThreshold: COST_RATIO, currentBenchmarkVersion: BENCHMARK_VERSION, versions: sections };
}

const usd = (cost) => (cost === null || cost === undefined ? 'n/a' : cost.lower === cost.upper ? `$${cost.lower.toFixed(4)}` : `$${cost.lower.toFixed(4)}..$${cost.upper.toFixed(4)}`);
const orNa = (value) => (value === null || value === undefined ? 'n/a' : String(value));
const ratioText = (ratio) => (ratio === null || ratio === undefined ? 'n/a' : ratio.lower === ratio.upper ? ratio.lower.toFixed(3) : `${ratio.lower.toFixed(3)}..${ratio.upper.toFixed(3)}`);
const tierText = (a) => (a.priceTierAbove === null ? '-' : `${orNa(a.requestsOverPriceTier)} (>${a.priceTierAbove})`);
const span = (dates) => (dates.length === 0 ? 'n/a' : dates.length === 1 ? dates[0] : `${dates[0]}..${dates.at(-1)}`);
const decidedText = (h) => (!h.decidedBy ? '-' : h.decidedBy === 'passes' ? 'passes' : `cost, ${h.replicates} replicate(s)${h.replicates === 1 ? ': one observation' : ''}${h.secondReplicate && h.secondReplicate !== 'read' ? `; ${h.secondReplicate}` : ''}`);
const freezeText = (freeze) => (freeze === null ? 'not checked by this call' : `${freeze.ok ? 'as frozen' : 'NOT as frozen'}: ${freeze.messages.join(' | ')}`);
// An effort the CLI did not report is never shown as confirmed: it is "requested" and says where that stands.
const effortText = (s) => (s.effortOk === null && s.effortBasis === 'requested-not-observable' ? 'requested, not observable' : orNa(s.effortOk));
const smokeStatus = (s) => (s.infraReason ? `${s.status} (${s.infraReason})` : s.statusDetail ? `${s.status} (${s.statusDetail})` : s.status);

/** How often a cell met a refusal of the Claude CLI for a place outside the copy: runs, then uses by kind. Such a run is counted. */
const refusedBashText = (r) => `Bash ${r.bash}${r.bash > 0 ? ` (cause not established${r.bashGuarded > 0 ? `; ${r.bashGuarded} named a guarded place` : ''})` : ''}`;
const refusedOutsideText = (r) => (r === null || r === undefined ? 'n/a' : r.runs === 0 ? '0' : `${r.runs} run(s): ${refusedBashText(r)}, file tools ${r.fileTools}`);
const narrowedText = (narrowed) => Object.entries(narrowed ?? {}).map(([kind, n]) => `${kind} ${n}`).join(', ') || '-';
/** What the audit of a run rests on beyond the reading alone, and how many reads of a guarded root were refused. Narrowed findings stay findings. */
const auditBasisText = (s) => (s.auditBasis === 'enforced-read-restriction' ? `; enforced read restriction (guarded roots ruled out for: ${narrowedText(s.auditNarrowed)})` : '')
  + (s.auditBasis === 'outer-sandbox' ? `; outer sandbox (covered: ${narrowedText(s.auditCovered)}; refused by the OS: ${narrowedText(s.deniedByOuterSandbox)})` : '') + (s.deniedAttempts ? `; denied attempts ${s.deniedAttempts}` : '');
/** The decision of a person about a run, and whether it was made without the outcome in view. */
const reviewText = (s) => (s.reviewed ? `${s.reviewed} (${s.reviewBlind === true ? 'blind' : 'NOT blind'})` : '-');
const staleFingerprint = (section) => (section.fingerprintIsRecorded === false ? ' - NOT the fingerprint version.json records for this version: these lines were made before what is measured changed; they stand as recorded and never share a ledger with runs made now' : '');
/** The tables of a report as rows of cells, shared by the text and the Markdown form. `t` translates headings. */
function tablesOf(section, report, t) {
  const tables = [];
  if (section.smoke.length) tables.push({ title: t('Stage 0 (smoke, never counted)'), rows: [['cell', 'task', 'status', 'review', 'model ok', 'effort ok', 'cost readable', 'usage unit', 'usage check', 'audit', 'passed', 'CLI version', 'problems / warnings'].map(t),
    ...section.smoke.map((s) => [s.cell, s.task, smokeStatus(s), reviewText(s), orNa(s.modelOk), effortText(s), s.costReadable ? (s.costExact ? 'yes' : 'bounds') : 'no', orNa(s.granularity), s.usageCheck, orNa(s.audit) + (s.auditCategories.length ? ` (${s.auditCategories.join(', ')})` : '') + auditBasisText(s) + (s.refusedOutside && s.refusedOutside.bash + s.refusedOutside.fileTools > 0 ? `; refused outside the copy: ${refusedBashText(s.refusedOutside)}, file tools ${s.refusedOutside.fileTools}` : ''), orNa(s.passed), orNa(s.cliVersion), [...s.problems, ...s.warnings, ...s.costNotes].join('; ') || '-'])] });
  for (const name of Object.keys({ all: 1, ...section.sizes })) {
    const ids = name === 'all' ? section.tasks : section.sizes[name];
    tables.push({ title: `${t(name === 'all' ? 'All tasks, replicate 1' : `${name} tasks`)} (${ids.length}${name === 'all' ? '' : `: ${ids.join(' ')}`})`,
      rows: [['cell', 'model', 'effort', 'CLI version', 'run dates', 'passed', 'counted', 'cost', 'output tokens', 'wall s', 'runs compacted', 'req >272k', 'req > price tier', 'timeouts', 'CLI errors', 'refused outside the copy'].map(t),
        ...section.cells.map((c) => { const a = c[name], of = a.expected ?? '?'; return [c.cell, orNa(c.model), orNa(c.effort), a.cliVersions.join(', ') || 'n/a', span(a.dates), `${a.passed}/${of}`, `${a.counted}/${of}`, usd(a.cost), orNa(a.outputTokens), orNa(a.wallSeconds), orNa(a.runsCompacted), orNa(a.requestsOver272k), tierText(a), a.timeouts, a.cliErrors, refusedOutsideText(a.refusedOutsideCopy)]; })] });
  }
  const second = section.cells.filter((c) => c.replicate2);
  if (second.length) tables.push({ title: t('Replicate 2 (stage 3)'), rows: [['cell', 'passed', 'counted', 'cost'].map(t), ...second.map((c) => [c.cell, c.replicate2.passed, c.replicate2.counted, usd(c.replicate2.cost)])] });
  if (section.notCounted.length) tables.push({ title: t('Runs that are not counted'), rows: [['cell', 'task', 'rep', 'attempts', 'status', 'reason', 'run id'].map(t), ...section.notCounted.map((n) => [n.cell, n.task, n.rep, n.attempts, n.status, n.reason ?? (n.problems.join('; ') || '-'), orNa(n.runId)])] });
  if (section.reviewed.length) tables.push({ title: t('Runs a person reviewed'), rows: [['cell', 'task', 'rep', 'stage 0', 'decision', 'status', 'blind review'].map(t), ...section.reviewed.map((n) => [n.cell, n.task, n.rep, n.smoke ? 'yes' : 'no', n.decision, n.status, n.blind ? 'yes' : 'NO: decided with the outcome in view'])] });
  if (section.auditOnEnforcement?.length) tables.push({ title: t('Counted runs whose review was narrowed by the enforced read restriction'), rows: [['cell', 'task', 'rep', 'status', 'narrowed', 'denied attempts'].map(t),
    ...section.auditOnEnforcement.map((n) => [n.cell, n.task, n.rep, n.status, narrowedText(n.narrowed), orNa(n.deniedAttempts)])] });
  if (section.refusedGuarded?.length) tables.push({ title: t('Counted runs with a refused attempt on a guarded place'), rows: [['cell', 'task', 'rep', 'status', 'guarded places', 'denied attempts'].map(t),
    ...section.refusedGuarded.map((n) => [n.cell, n.task, n.rep, n.status, narrowedText(n.places), orNa(n.deniedAttempts)])] });
  if (section.reruns.length) tables.push({ title: t('Reruns (a deviation from one run per cell and task)'), rows: [['cell', 'task', 'rep', 'attempt used', 'status used', 'later lines, not used', 'earlier attempts that were not counted'].map(t),
    ...section.reruns.map((n) => [n.cell, n.task, n.rep, n.usedAttempt, n.usedStatus, n.ignored.join('; ') || '-', n.after.join('; ') || '-'])] });
  if (section.cliErrors.length) tables.push({ title: t('Counted runs whose CLI ended with an error (scored as they stood)'), rows: [['cell', 'task', 'rep', 'status'].map(t), ...section.cliErrors.map((n) => [n.cell, n.task, n.rep, n.status])] });
  if (section.countedWithoutCost.length) tables.push({ title: t('Counted runs without a cost'), rows: [['cell', 'task', 'rep', 'reason'].map(t), ...section.countedWithoutCost.map((n) => [n.cell, n.task, n.rep, n.notes.join('; ') || '-'])] });
  if (section.repeatedForInfrastructure.length) tables.push({ title: t('Runs with an infrastructure failure'), rows: [['cell', 'task', 'rep', 'failed attempts', 'final status'].map(t), ...section.repeatedForInfrastructure.map((n) => [n.cell, n.task, n.rep, n.infraAttempts, n.finalStatus])] });
  const unequal = (section.hypotheses ?? []).filter((h) => h.pluginsDiffer);
  if (unequal.length) tables.push({ title: t('Hypothesis pairs whose sessions did not all have the same built-in plugins'), rows: [['id', 'base', 'test', 'plugins not in every session'].map(t), ...unequal.map((h) => [h.hypothesis, orNa(h.base), h.test, h.pluginsDiffer.join(', ')])] });
  if (section.hypotheses) tables.push({ title: t('Hypotheses'), note: t(`cost ratio = test / base; below ${report.costRatioThreshold} is not a difference; a pass difference of 1 per replicate is not a difference`),
    rows: [['id', 'base', 'test', 'tasks', 'reps', 'passes base', 'passes test', 'cost base', 'cost test', 'ratio', 'ratio on tasks both passed', 'verdict', 'decided by', 'registered'].map(t),
      ...section.hypotheses.map((h) => [h.hypothesis, orNa(h.base), h.test, Array.isArray(h.tasks) ? h.tasks.join(' ') : h.tasks, orNa(h.replicates), orNa(h.basePassed), orNa(h.testPassed), usd(h.baseCost), usd(h.testCost), ratioText(h.costRatio),
        h.bothPassed ? `${ratioText(h.bothPassed.ratio)} (${h.bothPassed.tasks})` : 'n/a', h.why ? `${h.verdict} (${h.why})` : h.verdict, decidedText(h), t(h.registered)])] });
  return tables;
}

const stage3Lines = (section) => {
  if (!section.stage3) return [];
  return [`Stage 3 plan: ${section.stage3.runs.length} run(s), cap ${section.stage3.cap}`, ...section.stage3.pairs.map((p) => `  ${p.hypothesis} ${p.base} / ${p.test}: ${p.reasons.join(', ')}`),
    ...section.stage3.leftOut.map((p) => `  left out by the cap: ${p.hypothesis} ${p.base} / ${p.test}: ${p.reasons.join(', ')}`)];
};
const h7Of = (section) => section.hypotheses?.find((h) => h.reference) ?? null;

export function formatReport(report) {
  const lines = ['Cell experiment report', report.note, `Freeze record: ${freezeText(report.freeze)}`];
  for (const section of report.versions) {
    lines.push('', `=== benchmark ${section.benchmarkVersion}${section.current ? ' (current)' : ' (another benchmark version: shown apart, never in one table with the current one)'} ===`,
      `fingerprint ${orNa(section.benchmarkFingerprint?.slice(0, 12))}${staleFingerprint(section)}, ${section.runs} run record(s), denominators from ${section.denominators}, harness ${section.harnessVersions.join(', ') || 'n/a'}, prices ${section.priceVersions.join(', ') || 'n/a'}, dates ${span(section.dates)}`);
    for (const table of tablesOf(section, report, (text) => text)) {
      lines.push('', table.note ? `${table.title} (${table.note})` : table.title);
      const widths = table.rows[0].map((_, i) => Math.max(...table.rows.map((row) => String(row[i]).length)));
      for (const row of table.rows) lines.push(row.map((cell, i) => String(cell).padEnd(widths[i])).join('  ').trimEnd());
    }
    const h7 = h7Of(section);
    if (h7) lines.push('', `${h7.hypothesis} reference: ${h7.reference.what}: ${h7.reference.usd.map((v) => `$${v.toFixed(2)}`).join(', ')} (${h7.reference.source})`);
    if (section.stage3) lines.push('', ...stage3Lines(section));
  }
  return lines.join('\n') + '\n';
}

const KO = {
  'Stage 0 (smoke, never counted)': '0단계 (연기 시험, 결과에 넣지 않음)', 'All tasks, replicate 1': '전체 과제, 1회차', 'small tasks': '작은 과제', 'medium tasks': '중간 과제', 'large tasks': '큰 과제',
  'Replicate 2 (stage 3)': '2회차 (3단계)', 'Runs that are not counted': '결과에 넣지 않은 실행', 'Runs a person reviewed': '검토한 실행', 'Runs with an infrastructure failure': '인프라 사유로 실패한 적이 있는 실행', Hypotheses: '가설 판정',
  cell: '칸', task: '과제', status: '상태', 'model ok': '모델 확인', 'effort ok': 'effort 확인', 'cost readable': '비용 읽기', 'usage unit': '사용량 단위', audit: '유출 감사', passed: '통과', 'CLI version': 'CLI 버전',
  'problems / warnings': '문제와 경고', model: '모델', effort: 'effort', 'run dates': '실행 날짜', counted: '집계한 실행', cost: '비용(정가)', 'output tokens': '출력 토큰', 'wall s': '시간(초)', 'runs compacted': '압축이 있었던 실행',
  'req >272k': '272k 초과 요청', 'req > price tier': '가격 구간 초과 요청', timeouts: '시간 제한', rep: '회차', attempts: '시도', reason: '이유', 'run id': '실행 id', decision: '결정', 'blind review': '눈가림 검토', 'Counted runs whose review was narrowed by the enforced read restriction': '강제된 읽기 제한이 검토 범위를 좁힌 집계 실행', review: '검토', 'stage 0': '0단계',
  narrowed: '지키는 곳은 배제된 분류', 'denied attempts': '거부된 시도', 'failed attempts': '실패한 시도', 'final status': '마지막 상태',
  id: '가설', base: '기준 칸', test: '시험 칸', tasks: '과제', reps: '회차 수', 'passes base': '통과(기준)', 'passes test': '통과(시험)', 'cost base': '비용(기준)', 'cost test': '비용(시험)', ratio: '비용 비',
  'ratio on tasks both passed': '둘 다 통과한 과제의 비용 비', verdict: '판정', 'decided by': '판정 근거', registered: '등록', frozen: '고정 기록에 있음', 'added after the freeze': '고정 뒤에 더함', 'no freeze record': '고정 기록 없음',
  'usage check': '사용량 대조', 'CLI errors': 'CLI 오류로 끝난 실행', 'refused outside the copy': '복사본 밖을 가리켜 CLI가 거절한 도구 사용 (실행은 집계됨)', 'Counted runs with a refused attempt on a guarded place': '지키는 곳을 향한 시도가 거절된, 집계한 실행', 'guarded places': '지키는 곳(분류별 건수)', 'Reruns (a deviation from one run per cell and task)': '다시 실행한 기록 (칸 × 과제당 1회에서 벗어난 것)', 'attempt used': '쓴 시도', 'status used': '쓴 상태',
  'later lines, not used': '뒤에 덧붙었지만 쓰지 않은 줄', 'earlier attempts that were not counted': '앞선, 결과에 넣지 않은 시도', 'Counted runs whose CLI ended with an error (scored as they stood)': 'CLI가 오류로 끝났지만 그대로 채점해 넣은 실행',
  'Counted runs without a cost': '비용을 계산하지 못한 실행',
  'Hypothesis pairs whose sessions did not all have the same built-in plugins': '세션의 내장 플러그인이 서로 같지 않았던 가설 쌍', 'plugins not in every session': '모든 세션에 있지는 않았던 플러그인',
};
const ko = (text) => KO[text] ?? (/^cost ratio = /.test(text) ? `비용 비 = 시험 칸 ÷ 기준 칸. ${COST_RATIO}배 미만은 차이로 보지 않습니다. 회차당 통과 수 1 차이는 차이로 보지 않습니다` : text);
const mdCell = (value) => String(value).replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** The tables as Markdown with Korean headings: text a results README includes as it is. Built from the ledger only. */
export function formatMarkdown(report) {
  const out = ['<!-- report.mjs --markdown 이 ledger.jsonl 에서 만든 표입니다. 손으로 고치지 않고, 원장이 바뀌면 다시 만듭니다. -->', '',
    '비용은 정가 환산이고 청구 금액이 아닙니다. Claude 실행과 Codex 실행은 agent harness와 시스템 프롬프트가 달라서, 두 CLI 사이의 비용 비교는 기술일 뿐입니다. Codex 실행의 effort는 세션이 기록한 값이고, Claude CLI는 effort를 보고하지 않으므로 Claude 실행의 effort는 명령줄로 요청한 값입니다(요청이 확인된 것이지 관찰된 것이 아닙니다). 판정은 모두 결정적 채점기의 출력이고, 어떤 모델도 채점하지 않았습니다.',
    '', '한 회차의 비용 비로 정해진 판정은 관찰 한 번이고 추정이 아닙니다. 과제 하나가 10개 합계를 판정 기준(1.2배)만큼 움직일 수 있습니다.',
    '', `고정 기록: ${report.freeze === null ? '이 호출에서는 확인하지 않았습니다.' : `${report.freeze.ok ? '고정된 그대로입니다.' : '**고정된 상태가 아닙니다.**'} \`${report.freeze.messages.join(' | ')}\``}`];
  for (const section of report.versions) {
    out.push('', `## 벤치마크 \`${section.benchmarkVersion}\`${section.current ? '' : ' (다른 벤치마크 버전)'}`, '');
    if (!section.current) out.push('이 절은 현재 버전과 다른 벤치마크 버전의 결과입니다. 과제, prompt, 채점기, 압축 조건, 격리 조건, 읽는 규칙 가운데 무엇인가가 다릅니다. 현재 버전의 표와 합치거나 직접 비교하지 않습니다.', '');
    out.push(`- 지문: \`${orNa(section.benchmarkFingerprint?.slice(0, 12))}\`${section.fingerprintIsRecorded === false ? ' — **`version.json`이 이 버전 이름에 기록한 지문이 아닙니다.** 측정 대상이 바뀌기 전에 만든 줄입니다. 기록된 그대로 두고, 지금 만드는 실행과 한 원장에 두지 않습니다.' : ''}`, `- 분모(칸마다 기대하는 실행 수)의 출처: ${section.current ? '`cells.json`' : section.denominators.startsWith('not recorded') ? '원장에 적혀 있지 않습니다. 원장에 보이는 과제만 셌고, 어느 칸도 다 채워졌다고 보지 않습니다' : '원장 줄에 적힌 과제 세트 크기'}`, `- 실행 기록: ${section.runs}건, 실행 날짜 ${span(section.dates)}`, `- harness 버전: ${section.harnessVersions.join(', ') || 'n/a'}`, `- 가격표 버전: ${section.priceVersions.map((v) => `\`${v}\``).join(', ') || 'n/a'}`);
    for (const table of tablesOf(section, report, ko)) {
      out.push('', `### ${table.title}`, '');
      if (table.note) out.push(`${table.note}.`, '');
      out.push(`| ${table.rows[0].map(mdCell).join(' | ')} |`, `|${table.rows[0].map(() => '---').join('|')}|`, ...table.rows.slice(1).map((row) => `| ${row.map(mdCell).join(' | ')} |`));
    }
    const h7 = h7Of(section);
    if (h7) out.push('', `${h7.hypothesis} 참고값(판정하지 않음): ${h7.reference.usd.map((v) => `$${v.toFixed(2)}`).join(', ')} (\`${h7.reference.source}\`. 같은 모델, effort medium, 기본 압축, 서브에이전트 실행 3회).`);
    if (section.stage3) {
      out.push('', '### 3단계 계획', '', `두 번째 실행 대상은 ${section.stage3.runs.length}회입니다(상한 ${section.stage3.cap}회).`);
      for (const p of section.stage3.pairs) out.push(`- ${p.hypothesis} \`${p.base}\` 대 \`${p.test}\`: ${p.reasons.join(', ')}`);
      for (const p of section.stage3.leftOut) out.push(`- 상한 때문에 넣지 않음: ${p.hypothesis} \`${p.base}\` 대 \`${p.test}\`: ${p.reasons.join(', ')}`);
    }
  }
  return out.join('\n') + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const a = parseArgs(process.argv.slice(2), ['json', 'markdown']);
    if ((!a.results && !a.ledger) || (a.json && a.markdown)) throw new Error('usage: report.mjs (--results <dir> | --ledger <file>) [--json | --markdown] [--out <file>]');
    const report = buildReport(readLedger(a.ledger ? resolve(a.ledger) : join(resolve(a.results), LEDGER_FILE)), loadCells(), { freeze: freezeState() });
    const text = a.json ? JSON.stringify(report, null, 2) + '\n' : a.markdown ? formatMarkdown(report) : formatReport(report);
    if (a.out) { writeFileSync(resolve(a.out), text); console.log(`wrote ${text.split('\n').length - 1} line(s)`); } else process.stdout.write(text);
  } catch (error) { console.error(String(error.message ?? error)); process.exit(1); }
}
