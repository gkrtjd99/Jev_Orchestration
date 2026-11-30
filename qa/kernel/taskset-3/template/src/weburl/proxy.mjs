// Which proxy an outbound request goes through.
//
// The depot's network only lets the back office reach the internet through its proxies. Hosts on
// the depot's own networks are reached directly. The configuration is the usual one:
//
//   { http: 'http://proxy.depot.example:3128', https: 'http://proxy.depot.example:3129',
//     bypass: ['localhost', '.depot.example', '10.0.0.0/8', '[::1]', 'carrier.example:8443'] }
//
// A bypass entry is one of
//   '*'                 everything is reached directly
//   a.b.c.d/n           an IPv4 network
//   a host              a name, an IPv4 address or a bracketed IPv6 address, in any spelling an
//                       address could use; a name with a leading dot also covers the names below it
//   host:port           as above, for that port only
import { ValidationError } from '../util/errors.mjs';
import { DEFAULT_PORTS, parse } from './parse.mjs';

const PROXIED = { 'http:': 'http', 'ws:': 'http', 'https:': 'https', 'wss:': 'https' };
const CIDR = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/;
const DOTTED = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

const toNumber = (octets) => octets.reduce((value, octet) => value * 256 + Number(octet), 0);

/** A bypass entry in the form it is matched in. Throws ValidationError BAD_BYPASS. */
function bypassRule(entry) {
  if (typeof entry !== 'string' || entry === '') throw new ValidationError('BAD_BYPASS', 'A bypass entry is text');
  if (entry === '*') return { kind: 'all' };
  const cidr = CIDR.exec(entry);
  if (cidr !== null) {
    const bits = Number(cidr[5]);
    if (bits > 32 || cidr.slice(1, 5).some((octet) => Number(octet) > 255)) throw new ValidationError('BAD_BYPASS', `Not a network: ${entry}`);
    return { kind: 'network', network: toNumber(cidr.slice(1, 5)), bits };
  }
  // Everything else is a host with an optional port. It is read the way the host of an address is
  // read, so that an entry and an address that mean the same host are spelled the same.
  const subtree = entry.startsWith('.');
  let url;
  try {
    url = new URL(`http://${subtree ? entry.slice(1) : entry}`);
  } catch {
    throw new ValidationError('BAD_BYPASS', `Not a host: ${entry}`);
  }
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '' || url.username !== '' || url.password !== '' || /[/?#@\\]/.test(entry)) {
    throw new ValidationError('BAD_BYPASS', `Not a host: ${entry}`);
  }
  const explicit = /:\d+$/.test(entry) && !entry.endsWith(']');
  return { kind: 'host', host: url.hostname, subtree, port: explicit ? Number(url.port === '' ? 80 : url.port) : null };
}

function bypassed(url, rule) {
  if (rule.kind === 'all') return true;
  const host = url.hostname.endsWith('.') ? url.hostname.slice(0, -1) : url.hostname;
  if (rule.kind === 'network') {
    const address = DOTTED.exec(host);
    if (address === null) return false;
    if (rule.bits === 0) return true;
    const size = 2 ** (32 - rule.bits);
    return Math.floor(toNumber(address.slice(1)) / size) === Math.floor(rule.network / size);
  }
  if (rule.port !== null && rule.port !== (url.port !== '' ? Number(url.port) : DEFAULT_PORTS[url.protocol])) return false;
  return host === rule.host || (rule.subtree && host.endsWith(`.${rule.host}`));
}

/**
 * The proxy for a request, as an origin ('http://proxy.depot.example:3128'), or null when the request
 * goes out directly: the address is not http, https, ws or wss, the configuration names no proxy for
 * its scheme (ws uses the http proxy, wss the https proxy), or a bypass entry covers it.
 *
 * Throws ValidationError BAD_ADDRESS for the address, BAD_BYPASS for a bypass entry that cannot be
 * read, BAD_PROXY for a configured proxy that is not an http or https address.
 */
export function proxyFor(address, config = {}) {
  const url = parse(address);
  const rules = (config.bypass ?? []).map(bypassRule);
  const kind = PROXIED[url.protocol];
  if (kind === undefined || config[kind] === undefined || config[kind] === null) return null;
  const proxy = parse(config[kind], 'BAD_PROXY');
  if (proxy.protocol !== 'http:' && proxy.protocol !== 'https:') throw new ValidationError('BAD_PROXY', `Not a proxy: ${proxy.href}`);
  if (rules.some((rule) => bypassed(url, rule))) return null;
  return proxy.origin;
}

/** The bypass entries of a configuration that cover an address, as they were written. */
export function bypassEntriesFor(address, config = {}) {
  const url = parse(address);
  const entries = config.bypass ?? [];
  const rules = entries.map(bypassRule);
  return entries.filter((entry, index) => bypassed(url, rules[index]));
}
