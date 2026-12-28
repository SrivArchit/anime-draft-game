// Bid war in real Chrome, against the real server. 1 against 1 between a laptop and a
// phone: the lobby, secret bids, a refresh in the middle of the bidding, both bids shown
// together, taking a card, placing both, a side without coins, the last cards, and the
// results with their flags. 2 against 2: suggestions that only the own team sees, and a
// forfeit. The face-down card turning over and both cards flying, and neither with reduced
// motion. No message may hold a rating, a bid before both are locked in, or anything about
// a face-down character before it turns over.

import type { RoomState, SideState } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { Page } from 'playwright-core';
import { attributes } from '../../server/src/config/game.ts';
import { button, checkNoPrivateKeys, countPicks, heading, noSidewaysScroll, pickSection, readFlights, readMessages, recordMessages, resize, sees, setting, startChrome, startGameServer, startPage, until, waitForPicks, watchFlights } from './browser.ts';
import { checkLuckOrSkill, enterName } from './playing.ts';

const game = await startGameServer();
const gamePort = await game.start();
const home = `http://localhost:${await startPage(gamePort)}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 300_000 };
const rounds = attributes.length;
const leftoverHint = 'Leftover coins are worth nothing.';

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

/** One tab per player in one window, each with a list of the messages it got. */
async function openLobby(names: string[], { isWatched = false, still = [] as string[] } = {}): Promise<{ pages: Page[]; received: string[][] }> {
  const window = await openWindow();
  if (isWatched) await window.addInitScript(watchFlights);
  const pages: Page[] = [];
  const received: string[][] = [];
  for (const name of names) {
    const page = await window.newPage();
    if (still.includes(name)) await page.emulateMedia({ reducedMotion: 'reduce' });
    const messages: string[] = [];
    recordMessages(page, messages);
    const [host] = pages;
    await page.goto(host ? host.url() : home);
    await enterName(page, name);
    await button(page, host ? 'Join room' : 'Create room').click();
    await heading(page, 'Lobby').waitFor();
    if (host) await sees(host, `${name} joined.`);
    pages.push(page);
    received.push(messages);
  }
  return { pages, received };
}

const bidsOf = (page: Page) => page.getByRole('region', { name: 'Bids', exact: true });
const cardsOf = (page: Page) => page.getByRole('region', { name: 'The two cards' });
const coinsOf = (page: Page, name: string) => bidsOf(page).getByRole('group', { name: name === 'You' ? 'Your coins' : `${name}’s coins` });
const slider = (page: Page) => page.getByRole('slider', { name: 'Your bid' });
const pictures = (page: Page, card: string) => page.locator(`[data-round-card="${card}"] img`).count();

/** Sets the slider and locks it in. */
async function bid(page: Page, amount: number): Promise<void> {
  await slider(page).fill(String(amount));
  await button(page, `Lock in ${amount}`).click();
}

/** The side that picks first takes one of the cards. */
async function take(page: Page, card: 'open' | 'face-down'): Promise<void> {
  const cards = cardsOf(page).getByRole('button', { name: /^Take / });
  await cards.nth(card === 'open' ? 0 : 1).click();
}

/** Places the card in the last free slot. */
async function place(page: Page): Promise<void> {
  await page.bringToFront();
  await pickSection(page).getByRole('button').last().click();
}

const statesIn = (messages: string[]) =>
  readMessages(messages)
    .flatMap(({ content }) => content)
    .map((item) => (item as { data?: { state?: unknown } })?.data?.state ?? item)
    .filter((item): item is RoomState => typeof item === 'object' && item !== null && 'players' in item && 'version' in item);
const sidesIn = (messages: string[]) =>
  readMessages(messages)
    .flatMap(({ content }) => content)
    .filter((item): item is SideState => typeof item === 'object' && item !== null && 'stepId' in item && 'bid' in item);

/**
 * Reads everything one player got, in order. No face-down character is named in any message
 * before the state that turns it over, and no bid shows while the bidding goes on.
 */
function checkSecrets(messages: string[]): void {
  const turnedOver = new Map<string, { id: string; name: string }>();
  for (const { round, matchNumber } of statesIn(messages)) {
    const character = round?.faceDown.character;
    if (round && character) turnedOver.set(`${matchNumber} ${round.number}`, { id: character.characterId, name: character.name });
  }
  assert.ok(turnedOver.size > 0, 'no card turned over');
  for (const [key, { id, name }] of turnedOver) {
    const reveal = messages.findIndex((message) => statesIn([message]).some(({ round, matchNumber }) => `${matchNumber} ${round?.number}` === key && round?.faceDown.character));
    for (const message of messages.slice(0, reveal)) {
      // The names end in a number, so the quote after it keeps "Chopper 1" apart from "Chopper 12".
      assert.ok(!message.includes(`"${id}"`) && !message.includes(`${name}"`), `LEAK CHECK: ${id} before it turned over`);
    }
  }
  for (const { round } of statesIn(messages)) {
    if (round?.step === 'bid') assert.ok(round.sides.every((side) => side.bid === null), 'LEAK CHECK: a bid while the bidding goes on');
    if (round && round.step !== 'place') assert.equal(round.faceDown.character, null);
  }
}

test('1 against 1 on a laptop and a phone: secret bids, a refresh while bidding, a side without coins, the last cards and the results', limit, async () => {
  const { pages, received } = await openLobby(['Archit', 'Kabir']);
  const [archit, kabir] = pages as [Page, Page];

  // The lobby: one short line about the mode, 15-second turns, and at least 30 characters.
  await archit.getByRole('radio', { name: 'Bid war' }).click();
  for (const page of pages) await sees(page, 'Bid in secret for the first pick.');
  await sees(setting(kabir, 'Turn time'), /^15 seconds$/);
  await archit.getByRole('radio', { name: '1 against 1' }).click();
  await sees(setting(kabir, 'Players'), /^1 against 1$/);
  await archit.getByLabel('All anime').click();
  await archit.getByLabel('Naruto (10)').click();
  await sees(archit, 'Bid war needs at least 30 characters. Tick more anime.');
  await archit.getByLabel('All anime').click();
  await sees(setting(kabir, 'Anime'), /Vagabond/);
  await resize(archit, 1280, 800);
  await resize(kabir, 390, 664);
  await button(archit, 'Start match').click();
  for (const page of pages) await heading(page, 'Set your bid').waitFor();

  // Round 1. The face-down card shows its anime, and has no picture to load.
  for (const page of pages) {
    await cardsOf(page).getByRole('article', { name: /^The face-down card, from / }).waitFor();
    assert.equal(await pictures(page, 'open'), 1);
    assert.equal(await pictures(page, 'face-down'), 0, 'the face-down picture must not load');
    await sees(coinsOf(page, 'You'), '100');
    await sees(page, leftoverHint);
  }
  // The buttons add up, and stop at what you have.
  await button(archit, '+5').click();
  await button(archit, '+10').click();
  await button(archit, '1 more').click();
  await button(archit, 'Lock in 16').waitFor();
  await button(archit, 'All in').click();
  await button(archit, 'Lock in 100').waitFor();
  assert.equal(await button(archit, '+5').isDisabled(), true);
  // A refresh in the middle of the bidding brings back your own amount, and nothing of the other side's.
  await slider(kabir).fill('37');
  await until('Kabir’s amount on the server', async () => sidesIn(received[1]!).some((side) => side.bid === 37));
  await kabir.reload();
  await heading(kabir, 'Set your bid').waitFor();
  await button(kabir, 'Lock in 37').waitFor();
  await button(kabir, 'Lock in 37').click();
  await heading(kabir, 'Bid locked in').waitFor();
  await sees(coinsOf(archit, 'Kabir'), /Locked in/);
  assert.equal(await bidsOf(archit).getByText('37').count(), 0, 'Archit must not see the amount');
  assert.ok(!received[0]!.some((message) => /\b37\b/.test(message.replace(/"(version|remainingMs|graceRemainingMs)":\d+/g, ''))), 'LEAK CHECK: 37 reached Archit');

  // Both bids show together. The higher one pays and picks first.
  await bid(archit, 60);
  await heading(archit, 'You pick first').waitFor();
  await heading(kabir, 'They pick first').waitFor();
  await sees(bidsOf(archit), 'You pick first and pay 60 coins.');
  await sees(bidsOf(kabir), 'Archit picks first and pays 60 coins.');
  for (const page of pages) for (const text of ['60', '37']) await bidsOf(page).getByText(text, { exact: true }).waitFor();
  assert.equal(await pictures(archit, 'face-down'), 0);
  await take(archit, 'face-down');

  // The card turns over for both, and both place at the same time. The first slot stays secret until the other is in.
  for (const page of pages) await heading(page, 'Pick a slot').waitFor();
  for (const page of pages) assert.equal(await pictures(page, 'face-down'), 1);
  await noSidewaysScroll(kabir);
  assert.ok(await kabir.evaluate(() => document.documentElement.scrollHeight <= innerHeight), 'the phone scrolls');
  await place(archit);
  await heading(archit, 'Card placed').waitFor();
  assert.equal(await countPicks(kabir), 0);
  await place(kabir);
  await waitForPicks(pages, 2);

  // Round 2: equal bids, so a coin flip. Archit has 40 left and Kabir 100.
  for (const page of pages) {
    await heading(page, 'Set your bid').waitFor();
    assert.equal(await page.getByText(leftoverHint).count(), 0, 'only the first and the last round say it');
    await bid(page, 30);
  }
  await sees(bidsOf(kabir), /^Equal bids\. .* won the coin flip/);
  const first = await Promise.any(pages.map((page) => heading(page, 'You pick first').waitFor().then(() => page)));
  await take(first, 'open');
  for (const page of pages) await place(page);
  await waitForPicks(pages, 4);

  // Round 3: both go all in, so the one with more coins wins and has none left. From then on
  // that side is locked in at 0 at once, and both pages say why nothing happens there.
  await archit.getByText('Round 3 of 10', { exact: true }).waitFor();
  for (const page of pages) {
    await button(page, 'All in').click();
    await page.getByRole('button', { name: /^Lock in/ }).click();
  }
  const winner = await Promise.any(pages.map((page) => heading(page, 'You pick first').waitFor().then(() => page)));
  const other = winner === archit ? kabir : archit;
  const [winnerName, otherName] = winner === archit ? ['Archit', 'Kabir'] : ['Kabir', 'Archit'];
  await sees(coinsOf(winner, 'You'), 'No coins left');
  await take(winner, 'open');
  for (const page of pages) await place(page);
  await waitForPicks(pages, 6);
  await heading(winner, 'No coins left').waitFor();
  await sees(bidsOf(winner), `You have no coins left and can’t bid. The round goes on as soon as ${otherName} has bid.`);
  await sees(other, `${winnerName} can’t bid: no coins left.`);
  await sees(coinsOf(other, winnerName), 'No coins left');

  // The other side now wins every round for 1 coin, until the last one, which has nothing to choose.
  for (let round = 4; round < rounds; round += 1) {
    await bid(other, 1);
    await take(other, round % 2 === 0 ? 'open' : 'face-down');
    for (const page of pages) await place(page);
    await waitForPicks(pages, 2 * round);
  }
  await sees(other, leftoverHint);
  assert.equal(await winner.getByText(leftoverHint).count(), 0, 'a side without coins has none left over');
  await bid(other, 1);
  await take(other, 'open');
  for (const page of pages) await heading(page, /The last cards|win|draw/).waitFor();

  // No vote. The results have every card, with "Does this feel wrong?" on each.
  for (const page of pages) await heading(page, /win|draw/).waitFor();
  assert.ok(!statesIn(received[0]!).some(({ status }) => status === 'voting'), 'a Bid war has no vote');
  for (const [index, page] of pages.entries()) await checkLuckOrSkill(page, received[index]!);
  await sees(archit.getByRole('region', { name: 'Rematch' }), /Next match: 1 against 1, 15-second turns, all anime/);
  const flags = archit.locator('[aria-haspopup=dialog][aria-label*="feel wrong"]');
  assert.equal(await flags.count(), rounds);
  await flags.first().click();
  await button(archit, 'Should be better').click();
  await until('the mark', async () => ((await flags.first().getAttribute('aria-label')) ?? '').includes('Your flag: should be better'));

  // A rematch starts with new cards and full coins.
  for (const page of pages) await button(page, 'Play again').click();
  await button(archit, 'Start rematch').click();
  for (const page of pages) {
    await heading(page, 'Set your bid').waitFor();
    await sees(coinsOf(page, 'You'), '100');
  }
  for (const messages of received) {
    checkSecrets(messages);
    checkNoPrivateKeys(messages, 50);
  }
  await archit.context().close();
});

test('2 against 2: teammates play by round, only the own team sees a suggestion, and a forfeit leaves the rounds to the other one', limit, async () => {
  const { pages, received } = await openLobby(['Archit', 'Rin', 'Kabir', 'Mei']);
  const [archit, rin, kabir, mei] = pages as [Page, Page, Page, Page];
  for (const page of pages) await resize(page, 1280, 800);
  await archit.getByRole('radio', { name: 'Bid war' }).click();
  await sees(setting(rin, 'Players'), /^2 against 2$/);
  await button(archit, 'Start match').click();
  await cardsOf(archit).waitFor();

  // Round 1: one player per team bids, and the other may only suggest.
  const canBid = async (page: Page) => (await page.getByRole('button', { name: /^Lock in/ }).count()) === 1;
  const teams = [[archit, rin], [kabir, mei]] as [Page, Page][];
  const findPlayers = async () =>
    Promise.all(teams.map(async (team) => ((await canBid(team[0])) ? team : ([team[1], team[0]] as [Page, Page]))));
  await until('one bidder per team', async () => (await Promise.all(pages.map(canBid))).filter(Boolean).length === 2);
  const [[one, oneMate], [two]] = (await findPlayers()) as [[Page, Page], [Page, Page]];
  await heading(oneMate, 'Suggest a bid').waitFor();
  await oneMate.getByRole('slider', { name: 'A bid to suggest' }).fill('43');
  await button(oneMate, 'Suggest 43').click();
  await sees(one, /suggests 43\.$/);
  const rivals = teams.find((team) => !team.includes(one))!;
  for (const page of rivals) {
    assert.equal(await page.getByText(/suggest.* 43/).count(), 0);
    const messages = received[pages.indexOf(page)]!;
    assert.ok(sidesIn(messages).every(({ suggestion }) => suggestion === null), 'LEAK CHECK: a suggestion reached the other team');
  }
  // The suggestion is only shown. The bidder's own amount stays 0.
  await button(one, 'Lock in 0').waitFor();
  await bid(one, 43);
  await bid(two, 10);
  await heading(one, 'You pick first').waitFor();
  await cardsOf(oneMate).getByRole('button', { name: /^Suggest the face-down card/ }).click();
  await sees(one, /suggests the face-down card\.$/);
  await take(one, 'face-down');
  await heading(oneMate, 'Suggest a slot').waitFor();
  await oneMate.getByRole('button', { name: `Suggest ${attributes[2]!.name}` }).click();
  await sees(one, new RegExp(`suggests ${attributes[2]!.name}\\.$`));
  await pickSection(one).getByRole('button', { name: attributes[2]!.name, exact: true }).click();
  await heading(oneMate, 'Card placed').waitFor();
  await place(two);
  await waitForPicks(pages, 2);

  // Round 2 is the teammates' round. Mei leaves, and Kabir plays every round of Team 2.
  await until('the teammate bids', () => canBid(oneMate));
  await button(mei, 'Leave match').click();
  await button(mei, 'Leave').click();
  await heading(mei, 'Anime Attribute Draft').waitFor();
  await until('Kabir bids', () => canBid(kabir));
  await bid(oneMate, 0);
  await bid(kabir, 1);
  await until('the bids', async () => (await bidsOf(kabir).getByText(/first and pays? 1 coin\.$/).count()) === 1);

  received.forEach((messages) => {
    checkSecrets(messages);
    checkNoPrivateKeys(messages, 10);
  });
  await archit.context().close();
});

test('the face-down card turns over and both cards fly to their slots, and nothing moves with reduced motion', limit, async () => {
  const { pages } = await openLobby(['Archit', 'Kabir'], { isWatched: true, still: ['Kabir'] });
  const [archit, kabir] = pages as [Page, Page];
  await archit.getByRole('radio', { name: 'Bid war' }).click();
  await archit.getByRole('radio', { name: '1 against 1' }).click();
  await sees(setting(kabir, 'Players'), /^1 against 1$/);
  await resize(archit, 1280, 800);
  await resize(kabir, 390, 664);
  await button(archit, 'Start match').click();
  for (const page of pages) await heading(page, 'Set your bid').waitFor();
  /** Counts every card that turns on its edge. */
  for (const page of pages) {
    await page.evaluate(() => {
      const counts = Object.assign(window, { turns: 0 });
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...details) {
        if (JSON.stringify(details[0]).includes('rotateY')) counts.turns += 1;
        return Reflect.apply(animate, this, details) as Animation;
      };
    });
  }
  const turns = (page: Page) => page.evaluate(() => (window as unknown as { turns: number }).turns);
  await bid(kabir, 0);
  await bid(archit, 5);
  await heading(archit, 'You pick first').waitFor();
  assert.equal(await turns(archit), 0);
  await take(archit, 'face-down');
  for (const page of pages) await heading(page, 'Pick a slot').waitFor();
  assert.ok((await turns(archit)) >= 2, 'the back turns away and the front turns in');
  assert.equal(await turns(kabir), 0, 'with reduced motion the card just changes');

  await place(kabir);
  await place(archit);
  await waitForPicks(pages, 2);
  await archit.bringToFront();
  await until('both flights', async () => (await readFlights(archit)).landings.length === 2);
  for (const { name, target, missBy, fits } of (await readFlights(archit)).landings) {
    assert.ok(target.includes(name), `${name} landed on "${target}"`);
    assert.ok(missBy < 2 && fits, `${name} missed by ${missBy}px`);
  }
  await until('the end of the flights', async () => (await archit.locator('[data-flight]').count()) === 0, 3_000);
  await heading(archit, 'Set your bid').waitFor();
  assert.equal((await readFlights(kabir)).flights, 0);
  await archit.context().close();
});
