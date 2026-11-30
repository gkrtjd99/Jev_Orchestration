// How long to wait before trying again.
//
// A retry setting says how often something is tried and how the pauses grow:
//
//   { maxAttempts: 4,       tries in total, the first one included; 1 means: never try again
//     baseDelayMs: 1000,    pause after the first failed try
//     factor: 2,            every further pause is this many times the one before
//     maxDelayMs: 60000 }   no pause is longer than this
//
// With the values above the pauses are 1 s, 2 s and 4 s.
import { ValidationError } from '../util/errors.mjs';

export const DEFAULT_RETRY = Object.freeze({ maxAttempts: 1, baseDelayMs: 1000, factor: 2, maxDelayMs: 60000 });

const invalid = (message) => new ValidationError('INVALID_RETRY', message);

/** Fills a retry setting up with the defaults and checks it. Throws ValidationError INVALID_RETRY. */
export function normalizeRetry(options = {}) {
  if (options === null || typeof options !== 'object') throw invalid('retry settings must be an object');
  const retry = { ...DEFAULT_RETRY, ...options };
  if (!Number.isSafeInteger(retry.maxAttempts) || retry.maxAttempts < 1) throw invalid('"maxAttempts" must be a whole number, 1 or more');
  if (!Number.isFinite(retry.baseDelayMs) || retry.baseDelayMs < 0) throw invalid('"baseDelayMs" must be 0 or more');
  if (!Number.isFinite(retry.factor) || retry.factor < 1) throw invalid('"factor" must be 1 or more');
  if (!Number.isFinite(retry.maxDelayMs) || retry.maxDelayMs < retry.baseDelayMs) throw invalid('"maxDelayMs" must not be below "baseDelayMs"');
  return Object.freeze(retry);
}

/**
 * The pause after try number `attempt` has failed (the first try is attempt 1), in milliseconds:
 * baseDelayMs after the first, multiplied by `factor` for every further one, never above maxDelayMs.
 */
export function backoffDelay(attempt, retry) {
  return Math.min(retry.maxDelayMs, retry.baseDelayMs * retry.factor ** (attempt - 1));
}

/**
 * The pause after try number `attempt` has failed with `error`. A partner that answers with a Retry-After
 * hint (error.retryAfterMs, see transport.mjs) is not asked again earlier than it wished, but nobody makes
 * us wait longer than maxDelayMs.
 */
export function retryDelay(error, attempt, retry) {
  const backoff = backoffDelay(attempt, retry);
  const hint = error?.retryAfterMs;
  if (typeof hint !== 'number' || !Number.isFinite(hint) || hint <= backoff) return backoff;
  return Math.min(retry.maxDelayMs, hint);
}
