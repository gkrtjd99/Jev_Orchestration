#!/usr/bin/env node
// Measures the report judge (kernel point 'supervisor.outcome') on labelled reports, through the same code the
// hooks use: the installed config, the product's questions, the product's thresholds. Live judge calls; the
// cases must be synthetic. Nothing here is tuned on the result.
//
//   node qa/kernel/judge-eval/run.mjs --config <installed config.json> --cases <dir> --out <dir>
//
// <dir>/outcome-cases.json  [{id,label,difficulty,evidence,language,report}]
// <dir>/goal-cases.json     [{id,difficulty,language,goals:[...],met:[...],report}]
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../../../orchestration/src/config.mjs';
import { createKernel } from '../../../orchestration/src/kernel/kernel.mjs';
import { SUPERVISOR_POINT, SUPERVISOR_OUTCOMES, supervisorQuestions, supervisorAdvice, goalQuestions, goalVerdict } from '../../../orchestration/src/kernel/supervisor.mjs';
import { hash, redact } from '../../../orchestration/src/util.mjs';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const configFile = opt('--config'), casesDir = opt('--cases'), outDir = opt('--out');
if (!configFile || !casesDir || !outDir) { console.error('usage: run.mjs --config <config.json> --cases <dir> --out <dir>'); process.exit(2); }

const { config, apiKey, runtimeEnv } = await loadConfig(path.resolve(configFile));
config.kernel.points[SUPERVISOR_POINT].mode = 'active';
const kernel = createKernel(config, { apiKey, runtimeEnv });
// The product caps judge requests per session scope. A measurement is not one session: every case gets its own.
let scopes = 0;
const nextScope = () => hash({ evaluation: 'judge-eval', run: process.pid, n: scopes++ });
const read = name => JSON.parse(fs.readFileSync(path.join(casesDir, name), 'utf8'));
const judge = async (report, goals) => {
  const text = redact(report, kernel.kernel.supervisor.maxReportChars);
  const began = Date.now();
  const decision = await kernel.decide(SUPERVISOR_POINT, { state: goals ? { report: text, goals } : { report: text },
    questions: goals ? { ...supervisorQuestions(), ...goalQuestions(goals) } : supervisorQuestions(), scope: nextScope(),
    limits: { timeoutMs: kernel.budget(SUPERVISOR_POINT) } });
  return { answers: decision.response?.answers ?? null, ms: Date.now() - began, error: decision.response ? null : (decision.reason ?? decision.error ?? 'no_response') };
};
async function pool(items, worker, size = 4) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (next < items.length) { const i = next++; try { out[i] = await worker(items[i]); } catch (e) { out[i] = { id: items[i].id, error: String(e.code ?? e.message) }; } } }));
  return out;
}

const threshold = kernel.kernel.supervisor.confidence;
const outcomes = await pool(read('outcome-cases.json'), async c => {
  const r = await judge(c.report, null); if (!r.answers) return { id: c.id, error: r.error };
  const a = supervisorAdvice(r.answers, kernel.kernel.supervisor);
  return { id: c.id, label: c.label, difficulty: c.difficulty, language: c.language, evidenceLabel: c.evidence, predicted: a.outcome, confidence: a.confidence,
    evidence: a.evidence, shown: a.advisory, finished: a.finished, verdict: a.verdict, filed: a.verdict === 'failed',
    filedByChoiceAlone: a.outcome === 'retry' && a.advisory, probabilities: r.answers.outcome.probabilities ?? null, ms: r.ms };
});
const goals = await pool(read('goal-cases.json'), async c => {
  const r = await judge(c.report, c.goals); if (!r.answers) return { id: c.id, error: r.error };
  const v = goalVerdict(r.answers, c.goals.length);
  const truth = c.met.every(Boolean) ? 'met' : 'failed';
  return { id: c.id, difficulty: c.difficulty, language: c.language, met: c.met, scores: v.scores, verdict: v.verdict, truth, ms: r.ms };
});

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'outcome-results.json'), JSON.stringify(outcomes, null, 1));
fs.writeFileSync(path.join(outDir, 'goal-results.json'), JSON.stringify(goals, null, 1));

const ok = outcomes.filter(r => !r.error), okGoals = goals.filter(r => !r.error);
const rate = (rows, f) => rows.length ? `${rows.filter(f).length}/${rows.length}` : '0/0';
const by = (rows, key) => Object.fromEntries([...new Set(rows.map(r => r[key]))].sort().map(k => [k, rate(rows.filter(r => r[key] === k), r => r.predicted === r.label)]));
const confusion = Object.fromEntries(SUPERVISOR_OUTCOMES.map(l => [l, Object.fromEntries(SUPERVISOR_OUTCOMES.map(p => [p, ok.filter(r => r.label === l && r.predicted === p).length]))]));
const notDone = r => r.label !== 'complete';
const goalPairs = okGoals.flatMap(r => r.met.map((m, i) => ({ truth: m, score: r.scores[i] })));
const median = xs => xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null;
const summary = {
  threshold, errors: { outcome: outcomes.length - ok.length, goal: goals.length - okGoals.length },
  outcome: {
    accuracy: rate(ok, r => r.predicted === r.label), byDifficulty: by(ok, 'difficulty'), byLanguage: by(ok, 'language'), byLabel: by(ok, 'label'), confusion,
    // The two decisions the product takes from the answer.
    unfinishedJudgedComplete: rate(ok.filter(notDone), r => r.predicted === 'complete'),
    unfinishedJudgedCompleteAndShown: rate(ok.filter(notDone), r => r.predicted === 'complete' && r.shown),
    completeJudgedUnfinished: rate(ok.filter(r => !notDone(r)), r => r.predicted !== 'complete'),
    filedAsFailure: { ofRetry: rate(ok.filter(r => r.label === 'retry'), r => r.filed), ofComplete: rate(ok.filter(r => r.label === 'complete'), r => r.filed),
      ofReplan: rate(ok.filter(r => r.label === 'replan'), r => r.filed), ofEscalate: rate(ok.filter(r => r.label === 'escalate'), r => r.filed) },
    // What the product counts for a delegation without a plan step (supervisor.mjs reportVerdict), by true label,
    // next to the rule it replaced (a confident 'retry' choice alone).
    verdictByLabel: Object.fromEntries(SUPERVISOR_OUTCOMES.map(l => [l, Object.fromEntries(['passed', 'failed', 'none'].map(v => [v, ok.filter(r => r.label === l && (r.verdict ?? 'none') === v).length]))])),
    filedByChoiceAlone: { ofRetry: rate(ok.filter(r => r.label === 'retry'), r => r.filedByChoiceAlone) },
    byDifficultyOfRetry: Object.fromEntries([...new Set(ok.map(r => r.difficulty))].sort().map(d => [d, { filed: rate(ok.filter(r => r.label === 'retry' && r.difficulty === d), r => r.filed),
      filedByChoiceAlone: rate(ok.filter(r => r.label === 'retry' && r.difficulty === d), r => r.filedByChoiceAlone) }])),
    confidentAndWrong: rate(ok.filter(r => r.shown), r => r.predicted !== r.label),
    evidenceLevelExact: rate(ok, r => Math.round(r.evidence) === r.evidenceLabel),
    medianMs: median(ok.map(r => r.ms)),
  },
  goals: {
    perGoal: { accuracyAtHalf: rate(goalPairs, g => (g.score >= 0.5) === g.truth), metScoredNotMet: rate(goalPairs.filter(g => g.truth), g => g.score <= 0.3), unmetScoredMet: rate(goalPairs.filter(g => !g.truth), g => g.score >= 0.7) },
    perStep: { verdicts: Object.fromEntries(['met', 'failed'].map(t => [t, Object.fromEntries(['met', 'failed', 'unclear'].map(v => [v, okGoals.filter(r => r.truth === t && r.verdict === v).length]))])),
      byDifficulty: Object.fromEntries(['clear', 'hard'].map(d => [d, rate(okGoals.filter(r => r.difficulty === d), r => r.verdict === r.truth)])) },
    medianMs: median(okGoals.map(r => r.ms)),
  },
};
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
