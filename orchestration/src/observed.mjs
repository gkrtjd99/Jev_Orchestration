/**
 * Self-adjusting start tier.
 *
 * What the hooks themselves see of every routed delegation (the report judged complete, or a failed attempt
 * filed) is kept per profile and kind of task, and the tier a delegation STARTS at follows it:
 *   - a tier that keeps failing a kind of task is skipped: that kind starts one tier higher;
 *   - a tier below the one the judge named is tried on a small share of ordinary tasks, and becomes the start
 *     for that kind once it has passed often enough;
 *   - a failed trial costs one more attempt: the effort ladder (recovery.mjs) takes it back up.
 * A profile is identified by its fingerprint (the whole registry entry, the role and the effort), so a new model
 * in a registry entry starts with no record and is measured the same way. Nothing is typed in per model.
 *
 * This is the hooks' own judgement of report text, not an independent evaluation. It is kept apart from the
 * imported evidence (feedback.mjs), which wins whenever it has measured the candidates.
 */
import path from 'node:path';
import { SLOTS } from './catalog.mjs';
import { assert, object, hash, readJSON, writeJSON, withLock } from './util.mjs';

export const ADAPTIVE_MODES = ['off', 'record', 'active'];
/**
 * mode       off: nothing is kept. record: outcomes are kept, routing is as without it. active: the start follows them.
 * exploreRate  share of ordinary delegations tried one tier lower while that tier is not yet measured for the kind
 * minimumSamples  outcomes of a profile on a kind of task before its rate is used
 * passFloor  a lower tier becomes the start from this pass rate on
 * failCeiling  a tier is skipped below this pass rate
 * window     how many of the latest outcomes are kept per profile and kind (older ones are forgotten)
 */
export const adaptiveDefaults = () => ({ mode: 'active', exploreRate: 0.1, minimumSamples: 10, passFloor: 0.8, failCeiling: 0.5, window: 40 });
/** The settings in force; a config written before they existed gets the defaults. */
export const adaptiveSettings = config => ({ ...adaptiveDefaults(), ...(object(config?.optimization?.adaptive) ? config.optimization.adaptive : {}) });
export function validateAdaptive(a) {
  if (a === undefined) return;
  assert(object(a) && Object.keys(a).every(k => Object.hasOwn(adaptiveDefaults(), k)), 'INVALID_ADAPTIVE');
  const s = { ...adaptiveDefaults(), ...a };
  assert(ADAPTIVE_MODES.includes(s.mode), 'INVALID_ADAPTIVE_MODE');
  for (const k of ['exploreRate', 'passFloor', 'failCeiling']) assert(typeof s[k] === 'number' && s[k] >= 0 && s[k] <= 1, `INVALID_ADAPTIVE_${k}`);
  assert(s.exploreRate <= 0.5 && s.failCeiling <= s.passFloor, 'INVALID_ADAPTIVE_RATES');
  for (const [k, min, max] of [['minimumSamples', 3, 1000], ['window', 3, 1000]]) assert(Number.isInteger(s[k]) && s[k] >= min && s[k] <= max, `INVALID_ADAPTIVE_${k}`);
  assert(s.window >= s.minimumSamples, 'INVALID_ADAPTIVE_WINDOW');
}

export const observedFile = config => path.join(config.stateDir, 'evaluations', 'observed.json');
/** The kind of task an outcome counts for: coarse on purpose, so that outcomes add up. */
export const observedClass = route => `${route?.classification?.role ?? route?.role ?? 'unknown'}|${route?.classification?.complexity ?? 'unknown'}`;
export const observedKey = (fingerprint, kind) => `${fingerprint}|${kind}`;
const MAX_KEYS = 2000;

export async function readObserved(config) {
  const data = await readJSON(observedFile(config), null);
  return object(data) && data.schema === 1 && object(data.keys) ? data.keys : {};
}
/** One outcome of a profile on a kind of task. Only the latest `window` outcomes of a key are kept. */
export async function recordObserved(config, { fingerprint, kind, passed, profileId = null, now = Date.now() }) {
  if (typeof fingerprint !== 'string' || !fingerprint || typeof kind !== 'string' || typeof passed !== 'boolean') return null;
  const { window } = adaptiveSettings(config);
  const file = observedFile(config);
  return withLock(file + '.lock', async () => {
    const keys = await readObserved(config);
    const key = observedKey(fingerprint, kind);
    const entry = object(keys[key]) && Array.isArray(keys[key].recent) ? keys[key] : { recent: [] };
    entry.recent = [...entry.recent, passed ? 1 : 0].slice(-window); entry.updated = now; entry.profileId = profileId; entry.kind = kind;
    keys[key] = entry;
    const kept = Object.fromEntries(Object.entries(keys).sort((a, b) => (b[1].updated ?? 0) - (a[1].updated ?? 0)).slice(0, MAX_KEYS));
    await writeJSON(file, { schema: 1, keys: kept });
    return entry;
  });
}
export function observedRate(observed, profile, kind) {
  const recent = observed?.[observedKey(profile.fingerprint, kind)]?.recent;
  const n = Array.isArray(recent) ? recent.length : 0;
  return { n, passed: n ? recent.reduce((a, b) => a + b, 0) : 0, rate: n ? recent.reduce((a, b) => a + b, 0) / n : null };
}
/** A fixed number in [0,1) for a task: the same task gets the same answer, so a replay never flips. */
export const exploreDraw = text => parseInt(hash(['explore', text]).slice(0, 8), 16) / 0x100000000;

/**
 * Where a first attempt starts.
 *   starts   the starting profiles the task policy allows, cheapest tier first (the first one is the policy start)
 *   lower    the starting profile one tier below the policy start that could take the role, or null
 * Tasks that are sensitive or whose classification is unsure are never moved down.
 * Returns {profile, action, basis} with action one of none | start_raised | start_lowered | exploring_lower_tier.
 */
export function adaptiveStart({ starts, lower, features, observed, settings, draw }) {
  const base = starts[0];
  const none = { profile: base, action: 'none', basis: null };
  if (!base || settings.mode !== 'active') return none;
  const kind = `${features.role}|${features.complexity}`;
  const of = p => observedRate(observed, p, kind);
  const measured = s => s.n >= settings.minimumSamples;
  // A tier that keeps failing this kind of task is skipped, one tier at a time.
  let index = 0;
  while (index < starts.length - 1 && SLOTS.indexOf(starts[index + 1].slot) > SLOTS.indexOf(starts[index].slot)) {
    const s = of(starts[index]);
    if (!(measured(s) && s.rate < settings.failCeiling)) break;
    index++;
  }
  if (index > 0) return { profile: starts[index], action: 'start_raised', basis: { kind, from: base.profileId, ...of(base) } };
  if (!lower || features.risk !== 'normal' || features.uncertain) return none;
  const s = of(lower);
  if (measured(s)) return s.rate >= settings.passFloor ? { profile: lower, action: 'start_lowered', basis: { kind, from: base.profileId, ...s } } : none;
  return draw < settings.exploreRate ? { profile: lower, action: 'exploring_lower_tier', basis: { kind, from: base.profileId, ...s } } : none;
}
