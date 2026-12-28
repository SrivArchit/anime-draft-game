// A Team duel in real Chrome, against the real server: four tabs, the mode list, a swap
// of teams in the lobby, 20 turns in team order, who placed each card, the results with
// no vote, a swap of teams there, a rematch with the new teams, and a Normal rematch once
// a player has left. No message may hold a rating.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { Page } from 'playwright-core';
import { attributes } from '../../server/src/config/game.ts';
import {
  button,
  checkNoPrivateKeys,
  heading,
  noSidewaysScroll,
  readMessages,
  recordMessages,
  resize,
  sees,
  startChrome,
  startGameServer,
  startPage,
  until,
} from './browser.ts';
import { checkLuckOrSkill, enterName, pick } from './playing.ts';

const game = await startGameServer();
const gamePort = await game.start();
const pagePort = await startPage(gamePort);
const { openWindow, problems } = await startChrome();
const home = `http://localhost:${pagePort}`;
const limit = { timeout: 240_000 };

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

/** Every message the pages get from the server. */
const received: string[] = [];

/** One tab per player in one window. The first creates the room, and the others open its invite link. */
async function openLobby(names: string[]): Promise<Page[]> {
  const window = await openWindow();
  const pages: Page[] = [];
  for (const name of names) {
    const page = await window.newPage();
    recordMessages(page, received);
    const [host] = pages;
    await page.goto(host ? host.url() : home);
    await enterName(page, name);
    await button(page, host ? 'Join room' : 'Create room').click();
    await heading(page, 'Lobby').waitFor();
    if (host) await sees(host, `${name} joined.`);
    pages.push(page);
  }
  return pages;
}

/** The names in a team's seats, in their order of play. */
const teamOn = (page: Page, team: 1 | 2): Promise<string[]> =>
  page
    .getByRole('region', { name: new RegExp(`^Team ${team}`) })
    .getByRole('listitem')
    .evaluateAll((seats) => seats.map((seat) => seat.querySelector('p')?.textContent ?? ''));

async function seesTeams(pages: Page[], first: string[], second: string[]): Promise<void> {
  for (const page of pages) {
    await until(`Team 1 is ${first.join(' & ')}`, async () => (await teamOn(page, 1)).join() === first.join());
    await until(`Team 2 is ${second.join(' & ')}`, async () => (await teamOn(page, 2)).join() === second.join());
  }
}

test('four players: Team duel, a swap of teams, 20 turns in team order, the results with no vote, a swap there, and two rematches', limit, async () => {
  received.length = 0;
  const pages = await openLobby(['Archit', 'Rin', 'Kabir', 'Mei']);
  const [archit, rin, kabir, mei] = pages as [Page, Page, Page, Page];

  // Only the host chooses the mode, and everyone sees what it means.
  assert.equal(await rin.getByRole('radio', { name: 'Team duel' }).count(), 0);
  await archit.getByRole('radio', { name: 'Team duel' }).click();
  for (const page of pages) await sees(page, '2 against 2. Each team builds one character, and teammates take turns.');
  await seesTeams(pages, ['Archit', 'Rin'], ['Kabir', 'Mei']);
  assert.equal(await archit.getByRole('radio', { name: '3' }).count(), 0, 'a Team duel always has 4 seats');

  // Team 2 is full, so Rin waits, and swaps places with Kabir when he asks too.
  await button(rin, 'Switch to Team 2').click();
  for (const page of pages) await sees(page, 'Wants to switch');
  await button(rin, 'Stay in Team 1').waitFor();
  await button(kabir, 'Switch to Team 1').click();
  await seesTeams(pages, ['Archit', 'Kabir'], ['Rin', 'Mei']);
  assert.equal(await archit.getByText('Wants to switch').count(), 0);

  await button(archit, 'Start match').click();
  for (const page of pages) await heading(page, 'Draft').waitFor();
  await sees(archit, 'Your team · Archit & Kabir');
  await sees(archit.getByRole('region', { name: 'The other team' }), 'Team 2 · Rin & Mei');
  await sees(mei.getByRole('region', { name: 'The other team' }), 'Team 1 · Archit & Kabir');

  // Kabir suggests a slot to Archit, his teammate. Everyone sees it, and Kabir can take it back.
  const tip = attributes[1]?.name ?? '';
  const turnOf = (page: Page) => page.getByRole('region', { name: 'Turn', exact: true });
  await sees(turnOf(kabir), 'Tap a free slot to suggest it to Archit.');
  assert.equal(await button(rin, `Suggest ${tip}`).count(), 0, 'only a teammate can suggest');
  await button(kabir, `Suggest ${tip}`).click();
  await sees(archit, 'Kabir suggests this.');
  await sees(turnOf(archit), `Kabir suggests ${tip}.`);
  await sees(turnOf(rin), `Kabir suggests ${tip}.`);
  await sees(rin.getByRole('region', { name: 'The other team' }).getByRole('listitem').filter({ hasText: 'suggested by Kabir' }), `${tip}: empty, suggested by Kabir`);
  assert.equal(await button(kabir, `Suggest ${tip}`).getAttribute('aria-pressed'), 'true');
  await button(kabir, `Suggest ${tip}`).click();
  await until('the suggestion is taken back', async () => (await archit.getByText('Kabir suggests this.').count()) === 0);
  await button(kabir, `Suggest ${tip}`).click();
  await sees(archit, 'Kabir suggests this.');

  // Team 1's first player, Team 2's first, Team 1's second, Team 2's second.
  const order: string[] = [];
  const names = ['Archit', 'Rin', 'Kabir', 'Mei'];
  for (let turn = 0; turn < 2 * attributes.length; turn += 1) {
    const active = await pick(pages);
    order.push(names[pages.indexOf(active)] ?? '');
    if (turn === 0) {
      // Kabir sees Archit's card in their own team's slots, with who placed it.
      const build = kabir.getByRole('region', { name: 'Your team’s build' });
      await build.getByRole('listitem').filter({ hasText: 'placed by Archit' }).waitFor();
    }
    if (turn === 1) {
      // On a phone, the draft still fits.
      await resize(mei, 390, 664);
      // Rin's card flies from where it stood in the larger window. Measure once it has landed.
      await mei.locator('[data-flight]').waitFor({ state: 'detached' });
      await noSidewaysScroll(mei);
      const [height, room] = await mei.evaluate(() => [document.documentElement.scrollHeight, innerHeight]);
      assert.ok((height ?? 0) <= (room ?? 0), `the draft scrolls by ${(height ?? 0) - (room ?? 0)}px on a phone`);
      await resize(mei, 1280, 800);
    }
  }
  assert.deepEqual(order, Array.from(order, (_, turn) => names[turn % 4]));

  // No vote: the results come straight after the last card, and teammates see the same.
  const titles = await Promise.all(pages.map(async (page) => ((await heading(page, /wins|draw/).textContent()) ?? '').replace('Results: ', '')));
  const [architSees, rinSees, kabirSees, meiSees] = titles;
  assert.equal(kabirSees, architSees, 'teammates see the same result');
  assert.equal(meiSees, rinSees, 'teammates see the same result');
  if (architSees === 'It’s a draw') assert.equal(rinSees, 'It’s a draw');
  else if (architSees === 'Your team wins') assert.equal(rinSees, 'Team 1 wins');
  else assert.deepEqual([architSees, rinSees], ['Team 2 wins', 'Your team wins']);
  await archit.locator('button[data-name="Your team"]').waitFor();
  await archit.locator('button[data-name="Team 2"]').waitFor();
  const states = readMessages(received).flatMap(({ content }) => content) as { status?: string }[];
  assert.ok(!states.some((state) => state?.status === 'voting'), 'a Team duel has no vote');
  await checkLuckOrSkill(archit, received);

  // On the results page everyone sees the next match's teams. Kabir waits to switch, and swaps
  // with Rin when she asks too. The results keep the teams that played.
  const rematchOf = (page: Page) => page.getByRole('region', { name: 'Rematch' });
  await sees(rematchOf(archit), 'Team 1: You & Kabir · Team 2: Rin & Mei');
  await button(kabir, 'Switch to Team 2').click();
  await sees(rematchOf(archit), 'Kabir wants to switch to Team 2.');
  await sees(rematchOf(kabir), 'Waiting for someone in Team 2 to switch with you.');
  await button(kabir, 'Stay in Team 1').waitFor();
  await button(rin, 'Switch to Team 1').click();
  await sees(rematchOf(archit), 'Team 1: You & Rin · Team 2: Kabir & Mei');
  await sees(rematchOf(mei), 'Team 1: Archit & Rin · Team 2: Kabir & You');
  await sees(archit.locator('button[data-name="Your team"]'), 'Archit & Kabir');

  // A rematch needs all 4. It has the new teams, and Team 1 starts again.
  for (const page of [archit, rin, kabir]) await button(page, 'Play again').click();
  await sees(archit, /Waiting for one more player\./);
  assert.equal(await button(archit, 'Start rematch').count(), 0);
  await button(mei, 'Play again').click();
  await button(archit, 'Start rematch').click();
  for (const page of pages) await heading(page, 'Draft').waitFor();
  await heading(archit, 'Your turn').waitFor();
  await sees(archit, 'Your team · Archit & Rin');
  await sees(archit.getByRole('region', { name: 'The other team' }), 'Team 2 · Kabir & Mei');

  // Mei leaves at once, so Kabir plays all of Team 2's turns. With 3 left, a Team duel can't
  // follow, so the host makes the next match Normal.
  await button(mei, 'Leave match').click();
  await button(mei, 'Leave').click();
  await heading(mei, 'Anime Attribute Draft').waitFor();
  const three = [archit, rin, kabir];
  for (let turn = 0; turn < 2 * attributes.length; turn += 1) await pick(three);
  await sees(rematchOf(archit), 'A Team duel rematch needs all 4 players. You can change it to Normal.');
  await sees(rematchOf(rin), 'A Team duel rematch needs all 4 players.');
  assert.equal(await button(rin, 'Play again').count(), 0);
  await button(archit, 'Change').click();
  await archit.getByRole('dialog').getByRole('radio', { name: 'Normal' }).click();
  await sees(rematchOf(rin), /Next match: Normal, /);
  await button(archit, 'Done').click();
  for (const page of three) await button(page, 'Play again').click();
  await button(archit, 'Start rematch').click();
  for (const page of three) await heading(page, 'Draft').waitFor();
  assert.equal(await archit.getByText(/Your team ·/).count(), 0, 'a Normal match has no teams');

  checkNoPrivateKeys(received);
  await archit.context().close();
});
