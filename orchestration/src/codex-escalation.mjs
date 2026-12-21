import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { object, within } from './util.mjs';

const MINIMUM_TURN_MS = 5 * 60 * 1000;
const MAX_TRANSCRIPT_BYTES = 8 * 1024 * 1024;
const NATIVE_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MAIN_SESSION_SOURCES = new Set(['cli', 'exec', 'vscode']);
const TURN_END_EVENTS = new Set(['task_complete', 'turn_aborted']);
const WORK_ITEM_TYPES = new Set(['CommandExecution', 'FileChange']);
const callerIdentityFields = ['agent_id', 'agent_type', 'agent_path', 'parent_thread_id', 'parent_turn_id'];

function nativeId(value) {
  return typeof value === 'string' && NATIVE_ID.test(value);
}

function timestamp(value) {
  if (typeof value !== 'string') return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
}

function sameSnapshot(a, b) {
  return a.isFile() && b.isFile() && a.nlink === 1n && b.nlink === 1n && a.dev === b.dev && a.ino === b.ino
    && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

async function readTranscript(codexHome, transcriptPath, sessionId) {
  const providedSessions = path.join(path.resolve(codexHome), 'sessions');
  const sessions = path.join(await fs.realpath(codexHome), 'sessions');
  const supplied = path.resolve(transcriptPath);
  const base = within(providedSessions, supplied) ? providedSessions : sessions;
  if (!within(base, supplied)) return null;
  const file = path.join(sessions, path.relative(base, supplied));
  const name = path.basename(file);
  if (!name.startsWith('rollout-') || !name.endsWith(`-${sessionId}.jsonl`)) return null;

  // Permit an alias for Codex home itself, and require an ordinary file beneath its sessions directory.
  if (await fs.realpath(file) !== file) return null;
  const before = await fs.lstat(file, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n || before.size < 1n || before.size > MAX_TRANSCRIPT_BYTES) return null;
  if (typeof process.getuid === 'function' && (before.uid !== BigInt(process.getuid()) || (before.mode & 0o022n))) return null;

  const handle = await fs.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    if (!sameSnapshot(before, await handle.stat({ bigint: true }))) return null;
    const bytes = Buffer.alloc(Number(before.size));
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) return null;
      offset += bytesRead;
    }
    if (bytes.at(-1) !== 10 || await fs.realpath(file) !== file
        || !sameSnapshot(before, await fs.lstat(file, { bigint: true }))) return null;
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } finally {
    await handle.close();
  }
}

function mainSession(metadata, sessionId) {
  return object(metadata) && metadata.id === sessionId && metadata.session_id === sessionId
    && MAIN_SESSION_SOURCES.has(metadata.source) && metadata.thread_source === 'user'
    && metadata.parent_thread_id == null && metadata.agent_path == null && metadata.agent_role == null;
}

function mainTurn(payload, at, turnId) {
  const attribution = payload.turn_attribution;
  return payload.root_turn_id === turnId && object(attribution)
    && attribution.turn_id === turnId && attribution.root_turn_id === turnId
    && attribution.parent_turn_id === null && attribution.initiating_agent_path === null
    && Number.isSafeInteger(payload.started_at) && payload.started_at > 0 && payload.started_at * 1000 <= at;
}

function failedAttempt(payload, at, startedAt, sessionId, seen) {
  const { item, started_at_ms: start, completed_at_ms: end } = payload;
  if (payload.thread_id !== sessionId || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
      || start < startedAt || end < start || end > at || typeof item.id !== 'string' || !item.id
      || item.id.length > 256 || seen.has(item.id)) return null;
  seen.add(item.id);

  if (item.status !== 'failed') return false;
  if (item.type === 'CommandExecution' && (!Number.isSafeInteger(item.exit_code) || item.exit_code === 0)) return null;
  return true;
}

function evidenceInTranscript(text, sessionId, turnId, now) {
  const lines = text.slice(0, -1).split('\n');
  const header = JSON.parse(lines[0]);
  if (header?.type !== 'session_meta' || !mainSession(header.payload, sessionId)) return null;

  let previousAt = timestamp(header.timestamp);
  if (!Number.isFinite(previousAt) || previousAt > now) return null;
  let startedAt = null;
  let failedAttempts = 0;
  const seen = new Set();
  for (let i = 1; i < lines.length; i++) {
    const record = JSON.parse(lines[i]);
    if (!object(record) || typeof record.type !== 'string' || record.type === 'session_meta') return null;
    const at = timestamp(record.timestamp);
    if (!Number.isFinite(at) || at < previousAt || at > now) return null;
    previousAt = at;
    if (record.type !== 'event_msg') continue;

    const payload = record.payload;
    if (!object(payload) || typeof payload.type !== 'string') return null;
    if (payload.type === 'task_started') {
      if (startedAt !== null || !nativeId(payload.turn_id)) return null;
      if (payload.turn_id !== turnId) continue;
      if (!mainTurn(payload, at, turnId) || now - at < MINIMUM_TURN_MS) return null;
      startedAt = at;
    } else if (TURN_END_EVENTS.has(payload.type)) {
      if (startedAt !== null || !nativeId(payload.turn_id) || payload.turn_id === turnId) return null;
    } else if (payload.type === 'item_completed' && payload.turn_id === turnId && WORK_ITEM_TYPES.has(payload.item?.type)) {
      if (startedAt === null) return null;
      const failed = failedAttempt(payload, at, startedAt, sessionId, seen);
      if (failed === null) return null;
      if (failed) failedAttempts++;
    }
  }
  return failedAttempts ? { elapsedMs: now - startedAt, failedAttempts } : null;
}

/** Read local native rollout metadata and return only aggregate evidence for an active Main turn. */
export async function codexAstraEscalationEvidence(e, { codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), now = Date.now() } = {}) {
  if (!nativeId(e?.session_id) || !nativeId(e?.turn_id) || callerIdentityFields.some(key => e[key] != null)
      || typeof codexHome !== 'string' || !path.isAbsolute(codexHome)
      || typeof e.transcript_path !== 'string' || !path.isAbsolute(e.transcript_path)
      || !Number.isSafeInteger(now)) return null;
  try {
    const text = await readTranscript(codexHome, e.transcript_path, e.session_id);
    return text === null ? null : evidenceInTranscript(text, e.session_id, e.turn_id, now);
  } catch {
    return null;
  }
}
