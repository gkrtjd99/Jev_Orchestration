import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { child } from './helpers.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'compare-default-behavior.mjs');

// Runs the committed comparison (npm run compare:default) so a default-behaviour regression fails the suite.
// It needs the pre-kernel commit from git history; without it (tarball, shallow clone, copied tree) the
// script exits 3 and this test is reported as skipped, never as passed.
// Since the 2026-11-27 flow (shallowest structure that fits, tier chosen per call, model up on failure) the default behaviour
// differs from the pre-kernel tree ON PURPOSE, in exactly two places. The test pins that list: any other
// difference, or one of these disappearing, fails.
//   1. the first-prompt notice (UserPromptSubmit, active and advisory) now tells Main to use the shallowest structure that fits (one worker, a plan, or a plan with sub-steps);
//   2. the selector request for a delegation carries the new `informationUnclear` feature.
test('the default config differs from the pre-kernel tree only in the intended places', async t => {
  const r = await child(process.execPath, [SCRIPT, '--json']);
  if (r.code === 3) { t.skip('pre-kernel commit unavailable: ' + r.stderr.trim()); return; }
  assert.equal(r.code, 1, r.stdout.slice(0, 4000) + r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.status, 'different');
  const runtimes = ['claude', 'codex'];
  // Intended differences: the first-prompt notice, the informationUnclear feature, and (2026-11-27) the effort
  // ladder: a new default registry, so a routed delegation carries another decision, and no second judgement.
  const expected = [
    ...['active', 'advisory'].flatMap(mode => runtimes.flatMap(rt => [
      [`judged | ${mode} | ${rt} | UserPromptSubmit`, 'output'], [`judged | ${mode} | ${rt} | PreToolUse delegation`, 'output'],
      [`judged | ${mode} | ${rt} | PreToolUse delegation`, 'judgeCalls'], [`judged | ${mode} | ${rt} | PreToolUse replay (same tool_use_id)`, 'output']])),
    ...runtimes.map(rt => [`judged | shadow | ${rt} | PreToolUse delegation`, 'judgeCalls']),
    ...['active', 'advisory'].flatMap(mode => runtimes.map(rt => [`untouched | ${mode} | ${rt} | UserPromptSubmit`, 'output'])),
  ];
  assert.deepEqual(report.differences.map(d => [d.id, d.field]), expected);
  for (const d of report.differences) if (d.field === 'output' && d.id.endsWith('UserPromptSubmit')) assert.match(d.detail, /Match the structure to the size of the job/);
  // 2 settings profiles x 3 hook modes x 2 runtimes x 14 events (9 routing events plus the 5-event hand-back
  // sequence, which makes no judge call with the default config); the judged profile must really reach the judge.
  assert.equal(report.comparedOutputs, 168);
  assert.equal(report.perVariant.judged.outputs, 84);
  assert.equal(report.perVariant.judged.judgeCalls, 21);
  assert.equal(report.perVariant.untouched.judgeCalls, 0);
  assert.equal(report.thrownOutputs, 0);
  assert.ok(report.notCovered.length > 0, 'the report must state what it does not cover');
  // Both trees run with the base tree's default registry, so the comparison above is about the hook code only.
  // What the default registry itself changed since the pre-kernel tree is listed here in full: 3.3.0 removed
  // the light/high profile, and the 2026-11-27 tier table set the four tiers of each runtime (current model
  // ids, micro enabled at one effort, Terra as the Codex light tier). Any other registry change fails here.
  // The 2026-11-27 effort ladder then replaced every effort mapping: one starting effort per model and the
  // efforts a failed attempt climbs to. Since 2026-11-29 Sonnet starts at high again (its supported efforts are
  // the pre-kernel ones, so that line is no difference).
  const SRC = '"quality-first-policy-2026-09-25" -> "effort-ladder-2026-11-27"';
  const OLD = { light: ['{"brief":"high","balanced":"xhigh","deep":"xhigh","exhaustive":"max"}', '["high","xhigh","max"]'],
    standard: ['{"brief":"high","balanced":"high","deep":"xhigh","exhaustive":"max"}', '["high","xhigh","max"]'],
    strategic: ['{"brief":"high","balanced":"high","deep":"xhigh","exhaustive":"xhigh"}', '["high","xhigh"]'] };
  const entry = (id, ladder, names) => { const slot = id.split('-')[1], map = Object.fromEntries(ladder.map((e, i) => [['brief', 'balanced', 'deep'][i], e]));
    return [...(names ? [`${id}.backend: "${names[0]}" -> "${names[1]}"`] : []), `${id}.capabilitySource: ${SRC}`,
      `${id}.effortByIntent: ${OLD[slot][0]} -> ${JSON.stringify(map)}`, ...(names ? [`${id}.model: "${names[0]}" -> "${names[1]}"`] : []),
      ...(OLD[slot][1] === JSON.stringify(ladder) ? [] : [`${id}.supportedEfforts: ${OLD[slot][1]} -> ${JSON.stringify(ladder)}`])]; };
  assert.deepEqual(report.defaultRegistryDifferences, [
    `revision: ${SRC}`,
    ...entry('claude-light', ['high', 'xhigh', 'max'], ['claude-sonnet-5', 'claude-sonnet-5-5']),
    'claude-micro.backend: "haiku" -> "claude-haiku-5-5"', `claude-micro.capabilitySource: ${SRC}`, 'claude-micro.effortByIntent: {"brief":null} -> {"brief":"xhigh"}',
    'claude-micro.enabled: false -> true', 'claude-micro.model: "haiku" -> "claude-haiku-5-5"', 'claude-micro.supportedEfforts: [null] -> ["xhigh"]',
    ...entry('claude-standard', ['high', 'xhigh']),
    ...entry('claude-strategic', ['medium', 'high', 'xhigh'], ['claude-fable-5-1', 'claude-fable-5-2']),
    ...entry('codex-light', ['xhigh', 'max', 'ultra'], ['gpt-6-luna', 'gpt-6.1-terra']),
    'codex-micro: only in current',
    ...entry('codex-standard', ['high', 'xhigh'], ['gpt-6-sol', 'gpt-6.2-sol']),
    ...entry('codex-strategic', ['medium', 'high', 'xhigh'], ['gpt-6-astra', 'gpt-6.2-astra']),
  ]);
});

test('the comparison reports an unavailable base commit as exit 3, not as a pass', async () => {
  const r = await child(process.execPath, [SCRIPT, '--base', 'deadbeefdeadbeef']);
  // 3 either way: the commit does not exist, or this is not a git checkout at all.
  assert.equal(r.code, 3);
  assert.equal(r.stdout, '');
});
