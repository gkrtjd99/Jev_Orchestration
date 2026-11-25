import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  allowEntry, applyChanges, applyRules, bypassEntriesFor, canonicalLink, checkEndpoint, checkEndpoints, coveringEntry,
  dedupeLinks, describeAddress, displayLine, displayParts, documentName, documentPath, effectivePort, feedAddress,
  feedService, isAllowed, isDocumentUnder, mailLink, maskParams, pageBase, pageLinksOf, parseContact, proxyFor,
  redactAddress, requestOptions, requestTarget, returnAddress, sameLink, trackingLink, trackingReference, withReturn,
} from '../src/weburl/index.mjs';

const code = (fn) => {
  try { fn(); } catch (error) { return `${error.name} ${error.code}`; }
  return 'no error';
};

test('checkEndpoint returns the endpoint as it is stored', () => {
  assert.deepEqual(checkEndpoint('HTTPS://Hooks.Carrier.Example:8443/depot/events?tenant=7#x'), {
    address: 'https://hooks.carrier.example:8443/depot/events?tenant=7', host: 'hooks.carrier.example', port: 8443, path: '/depot/events?tenant=7',
  });
  assert.equal(checkEndpoint('https://hooks.carrier.example').port, 443);
  assert.equal(checkEndpoint('http://hooks.carrier.example/in', { allowHttp: true }).port, 80);
});

test('checkEndpoint refuses endpoints in the documented order', () => {
  assert.equal(code(() => checkEndpoint('hooks.carrier.example')), 'ValidationError BAD_ADDRESS');
  assert.equal(code(() => checkEndpoint('http://hooks.carrier.example/')), 'ValidationError ENDPOINT_SCHEME');
  assert.equal(code(() => checkEndpoint('https://ops:pw@hooks.carrier.example/')), 'ValidationError ENDPOINT_CREDENTIALS');
  assert.equal(code(() => checkEndpoint('https://192.168.1.20/')), 'ValidationError ENDPOINT_PRIVATE_HOST');
  assert.equal(code(() => checkEndpoint('https://ops@localhost:9000/')), 'ValidationError ENDPOINT_CREDENTIALS');
  assert.equal(code(() => checkEndpoint('https://hooks.carrier.example:9000/')), 'ValidationError ENDPOINT_PORT');
  assert.equal(checkEndpoint('https://192.168.1.20:9000/', { allowPrivate: true, ports: [9000] }).port, 9000);
  assert.deepEqual(checkEndpoints(['https://a.example/x', 'ftp://a.example/']).map((entry) => entry.ok ? entry.endpoint.address : entry.code), ['https://a.example/x', 'ENDPOINT_SCHEME']);
  assert.equal(effectivePort('wss://feeds.example/'), 443);
  assert.equal(effectivePort('mailto:ops'), null);
});

test('canonicalLink gives one spelling per link', () => {
  assert.equal(canonicalLink('HTTP://Shop.Example./p/?utm_source=mail&b=2&a=1#reviews', { forceHttps: true, trimSlash: true }), 'https://shop.example/p?a=1&b=2');
  assert.equal(canonicalLink('https://ops:pw@shop.example/p?b=2&a=1'), 'https://shop.example/p?a=1&b=2');
  assert.equal(code(() => canonicalLink('ftp://shop.example/')), 'ValidationError NOT_A_WEB_LINK');
  assert.equal(sameLink('https://shop.example/p?a=1&b=2', 'https://SHOP.example/p?b=2&a=1#x'), true);
  assert.equal(sameLink('https://shop.example/p', 'mailto:shop'), false);
  assert.deepEqual(dedupeLinks(['https://shop.example/p?a=1', 'nonsense', 'https://shop.example/p?a=1&fbclid=x', 'https://shop.example/q']), ['https://shop.example/p?a=1', 'https://shop.example/q']);
});

test('applyChanges changes fields of an address', () => {
  assert.equal(applyChanges('https://portal.example/v1/track?id=7', { host: 'edge.example:8443', pathname: '/v2/track' }), 'https://edge.example:8443/v2/track?id=7');
  assert.equal(applyChanges('http://portal.example/x', { protocol: 'https', port: '444', hash: 'top' }), 'https://portal.example:444/x#top');
  assert.equal(applyChanges('https://portal.example/x?a=1#f', { search: '', hash: '' }), 'https://portal.example/x');
  assert.equal(applyChanges('file:///srv/docs/a.pdf', { port: '8080' }), 'file:///srv/docs/a.pdf');
  assert.equal(code(() => applyChanges('https://portal.example/', { origin: 'https://x.example' })), 'ValidationError BAD_CHANGE');
  assert.equal(code(() => applyChanges('https://portal.example/', { port: 8080 })), 'ValidationError BAD_CHANGE');
});

test('applyRules runs an address through the rule set', () => {
  const rules = [
    { name: 'edge', when: { host: '.portal.example' }, set: { hostname: 'edge.example' } },
    { name: 'v2', when: { pathPrefix: '/v1/' }, set: { pathname: '/v2/track' }, stop: true },
    { name: 'never', set: { hash: 'x' } },
  ];
  assert.deepEqual(applyRules('https://api.portal.example/v1/track?id=7', rules), { address: 'https://edge.example/v2/track?id=7', applied: ['edge', 'v2'] });
  assert.deepEqual(applyRules('https://other.example/', rules), { address: 'https://other.example/#x', applied: ['never'] });
  assert.equal(code(() => applyRules('https://other.example/', [{ set: {} }])), 'ValidationError BAD_RULE');
});

test('document links', () => {
  assert.equal(documentPath('file:///srv/docs/2024/way%20bill.pdf'), '/srv/docs/2024/way bill.pdf');
  assert.equal(documentName('file:///srv/docs/2024/way%20bill.pdf'), 'way bill.pdf');
  assert.equal(code(() => documentPath('https://depot.example/a.pdf')), 'ValidationError NOT_A_FILE_LINK');
  assert.equal(code(() => documentPath('file://nas.example/docs/a.pdf')), 'ValidationError REMOTE_FILE_LINK');
  assert.equal(code(() => documentPath('file:///srv/docs/a%2Fb.pdf')), 'ValidationError BAD_FILE_PATH');
  assert.equal(isDocumentUnder('file:///srv/docs/2024/a.pdf', '/srv/docs/'), true);
  assert.equal(isDocumentUnder('file:///srv/docs/../keys/a.pem', '/srv/docs'), false);
  assert.equal(isDocumentUnder('https://depot.example/srv/docs/a.pdf', '/srv/docs'), false);
});

test('request options for the carrier client', () => {
  assert.deepEqual(requestOptions('https://api:s3cret@carrier.example/v2/rates?zone=EU#top'), {
    protocol: 'https:', hostname: 'carrier.example', port: 443, path: '/v2/rates?zone=EU', auth: 'api:s3cret', headers: { host: 'carrier.example' },
  });
  assert.deepEqual(requestOptions('http://[2001:db8::7]:8080/'), { protocol: 'http:', hostname: '2001:db8::7', port: 8080, path: '/', headers: { host: '[2001:db8::7]:8080' } });
  assert.deepEqual(requestTarget('https://carrier.example:8443/v2/rates?zone=EU#top'), { authority: 'carrier.example:8443', target: '/v2/rates?zone=EU' });
  assert.equal(code(() => requestOptions('ftp://carrier.example/')), 'ValidationError NOT_A_WEB_LINK');
});

test('addresses for the log', () => {
  assert.equal(redactAddress('https://api:s3cret@carrier.example/v2/rates?token=abc#top'), 'https://carrier.example/v2/rates');
  assert.equal(redactAddress('https://api:s3cret@carrier.example/v2/rates?zone=EU#top', { keepQuery: true }), 'https://carrier.example/v2/rates?zone=EU');
  assert.equal(maskParams('https://carrier.example/rates?zone=EU&token=abc', ['token', 'key']), 'https://carrier.example/rates?zone=EU&token=***');
  assert.equal(describeAddress('https://carrier.example:8443/v2/rates?zone=EU'), 'https carrier.example:8443 /v2/rates');
});

test('contact links', () => {
  assert.deepEqual(parseContact('mailto:Ops@Carrier.Example,night@carrier.example?subject=Dock+7&cc=lead@carrier.example'), {
    kind: 'mail', recipients: ['Ops@Carrier.Example', 'night@carrier.example'], subject: 'Dock 7', cc: ['lead@carrier.example'], body: null,
  });
  assert.deepEqual(parseContact('tel:+82-51-555-0100;ext=12'), { kind: 'phone', number: '+82515550100', extension: '12' });
  assert.equal(code(() => parseContact('https://carrier.example/contact')), 'ValidationError NOT_A_CONTACT');
  assert.equal(code(() => parseContact('mailto:')), 'ValidationError BAD_CONTACT');
  assert.equal(mailLink(['ops@carrier.example', ' night@carrier.example '], { subject: 'Dock 7' }), 'mailto:ops@carrier.example,night@carrier.example?subject=Dock+7');
});

test('tracking links', () => {
  const portal = 'https://track.carrier.example/parcels?src=depot';
  assert.equal(trackingLink(portal, 'JD 0146/22', { language: 'en' }), 'https://track.carrier.example/parcels/JD%200146/22?src=depot&lang=en');
  assert.equal(trackingLink(`${portal}#old`, 'X1', { anchor: 'status' }), 'https://track.carrier.example/parcels/X1?src=depot#status');
  assert.equal(trackingReference('https://track.carrier.example/parcels/JD%200146/22?lang=en', portal), 'JD 0146/22');
  assert.equal(trackingReference('https://other.example/parcels/X1', portal), null);
  assert.equal(code(() => trackingLink(portal, '')), 'ValidationError BAD_REFERENCE');
  assert.equal(code(() => trackingLink('ftp://track.carrier.example/', 'X1')), 'ValidationError NOT_A_WEB_LINK');
});

test('the allow list of the carrier client', () => {
  assert.deepEqual(allowEntry('HTTPS://API.Carrier.Example:443/v2'), { origin: 'https://api.carrier.example', path: '/v2/' });
  const entries = ['https://api.carrier.example/v2', 'https://files.carrier.example/'];
  assert.equal(isAllowed('https://api.carrier.example/v2/rates?zone=EU', entries), true);
  assert.equal(isAllowed('https://api.carrier.example/v20/rates', entries), false);
  assert.equal(isAllowed('https://api.carrier.example/v2/../admin', entries), false);
  assert.equal(isAllowed('https://ops:pw@files.carrier.example/x', entries), false);
  assert.equal(coveringEntry('https://files.carrier.example/labels/7.pdf', entries), 'https://files.carrier.example/');
  assert.equal(code(() => isAllowed('https://api.carrier.example/', ['https://api.carrier.example/?x'])), 'ValidationError BAD_ALLOW_ENTRY');
});

test('addresses for people', () => {
  const address = 'https://www.carrier.example:8443/track/JD%200146/?lang=en&ref#status';
  assert.deepEqual(displayParts(address), { host: 'carrier.example:8443', segments: ['track', 'JD 0146'], parameters: ['lang', 'ref'], fragment: 'status' });
  assert.equal(displayLine(address), 'carrier.example:8443 > track > JD 0146 ?lang&ref');
  assert.equal(displayLine(address, 12), 'carrier.exa…');
  assert.equal(code(() => displayParts('mailto:ops@carrier.example')), 'ValidationError NO_DISPLAY_FORM');
});

test('links on portal pages', () => {
  const markup = '<p><a href="label.pdf">Label</a> <a class="x" href=\'/help#top\'>Help</a> <a href="mailto:ops@portal.example">Mail</a> <a href="label.pdf#page=2">Page 2</a></p>';
  assert.deepEqual(pageLinksOf('https://portal.example/shipments/77/', markup), [
    'https://portal.example/shipments/77/label.pdf', 'https://portal.example/help#top', 'https://portal.example/shipments/77/label.pdf#page=2',
  ]);
  assert.deepEqual(pageLinksOf('https://portal.example/shipments/77/', markup, { fragments: false }), [
    'https://portal.example/shipments/77/label.pdf', 'https://portal.example/help',
  ]);
  assert.equal(pageBase('https://portal.example/a/b', '<head><base href="../c/"></head>'), 'https://portal.example/c/');
  assert.deepEqual(pageLinksOf('https://portal.example/a/b', '<base href="https://cdn.example/x/"><a href="y?a=1&amp;b=2">y</a>'), ['https://cdn.example/x/y?a=1&b=2']);
});

test('feed addresses', () => {
  assert.equal(feedAddress('https://api.carrier.example/v2?key=abc#docs', 'shipments', { since: 1700000000, topics: ['eta', 'customs'] }),
    'wss://api.carrier.example/v2/feeds/shipments?since=1700000000&topic=eta&topic=customs');
  assert.equal(feedAddress('http://ops:pw@api.carrier.example:8080/', 'docks'), 'ws://api.carrier.example:8080/feeds/docks');
  assert.deepEqual(feedService('wss://api.carrier.example/v2/feeds/shipments?since=1700000000'), {
    service: 'https://api.carrier.example/v2/', channel: 'shipments', since: 1700000000, topics: [],
  });
  assert.equal(code(() => feedAddress('ftp://api.carrier.example/', 'docks')), 'ValidationError NOT_A_FEED_SERVICE');
  assert.equal(code(() => feedAddress('https://api.carrier.example/', 'Docks')), 'ValidationError BAD_CHANNEL');
  assert.equal(code(() => feedService('https://api.carrier.example/v2/feeds/shipments')), 'ValidationError NOT_A_FEED');
});

test('the proxy of an outbound request', () => {
  const config = {
    http: 'http://proxy.depot.example:3128', https: 'http://proxy.depot.example:3129',
    bypass: ['localhost', '.depot.example', '10.0.0.0/8', '[::1]', 'carrier.example:8443'],
  };
  assert.equal(proxyFor('https://carrier.example/rates', config), 'http://proxy.depot.example:3129');
  assert.equal(proxyFor('ws://feeds.carrier.example/s', config), 'http://proxy.depot.example:3128');
  assert.equal(proxyFor('https://carrier.example:8443/rates', config), null);
  assert.equal(proxyFor('http://wms.depot.example/stock', config), null);
  assert.equal(proxyFor('http://10.20.30.40:8080/', config), null);
  assert.equal(proxyFor('http://[::1]:3000/', config), null);
  assert.equal(proxyFor('ftp://files.carrier.example/', config), null);
  assert.deepEqual(bypassEntriesFor('http://depot.example/', config), ['.depot.example']);
  assert.equal(code(() => proxyFor('https://carrier.example/', { https: 'http://p.example', bypass: ['not a host'] })), 'ValidationError BAD_BYPASS');
  assert.equal(code(() => proxyFor('https://carrier.example/', { https: 'socks://p.example' })), 'ValidationError BAD_PROXY');
});

test('return addresses stay on the site', () => {
  assert.equal(returnAddress('https://portal.example/login?return=%2Fshipments%2F77%3Ftab%3D2'), 'https://portal.example/shipments/77?tab=2');
  assert.equal(returnAddress('https://portal.example/login'), null);
  assert.equal(returnAddress('https://portal.example/a/login?next=done', { param: 'next' }), 'https://portal.example/a/done');
  assert.equal(code(() => returnAddress('https://portal.example/login?return=https%3A%2F%2Fevil.example%2F')), 'ValidationError FOREIGN_RETURN');
  assert.equal(code(() => returnAddress('https://portal.example/login?return=%2F%2Fevil.example')), 'ValidationError FOREIGN_RETURN');
  assert.equal(withReturn('https://portal.example/login', 'https://portal.example/shipments/77?tab=2'), 'https://portal.example/login?return=%2Fshipments%2F77%3Ftab%3D2');
  assert.equal(code(() => withReturn('https://portal.example/login', 'https://evil.example/')), 'ValidationError FOREIGN_RETURN');
});
