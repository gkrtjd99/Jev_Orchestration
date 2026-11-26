#!/usr/bin/env node
// Live check of the judge for one arm install, run by the OPERATOR before the sessions of run 2 (RUN2.md).
//   node judge-check.mjs --config <installed config.json>   ONE real judge request. Uses the network and the key.
//   node judge-check.mjs --self-test                         offline: a stub answers instead of the network
//
// Why it exists. In run 1 every judge request of arms R and L failed with HTTP 401: the installed .env held a
// placeholder key, and the process that runs the hook in a desktop session had no key in its environment. The
// pre-run check had looked at the environment of the shell that ran the preparation tools, which is not the
// environment of that process. This tool asks the question the other way round: what does a hook send when its
// environment carries NO key and no setting at all?
//
// What it does:
//   * loads the installed configuration with the product's own loader (orchestration/src/config.mjs loadConfig,
//     the call bin/jev-hook.mjs makes), but hands it an environment from which TYPESAFE_API_KEY, TYPESAFE_BASE_URL,
//     every other TYPESAFE_* and every JEV_* variable are removed. What is left is config.json and the .env beside
//     it, which is all a session without those variables has
//   * sends ONE delegation.classify request (the product's client and the product's classification questions)
//     about a short synthetic task text that is written in this file. No user data, no project file, no document
//   * writes nothing: the request goes through JevClient.request, not through the cache and request counter of
//     the arm's state folder, so the arm's install and state are exactly as before
//   * sends nothing when the loaded install would not route at all: mode other than `active` (MODE_NOT_ACTIVE) or
//     a classification point that is not `active`. Whether the registry is confirmed and the project is allowed
//     is the business of `make-arm-config.mjs --verify`, which is run again after the key is written
// What it prints, and nothing else: one JSON line { ok, code, latencyMs, keyLength, environmentKeyPresent }.
//   ok         true only when the install is in mode `active` and the judge answered with a valid classification
//   code       null, or the error code (JEV_HTTP_401, MISSING_TYPESAFE_API_KEY, EGRESS_NOT_APPROVED, JEV_TIMEOUT,
//              ENV_REQUIRES_MODE_600, MODE_NOT_ACTIVE, ...). Never an error message
//   latencyMs  time of the request, or null when no request was sent
//   keyLength  the LENGTH of the key the request carried (0 = no key in the installed .env), or null when the
//              configuration could not be loaded. The key itself, the endpoint, headers and the answer are never printed
//   environmentKeyPresent  true when THIS process has a non-empty TYPESAFE_API_KEY in its environment (name only).
//              The request above did not use it. A hook started from such an environment would use it instead of
//              the installed key, so `ok` says nothing about that hook: unset the variable and look again. It
//              describes the shell that runs this tool, not the environment the desktop app starts hooks in
// Exit 0 only when ok is true; 1 otherwise; 64 for a usage error.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { defaults, loadConfig } from '../../../orchestration/src/config.mjs';
import { JevClient } from '../../../orchestration/src/jev.mjs';
import { routeQuestions } from '../../../orchestration/src/questions.mjs';
import { mergeKernel } from '../../../orchestration/src/kernel/kernel.mjs';

/** The delegation text of the check. Synthetic and fixed; it names nothing that exists. */
export const SYNTHETIC_TASK = 'In a small command-line tool, the function that parses a date argument accepts the 31st of a 30-day month. Make it reject such a date and add a unit test for that case.';
const POINT = 'delegation.classify';
const STRIPPED = /^(?:JEV_|TYPESAFE_)/;

/** The environment without the variables a hook reads before the installed .env. Pure. */
export const withoutJudgeVariables = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => !STRIPPED.test(name)));

const codeOf = (error, key) => {
  const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(error.code) ? error.code
    : typeof error?.message === 'string' && /^[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : 'JUDGE_CHECK_ERROR';
  return key && code.includes(key) ? 'JUDGE_CHECK_ERROR' : code;
};

/** Whether the environment carries a key the hook's loader would take before the installed .env (name only). */
export const environmentKeyPresent = (env) => typeof env?.TYPESAFE_API_KEY === 'string' && env.TYPESAFE_API_KEY.trim() !== '';

/**
 * One classification request as a hook without judge variables would send it. Returns { ok, code, latencyMs,
 * keyLength, environmentKeyPresent } and never throws. `fetchImpl` replaces the network in the self-test.
 */
export async function judgeCheck(options) {
  return { ...(await check(options)), environmentKeyPresent: environmentKeyPresent(options.env ?? process.env) };
}

async function check({ configFile, env = process.env, fetchImpl = undefined }) {
  let loaded;
  try { loaded = await loadConfig(configFile, withoutJudgeVariables(env)); } catch (error) { return { ok: false, code: codeOf(error, ''), latencyMs: null, keyLength: null }; }
  const { config, apiKey } = loaded;
  const keyLength = apiKey.length;
  // An install that is not in mode `active` routes nothing, whatever the judge answers: no request is sent.
  if (config.mode !== 'active') return { ok: false, code: 'MODE_NOT_ACTIVE', latencyMs: null, keyLength };
  const point = mergeKernel(config.kernel).points[POINT];
  if (point.mode === 'off') return { ok: false, code: 'CLASSIFICATION_POINT_OFF', latencyMs: null, keyLength };
  if (point.mode !== 'active') return { ok: false, code: 'CLASSIFICATION_POINT_NOT_ACTIVE', latencyMs: null, keyLength };
  // The request below is the TypeSafe judge's. An install whose classification starts with another judge is not what this tool checks.
  if (point.judges[0] !== 'jev') return { ok: false, code: 'CLASSIFICATION_JUDGE_NOT_JEV', latencyMs: null, keyLength };
  const client = new JevClient(config, apiKey, fetchImpl ? { fetchImpl } : {});
  const state = { retry: null, task: SYNTHETIC_TASK, native_role: 'general-purpose', documents: [], revision: 'judge-check', promptRevision: '' };
  const began = performance.now();
  try {
    await client.request(state, routeQuestions([]), { timeoutMs: Math.min(config.timeoutMs, config.optimization.routeDeadlineMs) });
    return { ok: true, code: null, latencyMs: Math.round(performance.now() - began), keyLength };
  } catch (error) {
    // A request is sent only after these three guards of the client.
    const sent = !['EGRESS_NOT_APPROVED', 'MISSING_TYPESAFE_API_KEY', 'SECRET_GUARD'].includes(error?.code ?? error?.message);
    return { ok: false, code: codeOf(error, apiKey), latencyMs: sent ? Math.round(performance.now() - began) : null, keyLength };
  }
}

/** The one line this tool prints: exactly five fields. */
export const reportLine = (result) => JSON.stringify({ ok: result.ok === true, code: result.code ?? null, latencyMs: result.latencyMs ?? null, keyLength: result.keyLength ?? null, environmentKeyPresent: result.environmentKeyPresent === true });

// ---------------------------------------------------------------- offline self-test
const stubAnswer = (questions) => ({ model: 'judge-stub-not-live', usage: { input_tokens: 1, output_tokens: 0 },
  answers: Object.fromEntries(Object.entries(questions).map(([key, question]) => {
    const keys = Object.keys(question.criteria);
    return [key, { type: 'choice', choice: keys[0], confidence: 1, probabilities: Object.fromEntries(keys.map((k, i) => [k, i === 0 ? 1 : 0])) }];
  })) });

/**
 * Runs judgeCheck against a stub in a fresh temporary folder. No network, no real key: both "keys" are made up
 * here. Returns { ok, checks: { name: boolean } }.
 */
export async function selfTest() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cost-exp-judge-check-')));
  const diskKey = `disk-${'k'.repeat(40)}`, envKey = `environment-${'e'.repeat(40)}`;
  const env = { PATH: process.env.PATH ?? '', TYPESAFE_API_KEY: envKey, TYPESAFE_BASE_URL: 'https://environment.invalid', JEV_MODE: 'off', JEV_ALLOW_EGRESS: 'false', JEV_DECISION_JUDGES: 'local' };
  const install = (name, envText, mode = 0o600, change = () => {}) => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const config = defaults(path.join(root, name, 'home'));
    config.kernel = mergeKernel(config.kernel);
    change(config);
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
    if (envText !== null) { fs.writeFileSync(path.join(dir, '.env'), envText, { mode }); fs.chmodSync(path.join(dir, '.env'), mode); }
    return path.join(dir, 'config.json');
  };
  const stub = (status) => {
    const requests = [];
    const fetchImpl = async (url, init) => {
      const body = JSON.parse(init.body);
      requests.push({ url: String(url), authorization: init.headers.Authorization, questions: Object.keys(body.questions), task: body.state.task });
      return status === 200 ? new Response(JSON.stringify(stubAnswer(body.questions)), { status: 200, headers: { 'Content-Type': 'application/json' } }) : new Response('{}', { status });
    };
    return { requests, fetchImpl };
  };
  const checks = {};
  try {
    const good = install('good', `TYPESAFE_API_KEY=${diskKey}\nJEV_ALLOW_EGRESS=true\nJEV_MODE=active\n`);
    const answered = stub(200);
    const first = await judgeCheck({ configFile: good, env, fetchImpl: answered.fetchImpl });
    const line = reportLine(first);
    checks.answeredIsOk = first.ok === true && first.code === null && Number.isInteger(first.latencyMs) && first.keyLength === diskKey.length;
    checks.oneRequest = answered.requests.length === 1;
    checks.keyOfTheInstalledEnvNotOfTheEnvironment = answered.requests[0]?.authorization === `Bearer ${diskKey}`;
    checks.endpointOfTheInstallNotOfTheEnvironment = answered.requests[0]?.url === 'https://api.typesafe.ai/v1/systemone';
    checks.classificationQuestionsAboutTheSyntheticTask = JSON.stringify(answered.requests[0]?.questions) === JSON.stringify(Object.keys(routeQuestions([]))) && answered.requests[0]?.task === SYNTHETIC_TASK;
    checks.printsFiveFieldsAndNoKey = JSON.stringify(Object.keys(JSON.parse(line))) === JSON.stringify(['ok', 'code', 'latencyMs', 'keyLength', 'environmentKeyPresent']) && !line.includes(diskKey) && !line.includes(envKey) && !line.includes('Bearer') && !line.includes('typesafe');
    // What the stripping is for: the product's loader, given the same environment unstripped, takes the environment's key.
    checks.unstrippedLoaderWouldTakeTheEnvironmentKey = (await loadConfig(good, { ...env, JEV_MODE: 'active', JEV_ALLOW_EGRESS: 'true', JEV_DECISION_JUDGES: 'jev', TYPESAFE_BASE_URL: 'https://api.typesafe.ai' })).apiKey === envKey;
    // The environment's key is reported by name only; without it the same install reports false.
    checks.reportsAKeyInTheEnvironment = first.environmentKeyPresent === true && JSON.parse(line).environmentKeyPresent === true
      && (await judgeCheck({ configFile: good, env: { PATH: env.PATH, TYPESAFE_API_KEY: '  ' }, fetchImpl: stub(200).fetchImpl })).environmentKeyPresent === false;
    const refused = stub(401);
    const second = await judgeCheck({ configFile: good, env, fetchImpl: refused.fetchImpl });
    checks.http401IsNotOk = second.ok === false && second.code === 'JEV_HTTP_401' && refused.requests.length === 1 && second.keyLength === diskKey.length;
    const silent = stub(200);
    const third = await judgeCheck({ configFile: install('no-key', 'JEV_ALLOW_EGRESS=true\nJEV_MODE=active\n'), env, fetchImpl: silent.fetchImpl });
    checks.missingKeyIsNotOkAndSendsNothing = third.ok === false && third.code === 'MISSING_TYPESAFE_API_KEY' && third.keyLength === 0 && third.latencyMs === null && silent.requests.length === 0;
    const fourth = await judgeCheck({ configFile: install('no-egress', `TYPESAFE_API_KEY=${diskKey}\nJEV_MODE=active\n`), env, fetchImpl: silent.fetchImpl });
    checks.egressNotApprovedSendsNothing = fourth.ok === false && fourth.code === 'EGRESS_NOT_APPROVED' && silent.requests.length === 0;
    // An install that would route nothing is not ok, and nothing is sent: no JEV_MODE line (the default is shadow),
    // mode off, and a classification point in shadow.
    const notActive = [];
    for (const [name, lines, change] of [['mode-default', ''], ['mode-off', 'JEV_MODE=off\n'], ['point-shadow', 'JEV_MODE=active\n', (config) => { config.kernel.points[POINT].mode = 'shadow'; }]]) {
      notActive.push(await judgeCheck({ configFile: install(name, `TYPESAFE_API_KEY=${diskKey}\nJEV_ALLOW_EGRESS=true\n${lines}`, 0o600, change), env, fetchImpl: silent.fetchImpl }));
    }
    checks.notActiveIsNotOkAndSendsNothing = notActive.every((r) => r.ok === false && r.latencyMs === null) && silent.requests.length === 0
      && JSON.stringify(notActive.map((r) => r.code)) === JSON.stringify(['MODE_NOT_ACTIVE', 'MODE_NOT_ACTIVE', 'CLASSIFICATION_POINT_NOT_ACTIVE']);
    if (process.platform !== 'win32') {
      const fifth = await judgeCheck({ configFile: install('open-env', `TYPESAFE_API_KEY=${diskKey}\nJEV_ALLOW_EGRESS=true\n`, 0o644), env, fetchImpl: silent.fetchImpl });
      checks.envFileMustBe0600 = fifth.ok === false && fifth.code === 'ENV_REQUIRES_MODE_600' && fifth.keyLength === null && silent.requests.length === 0;
    }
    const sixth = await judgeCheck({ configFile: path.join(root, 'no-such', 'config.json'), env, fetchImpl: silent.fetchImpl });
    checks.missingConfigIsNotOk = sixth.ok === false && sixth.keyLength === null && silent.requests.length === 0;
    checks.stripsNamesOnly = JSON.stringify(Object.keys(withoutJudgeVariables({ PATH: 'p', HOME: 'h', JEV_X: '1', TYPESAFE_API_KEY: 'k', TYPESAFE_BASE_URL: 'u', OPENAI_API_KEY: 'o' }))) === JSON.stringify(['PATH', 'HOME', 'OPENAI_API_KEY']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  return { ok: Object.values(checks).every((value) => value === true), checks };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && argv[0] === '--self-test') {
    const result = await selfTest();
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  }
  if (argv.length !== 2 || argv[0] !== '--config' || !path.isAbsolute(argv[1])) {
    console.error('usage: judge-check.mjs --config <absolute path of an installed config.json> | --self-test');
    process.exit(64);
  }
  const result = await judgeCheck({ configFile: argv[1] });
  console.log(reportLine(result));
  process.exit(result.ok ? 0 : 1);
}
