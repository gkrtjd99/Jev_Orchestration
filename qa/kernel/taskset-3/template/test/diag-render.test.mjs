import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  RENDER_HOOK, optionNames, profile, profileNames, render, renderAs, renderBlock, renderEach, renderLine, renderOptions,
} from '../src/diag/index.mjs';

const code = (fn) => {
  try { fn(); } catch (error) { return `${error.name} ${error.code}`; }
  return 'no error';
};

test('render shows records, lists and primitives', () => {
  assert.equal(render({ dock: 7, pallets: ['P-1', 'P-2'] }), "{ dock: 7, pallets: [ 'P-1', 'P-2' ] }");
  assert.equal(render('cold chain'), "'cold chain'");
  assert.equal(render([1, 2.5, true, null, undefined]), '[ 1, 2.5, true, null, undefined ]');
  assert.equal(render(new Map([['D7', 3]])), "Map(1) { 'D7' => 3 }");
  assert.equal(render({}), '{}');
});

test('render follows its options', () => {
  const stock = { zone: { aisle: { shelf: { bin: 4 } } } };
  assert.equal(render(stock), '{ zone: { aisle: { shelf: [Object] } } }');
  assert.equal(render(stock, { depth: 0 }), '{ zone: [Object] }');
  assert.equal(render(stock, { depth: null }), '{\n  zone: { aisle: { shelf: { bin: 4 } } }\n}');
  assert.equal(render({ b: 1, a: 2 }, { sorted: true }), '{ a: 2, b: 1 }');
  assert.equal(render([1, 2, 3, 4], { maxArrayLength: 2 }), '[ 1, 2, ... 2 more items ]');
  assert.equal(render(1250000, { numericSeparator: true }), '1_250_000');
});

test('renderLine and renderBlock fix the layout', () => {
  const record = { id: 'P-9', tags: ['cold', 'fragile'] };
  assert.equal(renderLine(record), "{ id: 'P-9', tags: [ 'cold', 'fragile' ] }");
  assert.equal(renderBlock(record), "{\n  id: 'P-9',\n  tags: [\n    'cold',\n    'fragile'\n  ]\n}");
  assert.deepEqual(renderEach([1, 'a', [2]]), ['1', "'a'", '[ 2 ]']);
  assert.equal(code(() => renderEach('abc')), 'ValidationError BAD_LIST');
});

test('a value can render itself', () => {
  class Pallet {
    constructor(id, items) { this.id = id; this.items = items; }

    [RENDER_HOOK](depth, options, inner) { return `Pallet ${this.id} ${inner(this.items, options)}`; }
  }
  const pallet = new Pallet('P-9', ['crate', 'drum']);
  assert.equal(render(pallet), "Pallet P-9 [ 'crate', 'drum' ]");
  assert.equal(render({ pallet }), "{ pallet: Pallet P-9 [ 'crate', 'drum' ] }");
  assert.equal(render(pallet, { customInspect: false }), "Pallet { id: 'P-9', items: [ 'crate', 'drum' ] }");
  assert.equal(renderAs('wire', pallet), "Pallet { id: 'P-9', items: [ 'crate', 'drum' ] }");
});

test('options and profiles are checked', () => {
  assert.deepEqual(optionNames(), ['depth', 'compact', 'breakLength', 'sorted', 'showHidden', 'maxArrayLength', 'maxStringLength', 'numericSeparator', 'customInspect']);
  assert.equal(renderOptions().breakLength, 80);
  assert.equal(renderOptions({ depth: null }).depth, null);
  assert.equal(Object.isFrozen(renderOptions()), true);
  assert.equal(code(() => renderOptions({ colour: true })), 'ValidationError BAD_OPTION');
  assert.equal(code(() => renderOptions({ depth: -1 })), 'ValidationError BAD_OPTION');
  assert.equal(code(() => render(1, { breakLength: 0 })), 'ValidationError BAD_OPTION');
  assert.equal(code(() => render(1, [])), 'ValidationError BAD_OPTION');
  assert.deepEqual(profileNames(), ['ticket', 'audit', 'screen', 'dump', 'wire']);
  assert.equal(profile('ticket').sorted, true);
  assert.equal(profile('ticket', { sorted: false }).sorted, false);
  assert.equal(code(() => profile('paper')), 'ValidationError UNKNOWN_PROFILE');
  assert.equal(code(() => renderAs('audit', 1, { depth: 'all' })), 'ValidationError BAD_OPTION');
  assert.equal(renderAs('audit', { a: [1, 2] }), '{ a: [ 1, 2 ] }');
});
