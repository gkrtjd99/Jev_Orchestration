// Hosts: what kind of host an address has, which hosts are private, host patterns.
//
// All of this works on the host as the parsed address shows it, never on the text as typed.
// 'HTTP://0x7F.1/', 'http://2130706433/' and 'http://127.0.0.1/' are the same host, and the checks
// below have to see it that way.
import { ValidationError } from '../util/errors.mjs';
import { parse, SPECIAL_PROTOCOLS } from './parse.mjs';

const DOTTED = /^\d{1,3}(\.\d{1,3}){3}$/;

function kindOf(url) {
  const host = url.hostname;
  if (host === '') return 'none';
  if (host.startsWith('[')) return 'ipv6';
  if (SPECIAL_PROTOCOLS.includes(url.protocol) && DOTTED.test(host)) return 'ipv4';
  return 'name';
}

/**
 * The kind of host of an address: 'ipv4', 'ipv6', 'name', or 'none' for an address without a host.
 * Only addresses of the web schemes (http, https, ws, wss, ftp, file) have IPv4 hosts; elsewhere
 * a dotted number is a name like any other. Throws ValidationError BAD_ADDRESS.
 */
export function hostKind(address) {
  return kindOf(parse(address));
}

/** '[2001:db8::1]' -> the eight 16-bit pieces as numbers. */
function ipv6Pieces(host) {
  const [head, tail] = host.slice(1, -1).split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  const gap = tail === undefined ? [] : new Array(8 - left.length - right.length).fill('0');
  return [...left, ...gap, ...right].map((piece) => parseInt(piece, 16));
}

function privateV4(a, b) {
  return a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168);
}

function privateV6(pieces) {
  if (pieces.slice(0, 7).every((piece) => piece === 0) && pieces[7] <= 1) return true; // :: and ::1
  if ((pieces[0] & 0xfe00) === 0xfc00) return true; // unique local
  if ((pieces[0] & 0xffc0) === 0xfe80) return true; // link local
  if (pieces.slice(0, 5).every((piece) => piece === 0) && pieces[5] === 0xffff) {
    return privateV4(pieces[6] >> 8, pieces[6] & 0xff); // IPv4-mapped
  }
  return false;
}

const PRIVATE_SUFFIXES = ['.localhost', '.local', '.internal', '.lan'];

function isPrivate(url) {
  const kind = kindOf(url);
  if (kind === 'none') return false;
  if (kind === 'ipv4') {
    const [a, b] = url.hostname.split('.').map(Number);
    return privateV4(a, b);
  }
  if (kind === 'ipv6') return privateV6(ipv6Pieces(url.hostname));
  const name = url.hostname.endsWith('.') ? url.hostname.slice(0, -1) : url.hostname;
  return name === 'localhost' || PRIVATE_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

/**
 * Whether the host of an address is on a private network or on this machine: loopback, link-local
 * and private IPv4 and IPv6 ranges (IPv4-mapped IPv6 addresses included), 'localhost', and names
 * under .localhost, .local, .internal and .lan. An address without a host is not private.
 * Throws ValidationError BAD_ADDRESS.
 */
export function isPrivateHost(address) {
  return isPrivate(parse(address));
}

/**
 * Whether the host of an address matches a pattern from an allow list:
 *
 *   'portal.example'     that host
 *   '*.portal.example'   any host below it, not the host itself
 *   '.portal.example'    the host itself and any host below it
 *
 * Patterns are compared without regard to case, and a trailing dot on the address's host name is
 * ignored. IP addresses only match a pattern that spells them exactly as the parsed address does.
 * Throws ValidationError BAD_ADDRESS, and BAD_PATTERN for a pattern that is not text or is empty.
 */
export function matchesHostPattern(address, pattern) {
  const url = parse(address);
  if (typeof pattern !== 'string' || pattern === '' || pattern === '*.' || pattern === '.') {
    throw new ValidationError('BAD_PATTERN', 'A host pattern is required');
  }
  const wanted = pattern.toLowerCase();
  const host = url.hostname.endsWith('.') ? url.hostname.slice(0, -1) : url.hostname;
  if (host === '') return false;
  if (wanted.startsWith('*.')) return host.endsWith(wanted.slice(1)) && host.length > wanted.length - 1;
  if (wanted.startsWith('.')) return host === wanted.slice(1) || host.endsWith(wanted);
  return host === wanted;
}

/** Used by endpoint.mjs. */
export const hostChecks = { isPrivate, kindOf };
