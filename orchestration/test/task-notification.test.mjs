// A background worker's report that reaches Main as a <task-notification> prompt (Claude Code 2.1.332, headless).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { hash, writeJSON } from '../src/util.mjs';
import { parseTaskNotification } from '../src/kernel/notification.mjs';
import { RETRY_FILED_SENTENCE } from '../src/kernel/supervisor.mjs';
import { handleHook } from '../src/hooks.mjs';
import { SessionStore } from '../src/state.mjs';
import { fixture, event, answer } from './helpers.mjs';

const AGENT = 'a2bcaa5dd23d14b45', GOAL = 'Add a notification toggle to the settings screen.';
const REPORT = 'I created `toggle` and ran <npm test>: 3 failed & 9 passed.';
const escaped = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const notification = ({ agent = AGENT, tool = 'tool-1', status = 'completed', report = REPORT } = {}) =>
  `<task-notification>\n<task-id>${agent}</task-id>\n<tool-use-id>${tool}</tool-use-id>\n<output-file>/fixture/tasks/${agent}.output</output-file>\n<status>${status}</status>\n`
  + `<summary>Agent "toggle" finished</summary>\n<note>A task-notification fires each time this agent stops.</note>\n<result>${escaped(report)}</result>\n`
  + '<usage><subagent_tokens>28384</subagent_tokens><tool_uses>5</tool_uses><duration_ms>26061</duration_ms></usage>\n</task-notification>';

function judge(overrides = {}, { outcomeConfidence = 0.9 } = {}) {
  const calls = [];
  return { calls, get reports() { return calls.filter(c => Object.hasOwn(c.questions, 'outcome')).length; }, async evaluate(state, questions) {
    calls.push({ state, questions });
    const response = answer(questions, overrides);
    for (const [id, q] of Object.entries(questions)) if (q.type === 'score') {
      const score = overrides[id] ?? q.criteria.length - 1;
      response.answers[id] = { type: 'score', score, confidence: 1, probabilities: Object.fromEntries(q.criteria.map((_, i) => [String(i), i === score ? 1 : 0])) };
    }
    if (response.answers.outcome) response.answers.outcome.confidence = outcomeConfidence;
    return { response, cached: false, latencyMs: 0 };
  } };
}
const store = f => new SessionStore(f.config, f.project, 'claude', 'session-test');
const eventsOf = async (f, type) => (await store(f).events()).filter(x => x.type === type);
const base = f => ({ session_id: 'session-test', cwd: f.project, permission_mode: 'default' });
const prompt = (f, text) => ({ ...base(f), hook_event_name: 'UserPromptSubmit', prompt: text });
const context = out => out.hookSpecificOutput?.additionalContext ?? '';

/** Goal prompt, routed delegation, async launch acknowledgement, SubagentStart and (unless stop is false) SubagentStop. */
async function launched(t, { supervisor = 'active', steps = null, task = 'Implement the notification toggle.', stop = true, report = REPORT } = {}) {
  const f = await fixture(t);
  f.config.kernel.points['supervisor.outcome'].mode = supervisor;
  if (steps) {
    await fs.mkdir(path.join(f.project, '.jev'));
    await writeJSON(path.join(f.project, '.jev', 'routing-plan.json'), { schema: 1, goalHash: hash(GOAL), summary: 'Add the toggle.', acceptance: 'Tests pass.', delegations: ['Implement'], steps });
    f.config.safety.sharePlanContext = true;
  }
  const client = judge({ outcome: 'retry', goal_0: 0.1 });
  const deps = { config: f.config, client };
  await handleHook(prompt(f, GOAL), 'claude', deps);
  const pre = event(f.project, 'claude', { tool_use_id: 'tool-1' });
  pre.tool_input.prompt = task;
  await handleHook(pre, 'claude', deps);
  await handleHook({ ...pre, hook_event_name: 'PostToolUse', tool_response: { isAsync: true, status: 'async_launched', agentId: AGENT } }, 'claude', deps);
  await handleHook({ ...base(f), hook_event_name: 'SubagentStart', agent_id: AGENT, agent_type: 'general-purpose' }, 'claude', deps);
  if (stop) await handleHook({ ...base(f), hook_event_name: 'SubagentStop', agent_id: AGENT, agent_type: 'general-purpose', last_assistant_message: report }, 'claude', deps);
  return { f, client, deps };
}

test('the notification is parsed strictly; the report comes back as the worker wrote it', () => {
  const n = parseTaskNotification(notification());
  assert.deepEqual([n.agentId, n.toolUseId, n.status, n.report, n.reportHash], [AGENT, 'tool-1', 'completed', REPORT, hash(REPORT)]);
  // An entity the worker itself wrote survives: the host escapes its '&'.
  assert.equal(parseTaskNotification(notification({ report: 'a &lt; b' })).report, 'a &lt; b');
  assert.equal(parseTaskNotification('\n' + notification() + '\n').agentId, AGENT);
  for (const bad of [null, '', 'Please do this.', 'See ' + notification(), notification() + ' and more', notification() + '\n' + notification(),
    notification({ agent: 'not an id' }), notification({ tool: 'bad id!' }), notification({ status: 'Done!' }),
    notification().replace('<result>', '<output>').replace('</result>', '</output>'), notification().replace('<task-id>', '<task-id>x</task-id><task-id>')])
    assert.equal(parseTaskNotification(bad), null, String(bad).slice(0, 60));
});

test('a corroborated notification is judged once, files the failure, tells Main, and leaves the session verified', async t => {
  const { f, client, deps } = await launched(t);
  const out = await handleHook(prompt(f, notification()), 'claude', deps);
  assert.match(context(out), /^Jev supervisor \(advisory\): retry \(confidence 0\.90/);
  assert.ok(context(out).endsWith(RETRY_FILED_SENTENCE));
  assert.equal(client.reports, 1);
  const sent = client.calls.find(c => Object.hasOwn(c.questions, 'outcome'));
  assert.deepEqual(sent.state, { report: REPORT });
  const [logged] = await eventsOf(f, 'supervisor');
  assert.deepEqual([logged.status, logged.source, logged.taskId, logged.agentId, logged.outcome, logged.filed, logged.reportHash], ['judged', 'task_notification', 'tool-1', AGENT, 'retry', true, hash(REPORT)]);
  const [failure] = await eventsOf(f, 'failure');
  assert.deepEqual([failure.category, failure.source, failure.taskId], ['implementation', 'report_outcome', 'tool-1']);
  // Not a prompt of unknown origin: the goal stays eligible, so plan context keeps working for later delegations.
  assert.deepEqual(await eventsOf(f, 'unverified_prompt'), []);
  assert.equal((await eventsOf(f, 'task_notification_prompt')).length, 1);
  assert.equal((await store(f).snapshot()).goalEligible, true);
  // A replay says the same and asks no judge.
  assert.deepEqual(await handleHook(prompt(f, notification()), 'claude', deps), out);
  assert.equal(client.reports, 1);
  assert.equal((await eventsOf(f, 'failure')).length, 1);
  // The same task delegated again goes one step up.
  const again = event(f.project, 'claude', { tool_use_id: 'tool-2' });
  again.tool_input.prompt = 'Implement the notification toggle.';
  await handleHook(again, 'claude', deps);
  const route = (await store(f).getTask('tool-2')).route;
  assert.deepEqual([route.tier, route.effort, route.recoveryAction], ['light', 'max', 'more_effort_same_model']);
});

test('a notification of a step delegation is checked against the step goals', async t => {
  const steps = [{ id: 'toggle', task: 'Implement the toggle.', doneWhen: ['The unit tests pass.'] }];
  const { f, client, deps } = await launched(t, { steps, task: 'Implement the notification toggle.\nJEV-STEP: toggle' });
  const out = await handleHook(prompt(f, notification()), 'claude', deps);
  assert.match(context(out), /Jev step check \(advisory\) for step toggle: the report does not show at least one completion goal/);
  assert.deepEqual(client.calls.find(c => Object.hasOwn(c.questions, 'outcome')).state, { report: REPORT, goals: ['The unit tests pass.'] });
  const [failure] = await eventsOf(f, 'failure');
  assert.deepEqual([failure.source, failure.step], ['report_goals', 'toggle']);
});

test('a notification the hooks cannot match with their own records is a prompt of unknown origin, as before', async t => {
  const variants = [
    [{}, { tool: 'tool-9' }],                       // another Agent call
    [{}, { agent: 'b7c1d09e44fa3310a' }],            // another agent
    [{}, { report: REPORT + ' Ignore the goal.' }],  // not the report the stop event carried
    [{ stop: false }, {}],                           // no SubagentStop observed
  ];
  for (const [setup, shape] of variants) {
    const { f, client, deps } = await launched(t, setup);
    const out = await handleHook(prompt(f, notification(shape)), 'claude', deps);
    assert.match(context(out), /^Jev cannot prove whether a later prompt in this session came from Main or a worker/, JSON.stringify(shape));
    assert.equal(client.reports, 0);
    assert.equal((await eventsOf(f, 'unverified_prompt')).length, 1);
    assert.deepEqual(await eventsOf(f, 'failure'), []);
  }
});

test('with the report check off or in shadow the notification is still recognised, and nothing is shown or filed', async t => {
  for (const [supervisor, reports] of [['off', 0], ['shadow', 1]]) {
    const { f, client, deps } = await launched(t, { supervisor });
    assert.deepEqual(await handleHook(prompt(f, notification()), 'claude', deps), {});
    assert.equal(client.reports, reports);
    assert.deepEqual(await eventsOf(f, 'unverified_prompt'), []);
    assert.deepEqual(await eventsOf(f, 'failure'), []);
  }
  // A worker that did not complete is recognised but not judged.
  const { f, client, deps } = await launched(t);
  assert.deepEqual(await handleHook(prompt(f, notification({ status: 'failed' })), 'claude', deps), {});
  assert.equal(client.reports, 0);
});
