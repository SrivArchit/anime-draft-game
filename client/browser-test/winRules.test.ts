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
import { enterName, pick } from './playing.ts';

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
