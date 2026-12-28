// How to win, in real Chrome against the real server. The host chooses Lowest score in the
// lobby and everyone sees what it means. Every turn and the vote say that the lowest score
// wins, the results put it first, and the host can change it back for the rematch. No
// message may hold a rating.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { RoomState } from '@anime-draft/shared';
import type { Page } from 'playwright-core';
import { attributes } from '../../server/src/config/game.ts';
import {
  button,
  checkNoPrivateKeys,
  heading,
  readMessages,
  recordMessages,
  sees,
  startChrome,
  startGameServer,
  startPage,
  voteForOwnTeams,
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

/** The newest room_state that the pages got. */
function lastState(): RoomState {
  const states = readMessages(received).flatMap(({ content }) => content.filter((item): item is RoomState => (item as RoomState)?.roomCode !== undefined));
  const state = states.at(-1);
  assert.ok(state, 'no room_state yet');
  return state;
}

const notice = (page: Page) => page.locator('[data-win-notice]');

test('Lowest score: the lobby, every turn, the vote and the results say so, the lowest score wins, and the rematch can change it', limit, async () => {
  received.length = 0;
  const pages = await openLobby(['Archit', 'Rin']);
  const [archit, rin] = pages as [Page, Page];
  const panel = (page: Page) => page.locator('[data-lobby-panel]');

  // Only the host chooses, and everyone sees what it means.
  assert.equal(await rin.getByRole('radio', { name: 'Lowest score' }).count(), 0);
  for (const page of pages) await sees(panel(page), 'The highest score wins.');
  await archit.getByRole('radio', { name: 'Lowest score' }).click();
  for (const page of pages) await sees(panel(page), 'The worst build wins: the lowest score wins.');
  await sees(panel(rin), /^Lowest score$/);

  await button(archit, 'Start match').click();
  for (const page of pages) await heading(page, 'Draft').waitFor();
  // Every turn says so, on every page, also once the last card is taken.
  for (let picks = 0; picks < attributes.length * 2; picks += 1) {
    for (const page of pages) assert.equal(await notice(page).textContent(), 'Lowest score wins.', `turn ${picks + 1}`);
    await pick(pages);
  }

  for (const page of pages) {
    await heading(page, 'Who do you think won?').waitFor();
    await sees(page, 'Vote for the team you think scored lowest. The scores come next.');
    assert.equal(await notice(page).textContent(), 'Lowest score wins.');
  }
  await voteForOwnTeams(pages);

  // The lowest score comes first and wins, and each page says who won.
  const { results, players } = lastState();
  assert.ok(results);
  const scores = results.ranking.map(({ score }) => score ?? 0);
  assert.deepEqual(scores, [...scores].sort((a, b) => a - b), 'the lowest score first');
  const lowest = Math.min(...scores);
  const winners = results.ranking.filter(({ score }) => score === lowest).map(({ playerId }) => playerId);
  assert.deepEqual([...results.winnerIds].sort(), [...winners].sort());
  const nameOf = (playerId: string) => players.find((player) => player.playerId === playerId)?.username;
  for (const [page, name] of [[archit, 'Archit'], [rin, 'Rin']] as const) {
    const title = winners.length > 1 ? 'It’s a draw' : nameOf(winners[0]!) === name ? 'You win' : `${nameOf(winners[0]!)} wins`;
    await heading(page, `Results: ${title}`).waitFor();
    assert.equal(await notice(page).textContent(), 'Lowest score wins.');
    await sees(page, /Next match: Lowest score, 15-second turns, all anime/);
    await checkLuckOrSkill(page, received);
  }

  // The host changes it back for the next match, and everyone sees it.
  await button(archit, 'Change').click();
  const window = archit.getByRole('dialog', { name: 'Next match' });
  await window.getByRole('radio', { name: 'Highest score' }).click();
  await sees(window, 'The highest score wins.');
  await button(archit, 'Done').click();
  for (const page of pages) await sees(page, /Next match: 15-second turns, all anime/);
  assert.equal(lastState().rematch?.settings.howToWin, 'highest-score');
  assert.equal(lastState().settings.howToWin, 'lowest-score', 'the finished match keeps its own');

  checkNoPrivateKeys(received, 60);
});

/** Plays every pick of the match, checking that each turn says a Clash comes after the last one. */
async function playToTheClash(pages: Page[]): Promise<void> {
  for (let picks = 0; picks < attributes.length * pages.length; picks += 1) {
    if (picks % pages.length === 0) assert.equal(await notice(pages[0]!).textContent(), 'Clash after the last pick.', `turn ${picks + 1}`);
    await pick(pages);
  }
}

const roundLine = (page: Page) => page.getByText(/^Clash · Round \d+ of \d+$/);
const roundOn = async (page: Page) => Number(/Round (\d+)/.exec((await roundLine(page).textContent()) ?? '')?.[1]);

test('Clash with 2 players: the rounds come one at a time, a reload keeps the round, Skip opens the results, and a round’s face can be flagged', limit, async () => {
  received.length = 0;
  const pages = await openLobby(['Archit', 'Rin']);
  const [archit, rin] = pages as [Page, Page];
  const panel = (page: Page) => page.locator('[data-lobby-panel]');
  await archit.getByRole('radio', { name: 'Clash' }).click();
  for (const page of pages) await sees(panel(page), 'After the last pick, the attributes fight one by one. Most rounds won wins.');
  await button(archit, 'Start match').click();
  for (const page of pages) await heading(page, 'Draft').waitFor();
  await playToTheClash(pages);

  // Round 1 shows both characters, then who got the point and how close it was.
  for (const page of pages) {
    await roundLine(page).waitFor();
    assert.equal(await page.locator('[data-fight-card]').count(), 2);
  }
  await archit.locator('[data-label]').waitFor();
  const shown = lastState().clash;
  assert.ok(shown && shown.phase === 'result');
  const label = (await archit.locator('[data-label]').textContent()) ?? '';
  const named = lastState().clash?.label;
  assert.ok(named && label.length > 0);
  assert.equal(lastState().results, null, 'no results during the Clash');

  // A reload comes back to the Clash, at the same round or a later one.
  const before = await roundOn(archit);
  await rin.reload();
  await roundLine(rin).waitFor();
  assert.ok((await roundOn(rin)) >= before);

  // Skip: the first one waits for the other.
  await button(archit, 'Skip to the results').click();
  await sees(rin, '1 of 2 want to skip.');
  await button(rin, 'Skip to the results').click();
  for (const page of pages) await heading(page, /^Results: /).waitFor();

  // Rounds won are the big number, with the score beside it, and the line says how it was won.
  const { results } = lastState();
  assert.ok(results?.rounds);
  assert.equal(results.rounds.length, attributes.length);
  const [first] = results.ranking;
  assert.ok(first && first.roundsWon !== null && first.score !== null);
  const tile = archit.locator('[data-name]').first();
  assert.equal((await tile.locator('[data-rounds]').textContent())?.replace(/ rounds? won,/, ''), String(first.roundsWon));
  await sees(tile.locator('[data-score]'), `${(first.score / 100).toFixed(2)} points`);
  await sees(archit, /rounds to \d+\.|Equal rounds won, so the higher score wins\.|Same rounds won, and the same score\./);

  // The line under the title has both links on a phone.
  await checkLuckOrSkill(archit, received);

  // A phone opens the rounds in a window, in the order they were fought. A face there can be flagged.
  await button(archit, 'See the rounds').click();
  const window = archit.getByRole('dialog', { name: 'The rounds' });
  assert.equal(await window.locator('[data-round]').count(), attributes.length);
  assert.equal(await window.locator('[data-round]').first().getAttribute('data-round'), results.rounds[0]?.attributeKey);
  await window.locator('button[aria-label*="feel wrong"]').first().click();
  const flag = archit.getByRole('dialog', { name: 'Does this feel wrong?' });
  await flag.getByRole('button', { name: 'Should be worse' }).click();
  await flag.waitFor({ state: 'hidden' }); // saved, so it closes
  await button(archit, 'See the rounds').click();
  await sees(window.locator('button[aria-label*="feel wrong"]').first(), '↓');
  checkNoPrivateKeys(received, 60);
});

test('Clash with 4 players: four cards, everyone must skip, and the results rank by rounds won', limit, async () => {
  received.length = 0;
  const pages = await openLobby(['Archit', 'Rin', 'Kabir', 'Mei']);
  const [archit] = pages as [Page, Page, Page, Page];
  await archit.getByRole('radio', { name: 'Clash' }).click();
  await button(archit, 'Start match').click();
  for (const page of pages) await heading(page, 'Draft').waitFor();
  await playToTheClash(pages);

  for (const page of pages) {
    await roundLine(page).waitFor();
    assert.equal(await page.locator('[data-fight-card]').count(), 4);
  }
  for (const page of pages.slice(0, 3)) await button(page, 'Skip to the results').click();
  await sees(pages[3]!, '3 of 4 want to skip.');
  assert.equal(lastState().status, 'clash');
  await button(pages[3]!, 'Skip to the results').click();
  for (const page of pages) await heading(page, /^Results: /).waitFor();

  const { results } = lastState();
  assert.ok(results);
  const standings = results.ranking.map(({ roundsWon, score }) => [roundsWon ?? 0, score ?? 0] as const);
  for (let index = 1; index < standings.length; index += 1) {
    const [rounds, score] = standings[index]!;
    const [aheadRounds, aheadScore] = standings[index - 1]!;
    assert.ok(aheadRounds > rounds || (aheadRounds === rounds && aheadScore >= score), 'most rounds first, then the higher score');
  }
  checkNoPrivateKeys(received, 100);
});
