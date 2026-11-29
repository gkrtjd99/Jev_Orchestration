// Internal: turns text into a parsed address and reports failures with the subsystem's error codes.
//
// Not part of the public API (see README.md). The parsed address never leaves the subsystem.
import { ValidationError } from '../util/errors.mjs';

/**
 * The parsed form of an absolute address.
 * Throws ValidationError(code) when `address` is not text or not an address.
 */
export function parse(address, code = 'BAD_ADDRESS') {
  if (typeof address !== 'string') throw new ValidationError(code, 'An address must be text');
  try {
    return new URL(address);
  } catch {
    throw new ValidationError(code, `Not a web address: ${address}`);
  }
}

/**
 * The parsed form of `reference` read relative to `base`.
 * A base that is not an absolute address is ValidationError BAD_BASE, whatever the reference is;
 * a reference that cannot be read against the base is ValidationError(code).
 */
export function parseRelative(reference, base, code = 'BAD_ADDRESS') {
  if (typeof base !== 'string' || !URL.canParse(base)) throw new ValidationError('BAD_BASE', 'The base must be an absolute address');
  if (typeof reference !== 'string') throw new ValidationError(code, 'A reference must be text');
  try {
    return new URL(reference, base);
  } catch {
    throw new ValidationError(code, `Cannot be read against ${base}: ${reference}`);
  }
}

/** The schemes whose addresses have the host / port / path structure of web addresses. */
export const SPECIAL_PROTOCOLS = Object.freeze(['http:', 'https:', 'ws:', 'wss:', 'ftp:', 'file:']);

/** The port an address uses when it names none, by protocol. */
export const DEFAULT_PORTS = Object.freeze({ 'http:': 80, 'https:': 443, 'ws:': 80, 'wss:': 443, 'ftp:': 21 });
