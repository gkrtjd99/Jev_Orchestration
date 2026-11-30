import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ADDRESS_FIELDS, followRedirects, groupByOrigin, hostKind, isAddress, isPrivateHost, isTrustworthy,
  matchesHostPattern, normalizeAddress, normalizeAll, originOf, parseAddress, resolveAll, resolveReference, sameOrigin,
} from '../src/weburl/index.mjs';

const code = (fn) => {
  try { fn(); } catch (error) { return `${error.name} ${error.code}`; }
  return 'no error';
};

test('parseAddress gives every field of an address as text', () => {
  const parsed = parseAddress('HTTPS://Depot.Example:443/a/../b?x=1#top');
  assert.deepEqual(Object.keys(parsed), [...ADDRESS_FIELDS]);
  assert.deepEqual(parsed, {
    href: 'https://depot.example/b?x=1#top', origin: 'https://depot.example', protocol: 'https:', username: '', password: '',
    host: 'depot.example', hostname: 'depot.example', port: '', pathname: '/b', search: '?x=1', hash: '#top',
  });
  assert.ok(Object.isFrozen(parsed));
});

test('parseAddress keeps a port that is not the default and shows credentials', () => {
  const parsed = parseAddress('http://ops:secret@depot.example:8080/docks');
  assert.equal(parsed.host, 'depot.example:8080');
  assert.equal(parsed.port, '8080');
  assert.equal(parsed.username, 'ops');
  assert.equal(parsed.password, 'secret');
  assert.equal(parsed.origin, 'http://depot.example:8080');
});

test('parseAddress reads a reference against a base', () => {
  assert.equal(parseAddress('labels/7.pdf', 'https://depot.example/shipments/').href, 'https://depot.example/shipments/labels/7.pdf');
  assert.equal(parseAddress('?page=2', 'https://depot.example/shipments?page=1').search, '?page=2');
});

test('parseAddress rejects what is not an address', () => {
  assert.equal(code(() => parseAddress('not an address')), 'ValidationError BAD_ADDRESS');
  assert.equal(code(() => parseAddress('/only/a/path')), 'ValidationError BAD_ADDRESS');
  assert.equal(code(() => parseAddress(42)), 'ValidationError BAD_ADDRESS');
  assert.equal(code(() => parseAddress('x', 'not a base')), 'ValidationError BAD_BASE');
  assert.equal(code(() => parseAddress('http://exa mple.com/', 'https://depot.example/')), 'ValidationError BAD_ADDRESS');
});

test('isAddress never throws', () => {
  assert.equal(isAddress('https://depot.example'), true);
  assert.equal(isAddress('depot.example'), false);
  assert.equal(isAddress('docs/a.pdf', 'https://depot.example/'), true);
  assert.equal(isAddress('docs/a.pdf', 'nowhere'), false);
  assert.equal(isAddress(null), false);
});

test('normalizeAddress spells an address the way it is stored', () => {
  assert.equal(normalizeAddress('HTTP://Depot.Example:80'), 'http://depot.example/');
  assert.equal(normalizeAddress('https://depot.example/a b'), 'https://depot.example/a%20b');
  assert.equal(normalizeAddress('mailto:Ops@Depot.Example'), 'mailto:Ops@Depot.Example');
  assert.deepEqual(normalizeAll(['HTTP://A.example', 'nonsense', 'ftp://files.example:21/x']), {
    addresses: ['http://a.example/', 'ftp://files.example/x'], rejected: [{ index: 1, value: 'nonsense' }],
  });
});

test('resolveReference resolves like a browser', () => {
  const base = 'https://portal.example/shipments/77/view?tab=1#notes';
  assert.equal(resolveReference('../label.pdf?copy=2', base), 'https://portal.example/shipments/label.pdf?copy=2');
  assert.equal(resolveReference('/help', base), 'https://portal.example/help');
  assert.equal(resolveReference('//cdn.example/app.js', base), 'https://cdn.example/app.js');
  assert.equal(resolveReference('#history', base), 'https://portal.example/shipments/77/view?tab=1#history');
  assert.equal(resolveReference('http://other.example', base), 'http://other.example/');
  assert.equal(code(() => resolveReference('x', 'portal.example')), 'ValidationError BAD_BASE');
  assert.equal(code(() => resolveReference('http://', base)), 'ValidationError BAD_REFERENCE');
});

test('resolveAll reports references it cannot resolve by position', () => {
  assert.deepEqual(resolveAll('https://portal.example/a/', ['b', 'https://[', '../c']), [
    { reference: 'b', address: 'https://portal.example/a/b' },
    { reference: 'https://[', address: null },
    { reference: '../c', address: 'https://portal.example/c' },
  ]);
});

test('followRedirects follows a chain of locations', () => {
  const result = followRedirects('https://ops:pw@portal.example/login#form', ['/session', 'https://sso.example/auth?next=portal', 'done']);
  assert.deepEqual(result, {
    address: 'https://sso.example/done#form',
    hops: ['https://ops:pw@portal.example/session#form', 'https://sso.example/auth?next=portal#form', 'https://sso.example/done#form'],
  });
  assert.equal(code(() => followRedirects('https://portal.example/', ['http://portal.example/'])), 'ValidationError INSECURE_REDIRECT');
  assert.equal(followRedirects('https://portal.example/', ['http://portal.example/'], { allowDowngrade: true }).address, 'http://portal.example/');
  assert.equal(code(() => followRedirects('https://portal.example/', ['ftp://portal.example/'])), 'ValidationError BAD_REDIRECT');
  assert.equal(code(() => followRedirects('https://portal.example/', ['a', 'b', 'c'], { maxHops: 2 })), 'ValidationError TOO_MANY_REDIRECTS');
});

test('origins', () => {
  assert.equal(originOf('https://Portal.Example:8443/x?y'), 'https://portal.example:8443');
  assert.equal(originOf('mailto:ops@depot.example'), 'null');
  assert.equal(sameOrigin('https://portal.example/a', 'https://PORTAL.example:443/b'), true);
  assert.equal(sameOrigin('https://portal.example/a', 'http://portal.example/a'), false);
  assert.equal(sameOrigin('mailto:a', 'mailto:a'), false);
  assert.deepEqual(groupByOrigin(['https://a.example/x', 'https://A.example:443/y', 'mailto:ops', 'http://b.example']), {
    origins: { 'https://a.example': ['https://a.example/x', 'https://a.example/y'], 'http://b.example': ['http://b.example/'] },
    other: ['mailto:ops'],
  });
});

test('isTrustworthy accepts encrypted transports and the loopback interface', () => {
  assert.equal(isTrustworthy('https://carrier.example/'), true);
  assert.equal(isTrustworthy('http://carrier.example/'), false);
  assert.equal(isTrustworthy('http://localhost:3000/'), true);
  assert.equal(isTrustworthy('http://127.0.0.1:3000/'), true);
  assert.equal(isTrustworthy('http://[::1]/'), true);
  assert.equal(isTrustworthy('ws://dev.localhost/socket'), true);
  assert.equal(isTrustworthy('nonsense'), false);
});

test('hosts', () => {
  assert.equal(hostKind('https://carrier.example/'), 'name');
  assert.equal(hostKind('https://192.0.2.7/'), 'ipv4');
  assert.equal(hostKind('https://[2001:db8::7]/'), 'ipv6');
  assert.equal(hostKind('mailto:ops@depot.example'), 'none');
  assert.equal(isPrivateHost('https://10.1.2.3/'), true);
  assert.equal(isPrivateHost('https://192.0.2.7/'), false);
  assert.equal(isPrivateHost('https://[fd00::1]/'), true);
  assert.equal(isPrivateHost('https://printer.local/'), true);
  assert.equal(matchesHostPattern('https://api.carrier.example/', '*.carrier.example'), true);
  assert.equal(matchesHostPattern('https://carrier.example/', '*.carrier.example'), false);
  assert.equal(matchesHostPattern('https://carrier.example/', '.Carrier.Example'), true);
  assert.equal(matchesHostPattern('https://notcarrier.example/', '.carrier.example'), false);
  assert.equal(code(() => matchesHostPattern('https://carrier.example/', '')), 'ValidationError BAD_PATTERN');
});
