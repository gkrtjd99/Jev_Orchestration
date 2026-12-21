import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { codexAstraEscalationEvidence } from '../src/codex-escalation.mjs';

const sessionId = '01a24003-f81b-79b0-bc44-cbb3409b7b8d';
const otherSession = '01a24003-f81b-79b0-bc44-cbb3409b7b8a';
const turnId = '01a24003-f81b-79b0-bc44-cbb3409b7b8e';
const otherTurn = '01a24003-f81b-79b0-bc44-cbb3409b7b8f';
const start = Date.parse('2026-12-04T07:45:36.123Z');
const expired = start + 300_000;
const filename = 'rollout-2026-12-04T16-45-36-' + sessionId + '.jsonl';
const line = (type, payload, ms) => ({ type, timestamp: new Date(ms).toISOString(), payload });
const meta = (overrides = {}) => line('session_meta', {
  id: sessionId, session_id: sessionId, source: 'exec', thread_source: 'user', ...overrides
}, start - 123);
const turnStart = (id = turnId, at = start, attribution = {}) => line('event_msg', {
  type: 'task_started', turn_id: id, root_turn_id: id, started_at: Math.floor(at / 1000),
  turn_attribution: { turn_id: id, root_turn_id: id, parent_turn_id: null, initiating_agent_path: null, ...attribution }
}, at);
const turnEnd = (id = turnId, type = 'task_complete') => line('event_msg', {
  type, turn_id: id, root_turn_id: id,
}, start + 2500);
const item = (fields = {}, payload = {}, at = start + 1500) => line('event_msg', {
  type: 'item_completed', thread_id: sessionId, turn_id: turnId, started_at_ms: at - 500, completed_at_ms: at,
  item: { type: 'CommandExecution', status: 'failed', exit_code: 1, id: 'call_command', ...fields },
  ...payload
}, at);

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jev-codex-escalation-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const codexHome = path.join(root, '.codex');
  const sessions = path.join(codexHome, 'sessions');
  const dir = path.join(sessions, '2026', '12', '04');
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, filename);
  const hook = { session_id: sessionId, turn_id: turnId, transcript_path: file };
  const write = (...lines) => fs.writeFile(file, lines.map(value => JSON.stringify(value)).join('\n') + '\n');
  const read = (event = hook, now = expired) => codexAstraEscalationEvidence(event, { codexHome, now });
  return { root, codexHome, sessions, dir, file, hook, read, write };
}

test('Astra evidence requires five full minutes from the native start of this turn', async t => {
  const { hook, read, write } = await fixture(t);
  await write(meta(), turnStart(), item({ command: 'private command', aggregated_output: 'private output' }));
  assert.equal(await read(hook, expired - 1), null);
  assert.deepEqual(await read(hook, expired), { elapsedMs: 300_000, failedAttempts: 1 });
});

test('Astra evidence counts typed native command and patch failures', async t => {
  const { read, write } = await fixture(t);
  await write(meta(), turnStart(), item(), item({
    type: 'FileChange', id: 'call_patch', exit_code: undefined, stdout: 'private output'
  }));
  assert.deepEqual(await read(), { elapsedMs: 300_000, failedAttempts: 2 });
});

test('Astra evidence excludes prose, successes, and other tool types', async t => {
  const { read, write } = await fixture(t);
  await write(meta(), turnStart(), item({ status: 'completed', exit_code: 0, aggregated_output: 'error: failed' }),
    item({ type: 'McpToolCall', id: 'call_mcp' }),
    line('response_item', { type: 'function_call_output', output: 'Process exited with code 1' }, start + 2_000));
  assert.equal(await read(), null);
});

test('Astra evidence excludes earlier turns, completed or aborted turns, and replaced turns', async t => {
  const { read, write } = await fixture(t);
  await write(meta(), turnStart(otherTurn), item({}, { turn_id: otherTurn }), turnEnd(otherTurn), turnStart(turnId, start + 5_000));
  assert.equal(await read(undefined, expired + 5_000), null);
  for (const later of [turnEnd(), turnEnd(turnId, 'turn_aborted'), turnStart(otherTurn, start + 2_500)]) {
    await write(meta(), turnStart(), item(), later);
    assert.equal(await read(), null);
  }
});

test('Astra evidence rejects a child caller and mismatched session, turn, or thread identity', async t => {
  const { hook, read, write } = await fixture(t);
  await write(meta(), turnStart(), item());
  assert.equal(await read({ ...hook, agent_id: 'child' }), null);
  assert.equal(await read({ ...hook, agent_type: 'worker' }), null);
  assert.equal(await read({ ...hook, session_id: otherSession }), null);
  assert.equal(await read({ ...hook, turn_id: otherTurn }), null);
  for (const header of [
    meta({ id: otherSession }),
    meta({ session_id: otherSession }),
    meta({ source: { subagent: 'child' }, thread_source: 'subagent' }),
  ]) {
    await write(header, turnStart(), item());
    assert.equal(await read(), null);
  }
  await write(meta(), turnStart(turnId, start, { parent_turn_id: otherTurn }), item());
  assert.equal(await read(), null);
  await write(meta(), turnStart(), item({}, { thread_id: otherSession }));
  assert.equal(await read(), null);
});

test('Astra evidence rejects missing, contradictory, or invalid timestamps and attempts', async t => {
  const { read, write } = await fixture(t);
  for (const failure of [
    { ...item(), timestamp: 'yesterday' },
    { ...item(), timestamp: new Date(expired + 1).toISOString() },
    item({}, { started_at_ms: start - 1 }),
    item({}, { completed_at_ms: String(start + 1500) }),
    item({}, { completed_at_ms: start + 1501 }),
    item({ exit_code: '1' }),
    item({ exit_code: 0 }),
  ]) {
    await write(meta(), turnStart(), failure);
    assert.equal(await read(), null);
  }
  await write(meta(), turnStart(), item(), item());
  assert.equal(await read(), null);
  await write(meta(), turnStart(), turnStart(), item());
  assert.equal(await read(), null);
  const invalidStart = turnStart();
  delete invalidStart.payload.started_at;
  await write(meta(), invalidStart, item());
  assert.equal(await read(), null);
});

test('Astra evidence requires complete, bounded JSONL from within the Codex sessions directory', async t => {
  const { root, codexHome, sessions, dir, file, hook, read, write } = await fixture(t);
  await write(meta(), turnStart(), item());
  assert.equal(await read({ ...hook, transcript_path: path.relative(process.cwd(), file) }), null);

  const outside = path.join(root, filename);
  await fs.copyFile(file, outside);
  assert.equal(await read({ ...hook, transcript_path: outside }), null);
  await fs.truncate(file, 8 * 1024 * 1024 + 1);
  assert.equal(await read(), null);
  await write(meta(), turnStart(), item());
  await fs.appendFile(file, '{');
  assert.equal(await read(), null);
  await fs.appendFile(file, '\n');
  assert.equal(await read(), null);

  await fs.rm(file);
  await fs.symlink(outside, file);
  assert.equal(await read(), null);
  await fs.rm(file);
  await fs.link(outside, file);
  assert.equal(await read(), null);
  await fs.rm(file);

  const linkedDir = path.join(sessions, 'linked');
  await fs.symlink(root, linkedDir);
  assert.equal(await read({ ...hook, transcript_path: path.join(linkedDir, filename) }), null);
  await write(meta(), turnStart(), item());
  const renamedSessions = path.join(codexHome, 'renamed');
  await fs.rename(sessions, renamedSessions);
  await fs.symlink(renamedSessions, sessions);
  assert.equal(await read(), null);
  assert.equal((await fs.stat(dir)).isDirectory(), true);
});
