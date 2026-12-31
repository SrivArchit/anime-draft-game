import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BusyError, createPasswords, isWeakPassword } from '../../src/accounts/passwords.ts';
import { accountSettings } from '../../src/config/game.ts';

test('a password is saved with OWASP’s 32 MB setting and its own salt, and only the right one fits', async () => {
  const { N, r, p } = accountSettings.scrypt;
  assert.deepEqual({ N, r, p }, { N: 32_768, r: 8, p: 3 });
  const passwords = createPasswords();
  const [first, second] = await Promise.all([passwords.hash('seven purple kites'), passwords.hash('seven purple kites')]);
  assert.notEqual(first.salt, second.salt);
  assert.notEqual(first.hash, second.hash);
  assert.deepEqual([first.N, first.r, first.p], [N, r, p]);
  assert.ok(!JSON.stringify(first).includes('purple'));
  assert.equal(await passwords.check('seven purple kites', first), true);
  assert.equal(await passwords.check('seven purple kite', first), false);
});

test('an unknown name takes as long as a wrong password, and never fits', async () => {
  const passwords = createPasswords();
  const saved = await passwords.hash('seven purple kites');
  const time = async (account: typeof saved | null) => {
    const start = performance.now();
    assert.equal(await passwords.check('a wrong password', account), false);
    return performance.now() - start;
  };
  // The quickest of three, because other programs can only make one slower.
  const quickest = async (account: typeof saved | null) => Math.min(await time(account), await time(account), await time(account));
  const [known, unknown] = [await quickest(saved), await quickest(null)];
  assert.ok(unknown > known * 0.6 && unknown < known * 1.7, `known ${known.toFixed()} ms, unknown ${unknown.toFixed()} ms`);
});

test('one is worked out at a time, a few wait, and the rest are told to come back', async () => {
  const passwords = createPasswords({ ...accountSettings, scrypt: { N: 2 ** 14, r: 8, p: 1 }, passwordsWaiting: 3 });
  const tries = await Promise.allSettled(Array.from({ length: 20 }, () => passwords.hash('seven purple kites')));
  assert.equal(tries.filter(({ status }) => status === 'fulfilled').length, 1 + 3);
  for (const result of tries) if (result.status === 'rejected') assert.ok(result.reason instanceof BusyError);
  // The line is empty again, and a failure in it doesn't block it.
  assert.equal(await passwords.check('x', { hash: '', salt: '', N: 3, r: 8, p: 1 }).catch(() => 'failed'), 'failed');
  assert.ok(await passwords.hash('seven purple kites'));
});

test('a full line fits into the 20 seconds that a page waits', () => {
  // Measured on a tenth of a processor core, as on the free host: up to 3 seconds each.
  assert.ok((accountSettings.passwordsAtOnce + accountSettings.passwordsWaiting) * 3 < 20);
  assert.deepEqual([accountSettings.passwordsAtOnce, accountSettings.passwordsWaiting], [1, 4]);
});

test('a flood of password checks doesn’t slow down the game’s own timers', async () => {
  const passwords = createPasswords();
  const flood = Promise.allSettled(Array.from({ length: 200 }, () => passwords.check('guess', null)));
  const gaps: number[] = [];
  let last = performance.now();
  const timer = setInterval(() => {
    gaps.push(performance.now() - last);
    last = performance.now();
  }, 10);
  await flood;
  clearInterval(timer);
  // A turn has 1.5 seconds of hidden extra time. Most ticks must come far sooner than that.
  const usual = gaps.sort((a, b) => a - b)[Math.floor(gaps.length * 0.95)] ?? 0;
  assert.ok(gaps.length > 20 && usual < 150, `95% of the ticks came within ${usual.toFixed()} ms`);
});

test('the passwords everyone tries first are refused', () => {
  for (const weak of ['password', 'Password123!', '12345678', 'aaaaaaaa', 'abababab', 'qwertyuiop', 'Naruto2026', 'iloveyou', 'rin sakura', 'RinSakura99']) {
    assert.equal(isWeakPassword(weak, weak.startsWith('R') ? 'RinSakura' : 'Rin Sakura'), true, weak);
  }
  for (const fine of ['seven purple kites', 'Tr0ub4dor&3x', 'mango-river-42', 'पासवर्डलंबाहै']) assert.equal(isWeakPassword(fine, 'Rin'), false, fine);
});
