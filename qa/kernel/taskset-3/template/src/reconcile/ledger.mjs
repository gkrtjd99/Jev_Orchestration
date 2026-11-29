// Ledger snapshots: what was added, removed and changed between two of them.
//
// A snapshot is a plain object or a Map: account id -> balance record. Snapshots are compared
// strictly; the ledger never exports numbers as text.
import { deepEqual } from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { isKeyed, refuse } from './errors.mjs';
import { verdictOf } from './verdict.mjs';

const read = (snapshot) => (snapshot instanceof Map ? new Map(snapshot) : new Map(Object.entries(snapshot)));

/**
 * Compares two snapshots account by account.
 * @param {Map<unknown, unknown> | Record<string, unknown>} before
 * @param {Map<unknown, unknown> | Record<string, unknown>} after
 * @returns {{ added: unknown[], removed: unknown[], unchanged: unknown[],
 *   changed: Array<{ account: unknown, finding: object }> }} account ids; for changed accounts
 *   the finding has the old record as `expected` and the new one as `actual`
 * @throws ValidationError BAD_SNAPSHOT
 */
export function diffSnapshots(before, after) {
  if (!isKeyed(before) || !isKeyed(after)) refuse('BAD_SNAPSHOT');
  const old = read(before);
  const now = read(after);
  const report = { added: [], removed: [], unchanged: [], changed: [] };
  for (const [account, record] of now) {
    if (!old.has(account)) { report.added.push(account); continue; }
    const verdict = verdictOf(() => deepEqual(record, old.get(account)));
    if (verdict.ok) report.unchanged.push(account);
    else report.changed.push({ account, finding: verdict.finding });
  }
  for (const account of old.keys()) {
    if (!now.has(account)) report.removed.push(account);
  }
  return report;
}

/**
 * The position of the first snapshot that is not the same as the first one, or -1 when all
 * replicas agree (or there are fewer than two).
 * @param {unknown[]} snapshots
 * @returns {number}
 * @throws ValidationError BAD_SNAPSHOT
 */
export function firstDisagreement(snapshots) {
  if (!Array.isArray(snapshots)) refuse('BAD_SNAPSHOT');
  for (let index = 1; index < snapshots.length; index += 1) {
    if (!isDeepStrictEqual(snapshots[0], snapshots[index])) return index;
  }
  return -1;
}
