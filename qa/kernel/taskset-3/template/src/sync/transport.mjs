// Talking to a partner system (carriers, customs brokers, the customers' ERPs).
//
// A transport pushes one outbox entry to the partner it is meant for. How the bytes travel is the business
// of the `send` function it is created with; this module turns the answer into success or a TransportError
// and knows which failures are worth another try.
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const NETWORK_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE']);

/** A push that the partner refused or that never got an answer. */
export class TransportError extends Error {
  /**
   * @param status   HTTP status of the answer, 0 when there was none
   * @param message  what went wrong
   * @param details  retryAfterMs: how long the partner asked us to wait; code: network error code
   */
  constructor(status, message, { retryAfterMs, code } = {}) {
    super(message ?? `partner answered ${status}`);
    this.name = 'TransportError';
    this.status = status;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
    if (code !== undefined) this.code = code;
  }
}

/**
 * Whether trying again can help: the connection broke (error.code is a network error code) or the partner
 * answered with a status that says "not now" (error.status 408, 425, 429 or 500, 502, 503, 504).
 * Everything else, including errors of our own code, is final.
 */
export function isRetryable(error) {
  if (error === null || typeof error !== 'object') return false;
  if (NETWORK_CODES.has(error.code)) return true;
  return RETRYABLE_STATUS.has(error.status);
}

/** Retry-After is either a number of seconds or an HTTP date. Returns milliseconds from `now`, or undefined. */
function parseRetryAfter(value, now) {
  if (value === undefined || value === null || value === '') return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000));
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/**
 * @param send   async (partner, body) => { status, headers? }; rejects when there is no answer
 * @param clock  see clock.mjs
 * @returns { push(entry) }: resolves with { status } for a 2xx answer and rejects with a TransportError otherwise
 */
export function createTransport({ send, clock }) {
  return {
    async push(entry) {
      let answer;
      try {
        answer = await send(entry.partner, { record: entry.record, payload: entry.payload });
      } catch (error) {
        throw new TransportError(0, `no answer from ${entry.partner}: ${error?.message ?? error}`, { code: error?.code ?? 'ECONNRESET' });
      }
      if (answer.status >= 200 && answer.status < 300) return { status: answer.status };
      const retryAfterMs = parseRetryAfter(answer.headers?.['retry-after'], clock.now());
      throw new TransportError(answer.status, `${entry.partner} answered ${answer.status}`, { retryAfterMs });
    },
  };
}
