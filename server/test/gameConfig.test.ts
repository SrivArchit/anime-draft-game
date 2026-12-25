import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertValidAttributes, attributes, timing } from '../src/config/game.ts';

test("a turn's hidden extra time is 1.5 seconds", () => {
  // Only the browser tests' own game server adds 10 minutes to it, in its own process.
  assert.equal(timing.turnBufferMs, 1_500);
});

test('the configured attributes are valid', () => {
  assert.doesNotThrow(() => assertValidAttributes(attributes));
});

test('every attribute has its own kanji, and a description that fits on a small card', () => {
  for (const { name, kanji, description } of attributes) {
    assert.match(kanji, /^\p{Script=Han}$/u, name);
    assert.ok(description.length <= 25, `${name}: ${description}`);
  }
  assert.equal(new Set(attributes.map(({ kanji }) => kanji)).size, attributes.length);
});

test('every attribute has its own short label of 2 or 3 capitals, for the vote on a phone', () => {
  for (const { name, short } of attributes) assert.match(short, /^[A-Z]{2,3}$/, name);
  assert.equal(new Set(attributes.map(({ short }) => short)).size, attributes.length);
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
