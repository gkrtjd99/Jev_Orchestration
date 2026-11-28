#!/usr/bin/env node
// Measures the delegation classification (kernel point 'delegation.classify') on labelled task texts, through the
// product's own questions and the code that turns the answers into a tier. Live judge calls; the cases must be
// synthetic. Nothing here is tuned on the result.
//
//   node qa/kernel/classify-eval/run.mjs --config <installed config.json> --cases <cases.json> --out <dir> [--src <orchestration dir>]
//
// cases.json  [{id,language,group,tier,task,missing?}]   tier: the tier the task policy should start the task at;
//             missing: true when the task cannot responsibly be started as written (tier is then null)
// --src       another checkout of orchestration/ to measure instead of this one (to compare two versions)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const configFile = opt('--config'), casesFile = opt('--cases'), outDir = opt('--out');
if (!configFile || !casesFile || !outDir) { console.error('usage: run.mjs --config <config.json> --cases <cases.json> --out <dir> [--src <orchestration dir>]'); process.exit(2); }
const src = path.resolve(opt('--src') ?? path.join(path.dirname(new URL(import.meta.url).pathname), '../../../orchestration'));
const load = file => import(pathToFileURL(path.join(src, 'src', file)).href);
const [{ loadConfig }, { createKernel }, { routeQuestions, QUESTION_VERSION }, { taskFeatures, targetPolicy }, { hash, redact }] =
  await Promise.all(['config.mjs', 'kernel/kernel.mjs', 'questions.mjs', 'optimizer.mjs', 'util.mjs'].map(load));

const POINT = 'delegation.classify';
const { config, apiKey, runtimeEnv } = await loadConfig(path.resolve(configFile));
config.kernel.points[POINT].mode = 'active';
const kernel = createKernel(config, { apiKey, runtimeEnv });
let scopes = 0;
const cases = JSON.parse(fs.readFileSync(casesFile, 'utf8'));
const out = new Array(cases.length); let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < cases.length) {
    const i = next++, c = cases[i];
    try {
      const began = Date.now();
      const decision = await kernel.decide(POINT, { state: { retry: null, task: redact(c.task, config.maxTaskChars), native_role: 'general-purpose', documents: [], revision: 'classify-eval' },
        questions: routeQuestions([]), scope: hash({ evaluation: 'classify-eval', run: process.pid, n: scopes++ }), limits: { timeoutMs: kernel.budget(POINT) } });
      if (!decision.response) { out[i] = { id: c.id, error: decision.reason ?? decision.error ?? 'no_response' }; continue; }
      const f = taskFeatures(decision.response, { kind: 'general-purpose', text: c.task }, config);
      const answers = Object.fromEntries(Object.entries(decision.response.answers).map(([k, a]) => [k, a.type === 'noul' ? Math.round(a.noul * 100) / 100 : `${a.choice}@${Math.round(a.confidence * 100) / 100}`]));
      out[i] = { id: c.id, group: c.group, language: c.language, expected: c.tier, missing: c.missing === true,
        deferred: f.information === 'missing' && !f.informationUnclear, tier: targetPolicy(f).slot, uncertain: f.uncertain, informationUnclear: f.informationUnclear,
        features: { role: f.role, complexity: f.complexity, reasoning: f.reasoning, risk: f.risk, information: f.information }, answers, ms: Date.now() - began };
    } catch (e) { out[i] = { id: c.id, error: String(e.code ?? e.message) }; }
  }
}));

const all = out.filter(r => !r.error);
const ok = all.filter(r => !r.missing);
const rate = (rows, f) => rows.length ? `${rows.filter(f).length}/${rows.length}` : '0/0';
const TIERS = ['micro', 'light', 'standard', 'strategic'];
const median = xs => xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null;
const summary = {
  questionVersion: QUESTION_VERSION, cases: cases.length, errors: out.length - all.length,
  tierAsExpected: rate(ok, r => r.tier === r.expected),
  byGroup: Object.fromEntries([...new Set(ok.map(r => r.group))].sort().map(g => [g, rate(ok.filter(r => r.group === g), r => r.tier === r.expected)])),
  byLanguage: Object.fromEntries([...new Set(ok.map(r => r.language))].sort().map(l => [l, rate(ok.filter(r => r.language === l), r => r.tier === r.expected)])),
  // The two ways to be wrong: a larger model than needed, or a smaller one.
  startedHigher: rate(ok, r => TIERS.indexOf(r.tier) > TIERS.indexOf(r.expected)),
  startedLower: rate(ok, r => TIERS.indexOf(r.tier) < TIERS.indexOf(r.expected)),
  raisedByUncertainty: rate(ok, r => r.uncertain),
  raisedByUncertaintyWrongly: rate(ok.filter(r => r.uncertain), r => TIERS.indexOf(r.tier) > TIERS.indexOf(r.expected)),
  // 'Missing information' settled: the delegation is not routed, Main is told to gather context first.
  deferredAsMissing: { ofStartable: rate(ok, r => r.deferred), ofMissing: rate(all.filter(r => r.missing), r => r.deferred) },
  missingUnclear: { ofStartable: rate(ok, r => r.informationUnclear), ofMissing: rate(all.filter(r => r.missing), r => r.informationUnclear) },
  medianMs: median(ok.map(r => r.ms)),
};
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(out, null, 1));
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
