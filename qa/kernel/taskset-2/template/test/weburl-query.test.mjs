import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appendParam, countParams, formatQuery, getParam, getParams, hasParam, mergeParams, pageLink, pageLinks, pageOf,
  parseQuery, queryEntries, queryRecord, removeParam, replaceQuery, setParam, signLink, signatureOf, signingText,
  sortParams, withoutTracking,
} from '../src/weburl/index.mjs';

const code = (fn) => {
  try { fn(); } catch (error) { return `${error.name} ${error.code}`; }
  return 'no error';
};

test('parseQuery reads pairs in order', () => {
  assert.deepEqual(parseQuery('carrier=DHL+Express&ref=A%2FB&ref=C&flag'), [['carrier', 'DHL Express'], ['ref', 'A/B'], ['ref', 'C'], ['flag', '']]);
  assert.deepEqual(parseQuery('?a=1'), [['a', '1']]);
  assert.deepEqual(parseQuery(''), []);
  assert.equal(code(() => parseQuery(null)), 'ValidationError BAD_QUERY');
});

test('formatQuery writes pairs and records', () => {
  assert.equal(formatQuery([['carrier', 'DHL Express'], ['ref', 'A/B']]), 'carrier=DHL+Express&ref=A%2FB');
  assert.equal(formatQuery({ page: 2, tag: ['a', 'b'], open: true }), 'page=2&tag=a&tag=b&open=true');
  assert.equal(formatQuery([]), '');
  assert.equal(code(() => formatQuery([['a']])), 'ValidationError BAD_QUERY');
  assert.equal(code(() => formatQuery({ a: {} })), 'ValidationError BAD_QUERY');
});

test('reading the query of an address', () => {
  const address = 'https://depot.example/search?q=blue+crate&dock=7&dock=9';
  assert.deepEqual(queryEntries(address), [['q', 'blue crate'], ['dock', '7'], ['dock', '9']]);
  assert.equal(getParam(address, 'q'), 'blue crate');
  assert.equal(getParam(address, 'missing'), null);
  assert.deepEqual(getParams(address, 'dock'), ['7', '9']);
  assert.equal(hasParam(address, 'dock'), true);
  assert.equal(hasParam(address, 'dock', '8'), false);
  assert.equal(countParams(address), 3);
  assert.deepEqual(queryRecord(address), { q: 'blue crate', dock: ['7', '9'] });
});

test('changing the query of an address', () => {
  const address = 'https://depot.example/search?q=crate&dock=7&dock=9#results';
  assert.equal(setParam(address, 'dock', '8'), 'https://depot.example/search?q=crate&dock=8#results');
  assert.equal(setParam(address, 'sort', 'eta'), 'https://depot.example/search?q=crate&dock=7&dock=9&sort=eta#results');
  assert.equal(appendParam(address, 'dock', '11'), 'https://depot.example/search?q=crate&dock=7&dock=9&dock=11#results');
  assert.equal(removeParam(address, 'dock'), 'https://depot.example/search?q=crate#results');
  assert.equal(removeParam(address, 'dock', '9'), 'https://depot.example/search?q=crate&dock=7#results');
  assert.equal(sortParams('https://depot.example/search?q=crate&dock=7&a=1'), 'https://depot.example/search?a=1&dock=7&q=crate');
  assert.equal(code(() => setParam(address, 'dock', 8)), 'ValidationError BAD_PARAM');
});

test('mergeParams and replaceQuery', () => {
  const address = 'https://depot.example/search?q=crate&dock=7';
  assert.equal(mergeParams(address, { dock: null, q: 'pallet', tag: ['a', 'b'], limit: 20 }), 'https://depot.example/search?q=pallet&tag=a&tag=b&limit=20');
  assert.equal(replaceQuery(address, 'x=1'), 'https://depot.example/search?x=1');
  assert.equal(replaceQuery(address, ''), 'https://depot.example/search');
  assert.equal(replaceQuery(address, { dock: [1, 2] }), 'https://depot.example/search?dock=1&dock=2');
});

test('withoutTracking drops what marketing tools add', () => {
  assert.equal(withoutTracking('https://shop.example/p?id=7&utm_source=mail&utm_medium=x&gclid=abc'), 'https://shop.example/p?id=7');
  assert.equal(withoutTracking('https://shop.example/p?id=7&session=9', ['session']), 'https://shop.example/p?id=7');
  assert.equal(withoutTracking('https://shop.example/p?utm_source=mail'), 'https://shop.example/p');
});

test('page links', () => {
  assert.equal(pageOf('https://depot.example/list'), 1);
  assert.equal(pageOf('https://depot.example/list?page=12'), 12);
  assert.equal(code(() => pageOf('https://depot.example/list?page=0')), 'ValidationError BAD_PAGE');
  assert.equal(pageLink('https://depot.example/list?dock=7', 3, 50), 'https://depot.example/list?dock=7&page=3&size=50');
  assert.equal(pageLink('https://depot.example/list?page=3&dock=7', 1), 'https://depot.example/list?dock=7');
  assert.deepEqual(pageLinks('https://depot.example/list?page=3&size=10', 5), {
    first: 'https://depot.example/list?size=10',
    previous: 'https://depot.example/list?page=2&size=10',
    next: 'https://depot.example/list?page=4&size=10',
    last: 'https://depot.example/list?page=5&size=10',
  });
});

test('signed links', () => {
  const link = 'https://dl.depot.example/labels/77.pdf?expires=1700000000&copy=2&sig=abc';
  assert.equal(signingText(link), 'GET\ndl.depot.example\n/labels/77.pdf\ncopy=2&expires=1700000000');
  assert.equal(signingText('https://DL.depot.example:8443/labels/a%20b.pdf?b=x+y&a=1', 'head'), 'HEAD\ndl.depot.example:8443\n/labels/a%20b.pdf\na=1&b=x+y');
  assert.equal(signLink(link, 'f00d', { expires: 1800000000 }), 'https://dl.depot.example/labels/77.pdf?expires=1800000000&copy=2&sig=f00d');
  assert.deepEqual(signatureOf('https://dl.depot.example/x?sig=a&sigalg=hs256&expires=12&sig=b'), { signature: 'b', algorithm: 'hs256', expires: 12 });
  assert.equal(code(() => signingText('http://dl.depot.example/x')), 'ValidationError NOT_SIGNABLE');
  assert.equal(code(() => signLink(link, '')), 'ValidationError BAD_SIGNATURE');
});
