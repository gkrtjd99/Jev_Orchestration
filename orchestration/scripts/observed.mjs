#!/usr/bin/env node
// Shows what the self-adjusting start has recorded: per profile and kind of task, how many of the latest
// delegations passed, and what that means for where such a task starts. Read-only.
//   node scripts/observed.mjs --config <absolute path to the installed config.json> [--json]
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { profileCatalog } from '../src/catalog.mjs';
import { adaptiveSettings, readObserved } from '../src/observed.mjs';

const args = process.argv.slice(2);
const file = args[args.indexOf('--config') + 1];
if (!args.includes('--config') || !file) { console.error('usage: observed.mjs --config <config.json> [--json]'); process.exit(2); }
const { config } = await loadConfig(path.resolve(file));
const settings = adaptiveSettings(config);
const profiles = new Map(['claude', 'codex'].flatMap(rt => config.enabledRuntimes.includes(rt) ? profileCatalog(config.registry, rt) : []).map(p => [p.fingerprint, p]));
const rows = Object.entries(await readObserved(config)).map(([key, entry]) => {
  const [fingerprint, ...kind] = key.split('|'); const p = profiles.get(fingerprint);
  const n = entry.recent.length, passed = entry.recent.reduce((a, b) => a + b, 0), rate = n ? passed / n : null;
  const reading = !p ? 'profile no longer in the registry' : n < settings.minimumSamples ? `collecting (${n}/${settings.minimumSamples})`
    : rate < settings.failCeiling ? 'skipped for this kind: starts one tier higher' : rate >= settings.passFloor ? 'good enough to be the start when one tier below the policy start' : 'kept as it is';
  return { profile: p ? `${p.runtime} ${p.model} ${p.effort}` : entry.profileId ?? 'unknown', role: p?.role ?? null, kind: kind.join('|'), n, passed, rate, reading, updated: entry.updated ? new Date(entry.updated).toISOString() : null };
}).sort((a, b) => a.kind.localeCompare(b.kind) || a.profile.localeCompare(b.profile));
if (args.includes('--json')) console.log(JSON.stringify({ settings, rows }, null, 2));
else {
  console.log(`mode ${settings.mode}; explore ${settings.exploreRate}; samples ${settings.minimumSamples}; pass floor ${settings.passFloor}; fail ceiling ${settings.failCeiling}; window ${settings.window}`);
  if (!rows.length) console.log('nothing recorded yet');
  for (const r of rows) console.log(`${r.kind.padEnd(24)} ${r.profile.padEnd(34)} ${String(r.passed).padStart(3)}/${String(r.n).padEnd(3)} ${r.reading}`);
}
