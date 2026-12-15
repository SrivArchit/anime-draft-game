import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose, { model, Schema } from 'mongoose';
import { errorText } from '../src/errorText.ts';
import { connectDatabase } from '../src/persistence/database.ts';

const { MongoServerError, ObjectId } = mongoose.mongo;

test('a Mongoose error is logged without the rating it quotes', async () => {
  const Sample = model('Sample', new Schema({ ratings: { type: Map, of: { type: Number, max: 100 } }, count: Number }));
  const error = await new Sample({ ratings: { speed: 918_273 }, count: 'private' }).validate().catch((reason: unknown) => reason);
  assert.ok(error instanceof mongoose.Error.ValidationError);
  assert.match(error.message, /918273/, 'it must really quote the rating, or this test proves nothing');
  assert.match(error.message, /private/);
  assert.equal(errorText(error), 'ValidationError');
  for (const part of Object.values(error.errors)) assert.match(errorText(part), /^(ValidatorError|CastError)$/);
});

test('a MongoDB error is logged as its name and code', () => {
  const error = new MongoServerError({ message: 'E11000 duplicate key: { tokenHash: "private" }', code: 11000 });
  assert.equal(errorText(error), 'MongoServerError (code 11000)');
  assert.throws(() => new ObjectId('private'), (reason) => errorText(reason) === 'BSONError');
});

test('a failed connection does not repeat what MongoDB said', async () => {
  // The port is impossible, so this fails at once and never uses the network.
  await assert.rejects(connectDatabase('mongodb://user:private@localhost:99999/test'), (error: Error) => {
    assert.match(error.message, /^Could not connect to MongoDB: MongoRuntimeError\n/);
    assert.doesNotMatch(error.message, /private|99999/);
    return true;
  });
});

test('any other error keeps its text and where it happened', () => {
  const text = errorText(new TypeError('turn is null'));
  assert.match(text, /^TypeError: turn is null\n/);
  assert.match(text, /errorText\.test\.ts/);
  assert.equal(errorText('private'), 'Something that is not an Error was thrown.');
});
