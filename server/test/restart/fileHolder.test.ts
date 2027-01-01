import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { makeFileHolder } from './fileHolder.ts';

test('a lock that a killed server left behind is taken over, and a fresh one is not', { timeout: 10_000 }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'file-holder-'));
  const lock = join(folder, 'holder.json.lock');
  t.after(async () => {
    rmSync(lock, { recursive: true, force: true }); // so that no step waits on after a failure
    await wait(100);
    rmSync(folder, { recursive: true, force: true });
  });
  const holder = makeFileHolder(folder);

  mkdirSync(lock);
  const longAgo = new Date(Date.now() - 5_000);
  utimesSync(lock, longAgo, longAgo);
  assert.equal(await Promise.race([holder.claim('first'), wait(3_000, 'still waiting')]), true);

  mkdirSync(lock);
  const renewed = holder.renew('first', true);
  assert.equal(await Promise.race([renewed, wait(300, 'still waiting')]), 'still waiting');
  rmdirSync(lock);
  assert.equal(await renewed, 'held');
});
