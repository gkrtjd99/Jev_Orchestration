// Origins.
//
// Two addresses belong to the same party when their origins are the same: scheme, host and port.
// Addresses that have no origin of that kind (files, mail links, vendor schemes) have the opaque
// origin, written 'null', and an opaque origin is never the same as anything, itself included.
import { parse } from './parse.mjs';

/** The origin of an address as text: 'https://portal.example:8443', or 'null'. Throws BAD_ADDRESS. */
export function originOf(address) {
  return parse(address).origin;
}

/** Whether two addresses have the same origin. Addresses that cannot be parsed are never same-origin. */
export function sameOrigin(first, second) {
  let a;
  let b;
  try {
    a = parse(first).origin;
    b = parse(second).origin;
  } catch {
    return false;
  }
  return a !== 'null' && a === b;
}

const LOOPBACK_V4 = /^127(\.\d{1,3}){3}$/;

/**
 * Whether secrets (API keys, signed links) may be sent to an address: the transport is encrypted,
 * or the address never leaves this machine.
 *
 *   * https and wss addresses;
 *   * file addresses;
 *   * http and ws addresses whose host is the loopback interface: 127.0.0.0/8, [::1], 'localhost'
 *     and names under '.localhost' (a trailing dot on the name does not matter).
 *
 * Everything else, addresses that cannot be parsed included, is not trustworthy. Never throws.
 */
export function isTrustworthy(address) {
  let url;
  try {
    url = parse(address);
  } catch {
    return false;
  }
  if (url.protocol === 'https:' || url.protocol === 'wss:' || url.protocol === 'file:') return true;
  if (url.protocol !== 'http:' && url.protocol !== 'ws:') return false;
  const host = url.hostname.endsWith('.') ? url.hostname.slice(0, -1) : url.hostname;
  return host === '[::1]' || LOOPBACK_V4.test(host) || host === 'localhost' || host.endsWith('.localhost');
}

/**
 * Addresses grouped by origin, for the per-carrier connection pools. Addresses with an opaque origin
 * or that cannot be parsed are listed under `other`, as given.
 *
 *   groupByOrigin(['https://a.example/x', 'https://A.example:443/y', 'mailto:ops'])
 *   -> { origins: { 'https://a.example': ['https://a.example/x', 'https://a.example/y'] }, other: ['mailto:ops'] }
 */
export function groupByOrigin(addresses) {
  const origins = {};
  const other = [];
  for (const address of addresses) {
    let url = null;
    try { url = parse(address); } catch { /* listed under other */ }
    if (url === null || url.origin === 'null') { other.push(address); continue; }
    (origins[url.origin] ??= []).push(url.href);
  }
  return { origins, other };
}
