import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readAttributeWeights, readSecretTitle, SetupError } from '../src/config/env.ts';
import { assertValidAttributes, attributes, timing, withWeights } from '../src/config/game.ts';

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

test('the public file holds only equal placeholder weights, never the real ones', () => {
  // The message must not say which weight differs, because a test's output can be public too.
  assert.ok(new Set(attributes.map(({ weight }) => weight)).size === 1, 'Real weights belong in ATTRIBUTE_WEIGHTS in .env, never in config/game.ts');
});

test('the secret title’s name comes from SECRET_TITLE, and no message repeats it', () => {
  const before = process.env.SECRET_TITLE;
  const readWith = (name: string): string | null => {
    process.env.SECRET_TITLE = name;
    return readSecretTitle();
  };
  try {
    delete process.env.SECRET_TITLE;
    assert.equal(readSecretTitle(), null);
    assert.deepEqual([readWith(''), readWith('  '), readWith(' The Test Crown ')], [null, null, 'The Test Crown']);
    for (const wrong of ['x'.repeat(21), 'final boss']) {
      assert.throws(() => readWith(wrong), (error) => error instanceof SetupError && error.message.startsWith('SECRET_TITLE must ') && !error.message.includes(wrong));
    }
  } finally {
    if (before === undefined) delete process.env.SECRET_TITLE;
    else process.env.SECRET_TITLE = before;
  }
});

test('the weights come from ATTRIBUTE_WEIGHTS, and stay equal without it', () => {
  const before = process.env.ATTRIBUTE_WEIGHTS;
  // Made-up numbers: 1, 2, 3 and so on, and the rest for the last one.
  const made = Object.fromEntries(attributes.map(({ key }, index) => [key, index + 1]));
  const last = attributes.at(-1)!.key;
  made[last] = 100 - attributes.slice(1).reduce((sum, _, index) => sum + index + 1, 0);
  const write = (weights: Record<string, number>) => Object.entries(weights).map(([key, weight]) => `${key} ${weight}`).join(', ');
  try {
    delete process.env.ATTRIBUTE_WEIGHTS;
    assert.equal(readAttributeWeights(), null);
    assert.deepEqual(withWeights(attributes, null), attributes);

    process.env.ATTRIBUTE_WEIGHTS = write(made);
    const weighted = withWeights(attributes, readAttributeWeights());
    assert.deepEqual(weighted.map(({ weight }) => weight), Object.values(made));
    assert.doesNotThrow(() => assertValidAttributes(weighted));
    assert.equal(new Set(attributes.map(({ weight }) => weight)).size, 1, 'the list itself stays as it was');

    const { [last]: _, ...missing } = made;
    const wrong = [write(missing), write({ ...made, [last]: made[last]! + 1 }), write({ ...made, luck: 5 }), `${write(missing)}, ${last} 4.5`, 'equal', `${write(missing)}, speed 41`];
    for (const text of wrong) {
      process.env.ATTRIBUTE_WEIGHTS = text;
      // The message is printed, so it may say what is wrong but never a weight.
      assert.throws(() => readAttributeWeights(), (error) => error instanceof SetupError && !/\d/.test(error.message.replace('add up to 100', '').replace('above 0', '')));
    }
  } finally {
    if (before === undefined) delete process.env.ATTRIBUTE_WEIGHTS;
    else process.env.ATTRIBUTE_WEIGHTS = before;
  }
});
