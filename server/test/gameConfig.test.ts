import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertValidAttributes, attributes } from '../src/config/game.ts';

test('the configured attributes are valid', () => {
  assert.doesNotThrow(() => assertValidAttributes(attributes));
});

test('weights that do not add up to 100 are rejected', () => {
  const [first, ...rest] = attributes;
  assert.ok(first);
  assert.throws(() => assertValidAttributes([{ ...first, weight: first.weight + 1 }, ...rest]), /add up to 101/);
});

test('decimal weights are rejected', () => {
  const broken = attributes.map((attribute) => ({ ...attribute, weight: 12.5 }));
  assert.throws(() => assertValidAttributes(broken), /whole number/);
});
