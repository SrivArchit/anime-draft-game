// Whole Bid wars over real sockets, and everything that must stay on the server: the
// face-down card until it turns over, a bid until both are locked in, and a slot until both
// sides have placed. socketTest checks every message for ratings, weights and coming cards.

import type { RoomState } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { timing } from '../../src/config/game.ts';
import { buildCatalogue, type CharacterCatalogue } from '../../src/persistence/characterCatalogue.ts';
import { expectResults } from './expectedResults.ts';
import { codeOf, comeBack, done, drop, type Player } from './players.ts';
import { attributes, makeCharacters, socketTest, type Client, type World } from './socketTest.ts';
import { checkNoEarlyResults, checkNothingBlocked, checkSameStates, look, openTable, reseat, start, think, type Table } from './table.ts';

const stepMs = 15_000 + timing.turnBufferMs;

/** Every character has its own title and picture, so that any part of one can be searched for. */
const makeCatalogue = (): CharacterCatalogue =>
  buildCatalogue(
    [...makeCharacters('Naruto', 24, 827_364_001), ...makeCharacters('Bleach', 12, 918_273_001)].map((character) => ({
      ...character,
      name: `Name of ${character.slug}.`,
      title: `Title of ${character.slug}.`,
      imageUrl: `https://example.com/${character.slug}.png`,
    })),
  );
const catalogue = makeCatalogue();

const roundIn = (state: RoomState) => {
  assert.ok(state.round, 'expected a round');
  return state.round;
};

const openBidWar = (world: World, names: string[], settings: object = {}) =>
  openTable(world, names, { mode: 'bid-war', ...(names.length === 2 ? { maxPlayers: 2 } : {}), ...settings });

const playerOf = (table: Table, playerId: string | null): Player => {
  const player = table.players.find(({ session }) => session.playerId === playerId);
  assert.ok(player);
  return player;
};

/** Plays the round on show. The bids depend on the round, and so do the card and the slots. */
async function playRound(world: World, table: Table): Promise<void> {
  let round = roundIn(await look(table));
  const { number } = round;
  if (round.step === 'bid') {
    for (const [index, { playerId, coins, isDone }] of round.sides.entries()) {
      if (isDone) continue;
      think(world);
      const amount = Math.min(coins, (number * 7 + index * 5) % 23);
      assert.deepEqual(await playerOf(table, playerId).client.ask('lock_choice', { stepId: round.stepId, choice: { step: 'bid', amount } }), done);
    }
  }
  round = roundIn(await look(table));
  assert.equal(round.step, 'pick');
  think(world);
  const card = number % 2 === 0 ? 'open' : 'face-down';
  assert.deepEqual(await playerOf(table, round.firstId).client.ask('lock_choice', { stepId: round.stepId, choice: { step: 'pick', card } }), done);
  round = roundIn(await look(table));
  const { open, faceDown, firstId, taken } = round;
  assert.ok(faceDown.character);
  const isLast = number === round.roundCount;
  for (const { playerId, availableAttributes } of round.sides) {
    const attributeKey = availableAttributes[(number * 3) % availableAttributes.length] ?? '';
    const characterId = ((taken === 'open') === (playerId === firstId) ? open : faceDown.character).characterId;
    table.picks.push({ playerId, characterId, attributeKey });
    if (isLast) continue;
    think(world);
    assert.deepEqual(await playerOf(table, playerId).client.ask('lock_choice', { stepId: round.stepId, choice: { step: 'place', attributeKey } }), done);
  }
  if (isLast) world.clock.advance(3_000 + timing.turnBufferMs);
}

/**
 * No message to anyone may hold any part of a face-down card before the first room_state
 * that shows it. `secrets` has every round's face-down card, read from the server itself.
 */
function checkFaceDown(clients: Client[], secrets: Map<number, string>): void {
  let checked = 0;
  for (const { messages } of clients) {
    const turnedOver = new Set<string>();
    for (const { event, payload } of messages) {
      const state = event === 'room_state' ? (payload as RoomState) : undefined;
      if (state?.round?.step === 'place' && state.round.faceDown.character) turnedOver.add(state.round.faceDown.character.characterId);
      const text = JSON.stringify(payload);
      for (const slug of secrets.values()) {
        if (turnedOver.has(slug)) continue;
        // The Id, the name, the title and the picture all hold it, each with something else behind.
        assert.ok(!new RegExp(`${slug}(?!\\d)`).test(text), `LEAK CHECK: ${event ?? 'a reply'} names the face-down card`);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 100, 'it compared too little to prove anything');
}

const readFaceDown = (world: World, { roomCode }: Table): string => world.server.rooms.findRoom(roomCode)?.match?.round?.faceDown.slug ?? '';

for (const howToWin of ['highest-score', 'lowest-score', 'clash'] as const) {
  socketTest(
    `a whole Bid war of 1 against 1, won by ${howToWin}, never names a face-down card early`,
    async (world) => {
      const table = await openBidWar(world, ['Archit Red', 'Rin Red'], { howToWin });
      const lobby = await look(table);
      assert.deepEqual([lobby.settings.maxPlayers, lobby.settings.turnSeconds, lobby.round], [2, 15, null]);
      await start(table);
      const secrets = new Map<number, string>();
      for (let number = 1; number <= attributes.length; number += 1) {
        assert.equal(roundIn(await look(table)).number, number);
        secrets.set(number, readFaceDown(world, table));
        await playRound(world, table);
      }
      if (howToWin === 'clash') {
        assert.equal((await look(table)).status, 'clash');
        world.clock.advance(4_000 * attributes.length);
      }
      const finished = await look(table);
      assert.deepEqual([finished.status, finished.vote, finished.round], ['finished', null, null]);
      assert.equal(finished.selections.length, 20);
      if (howToWin === 'highest-score') {
        const finishedIds = table.players.map(({ session }) => session.playerId);
        const picks = finished.selections.map(({ playerId, attributeKey, character }) => ({ playerId, attributeKey, characterId: character.characterId }));
        const byPlace = (list: typeof picks) => [...list].sort((a, b) => `${a.playerId}${a.attributeKey}`.localeCompare(`${b.playerId}${b.attributeKey}`));
        assert.deepEqual(byPlace(picks), byPlace(table.picks));
        assert.deepEqual(finished.results, expectResults({ attributes, pool: catalogue.characters, finishedIds, forfeitedIds: [], picks }));
      }
      checkFaceDown(table.clients, secrets);
      checkNoEarlyResults(table);
      checkNothingBlocked(table);
      checkSameStates(table);

      // "This feels wrong" works on every pick, and only once the results show.
      const [archit] = table.players as [Player, Player];
      const [pick] = finished.selections;
      assert.deepEqual(await archit.client.ask('flag_pick', { turnId: pick?.turnId, direction: 'worse' }), done);
      assert.deepEqual(world.flags.flags.map(({ characterId, attributeKey }) => [characterId, attributeKey]), [[pick?.character.characterId, pick?.attributeKey]]);
      assert.deepEqual(finished.rematch?.modes, ['bid-war', 'normal', 'mega-draft']);
    },
    { catalogue },
  );
}

/** What one player received, with fixed names in place of random Ids, codes and tokens. */
function record({ client }: Player, table: Table, from = 0): string {
  let text = JSON.stringify(client.messages.slice(from));
  table.players.forEach(({ session }, seat) => (text = text.replaceAll(session.playerId, `player ${seat}`).replaceAll(session.token, `token ${seat}`)));
  return text.replaceAll(table.roomCode, 'the room');
}

/** Random numbers that start again before each of two matches, so that both get the same cards and coin flips. */
const random = { count: 0 };
const randomInt = (max: number): number => {
  random.count += 1;
  return (random.count * 7) % max;
};
const restartRandomNumbers = () => void (random.count = 1_000);

const twin = makeCatalogue();
const usual = [...twin.characters];
socketTest(
  'two matches that differ only in the face-down card look exactly the same until it turns over',
  async (world) => {
    const seen: string[][] = [];
    const cards: string[] = [];
    let place = -1;
    for (const isSwapped of [false, true]) {
      // The same shuffle puts the character in this place of the list face down. A random other of the same anime takes it.
      twin.characters.splice(0, twin.characters.length, ...usual);
      if (isSwapped) {
        const open = usual.findIndex(({ slug }) => slug === openSlug);
        const other = usual.findIndex(({ anime }, index) => index !== place && index !== open && anime === usual[place]?.anime);
        [twin.characters[place], twin.characters[other]] = [usual[other]!, usual[place]!];
      }
      const table = await openBidWar(world, ['Archit Red', 'Rin Red']);
      restartRandomNumbers();
      await start(table);
      const round = roundIn(await look(table));
      const card = readFaceDown(world, table);
      cards.push(card);
      if (!isSwapped) {
        place = usual.findIndex(({ slug }) => slug === card);
        openSlug = round.open.characterId;
      }
      const [archit, rin] = table.players as [Player, Player];
      await archit.client.ask('set_bid', { stepId: 1, amount: 9 });
      await archit.client.ask('lock_choice', { stepId: 1, choice: { step: 'bid', amount: 9 } });
      await rin.client.ask('lock_choice', { stepId: 1, choice: { step: 'pick', card: 'open' } });
      await drop(world, rin);
      const back = await comeBack(world, rin.session);
      reseat(table, back);
      await back.client.ask('lock_choice', { stepId: 1, choice: { step: 'bid', amount: 4 } });
      await back.client.ask('request_sync');
      assert.equal(roundIn(await look(table)).step, 'pick');
      seen.push([record(archit, table), record(rin, table), record(back, table)]);
      await archit.client.ask('lock_choice', { stepId: 2, choice: { step: 'pick', card: 'open' } });
      assert.equal(roundIn(await look(table)).faceDown.character?.characterId, card, 'now everyone sees it');
    }
    assert.notEqual(cards[0], cards[1], 'the two matches must have different face-down cards');
    assert.deepEqual(seen[0], seen[1]);
  },
  { catalogue: twin, randomInt },
);
let openSlug = '';

socketTest(
  'the other side sees only that a bid is locked in: not the amount, nor how often it changed, nor a suggestion',
  async (world) => {
    const seen: string[][] = [];
    for (const amounts of [[3], [80, 15, 61]]) {
      const names = ['Archit Red', 'Rin Red', 'Kabir Red', 'Mei Red'];
      const table = await openBidWar(world, names);
      restartRandomNumbers();
      await start(table);
      const round = roundIn(await look(table));
      const [bidding, waiting] = round.sides;
      assert.ok(bidding && waiting);
      const bidder = playerOf(table, bidding.playerId);
      const mate = playerOf(table, bidding.suggesterIds[0] ?? '');
      const rivals = waiting.playerIds.map((playerId) => playerOf(table, playerId));
      const from = rivals.map(({ client }) => client.messages.length);

      for (const amount of amounts) {
        assert.deepEqual(await mate.client.ask('suggest_choice', { stepId: 1, choice: { step: 'bid', amount } }), done);
        assert.deepEqual(await bidder.client.ask('set_bid', { stepId: 1, amount }), done);
      }
      const last = amounts.at(-1) ?? 0;
      await mate.client.flush();
      assert.deepEqual(mate.client.sides().at(-1), {
        ...{ roomCode: table.roomCode, matchNumber: 1, stepId: 1, bid: last, slot: null },
        suggestion: { playerId: mate.session.playerId, choice: { step: 'bid', amount: last } },
      });
      assert.deepEqual(await bidder.client.ask('lock_choice', { stepId: 1, choice: { step: 'bid', amount: last } }), done);
      const [rival] = rivals;
      assert.ok(rival);
      await rival.client.ask('request_sync');
      const locked = roundIn(await look(table));
      assert.deepEqual(locked.sides.map(({ isDone, bid }) => [isDone, bid]), [[true, null], [false, null]]);
      assert.equal(codeOf(await rival.client.ask('suggest_choice', { stepId: 1, choice: { step: 'bid', amount: 1 } })), rival.session.playerId === waiting.playerId ? 'NOT_TEAMMATE' : undefined);
      seen.push(rivals.map((one, index) => record(one, table, from[index])));
      for (const one of rivals) assert.ok(one.client.sides().every(({ bid }) => bid === 0), 'a side_state of the other side arrived');

      await playerOf(table, waiting.playerId).client.ask('lock_choice', { stepId: 1, choice: { step: 'bid', amount: 1 } });
      assert.deepEqual(roundIn(await look(table)).sides.map(({ bid }) => bid), [last, 1], 'both show together');
    }
    assert.deepEqual(seen[0], seen[1]);
  },
  { catalogue, randomInt },
);

socketTest(
  'a player who reconnects in the middle of the bidding gets their own bid back, and never the other side’s',
  async (world) => {
    const table = await openBidWar(world, ['Archit Red', 'Rin Red']);
    await start(table);
    const secrets = new Map([[1, readFaceDown(world, table)]]);
    const [archit, rin] = table.players as [Player, Player];
    assert.deepEqual(await archit.client.ask('set_bid', { stepId: 1, amount: 73 }), done);

    // Archit comes back to the amount they had set. Rin comes back twice, before and after Archit locks in.
    await drop(world, archit);
    const architBack = await comeBack(world, archit.session);
    reseat(table, architBack);
    assert.equal(architBack.client.sides().at(-1)?.bid, 73);
    const others: Player[] = [];
    const comeBackAsRin = async () => {
      await drop(world, others.at(-1) ?? rin);
      const back = await comeBack(world, rin.session);
      reseat(table, back);
      others.push(back);
      assert.deepEqual([back.client.sides().at(-1)?.bid, roundIn(back.state).sides.map(({ bid }) => bid)], [0, [null, null]]);
    };
    await comeBackAsRin();
    assert.deepEqual(await architBack.client.ask('lock_choice', { stepId: 1, choice: { step: 'bid', amount: 73 } }), done);
    await comeBackAsRin();
    const back = others.at(-1) as Player;
    const { sides } = roundIn(back.state);
    assert.equal(sides.find(({ playerId }) => playerId === archit.session.playerId)?.isDone, true);
    for (const { client } of [rin, ...others]) assert.ok(!/\b73\b/.test(JSON.stringify(client.messages)), 'LEAK CHECK: the other side’s bid');

    // A second tab takes over, and the old one hears nothing more of the bid.
    const tab = await comeBack(world, back.session);
    reseat(table, tab);
    const before = back.client.sides().length;
    assert.deepEqual(await tab.client.ask('set_bid', { stepId: 1, amount: 12 }), done);
    await tab.client.flush();
    assert.equal(tab.client.sides().at(-1)?.bid, 12);
    assert.equal(back.client.sides().length, before);
    checkFaceDown(table.clients, new Map([...secrets, ...Array.from({ length: 30 }, (_, index) => [index + 2, 'not-there'] as const)]));
  },
  { catalogue },
);

socketTest(
  'both slots show together, also when the time runs out, and bad requests change nothing',
  async (world) => {
    const table = await openBidWar(world, ['Archit Red', 'Rin Red']);
    await start(table);
    const [archit, rin] = table.players as [Player, Player];
    const ask = (event: string, payload: object) => archit.client.ask(event, payload);
    const bid = (amount: unknown) => ask('lock_choice', { stepId: 1, choice: { step: 'bid', amount } });
    for (const amount of [-1, 1.5, '5', null]) assert.equal(codeOf(await bid(amount)), 'INVALID_PAYLOAD', String(amount));
    assert.equal(codeOf(await bid(101)), 'BID_TOO_HIGH');
    assert.equal(codeOf(await ask('set_bid', { stepId: 1, amount: 101 })), 'BID_TOO_HIGH');
    assert.equal(codeOf(await ask('lock_choice', { stepId: 1, choice: { step: 'pick', card: 'naruto-1' } })), 'INVALID_PAYLOAD');
    assert.equal(codeOf(await ask('lock_choice', { stepId: 1, choice: { step: 'pick', card: 'open' } })), 'TURN_ENDED');
    assert.equal(codeOf(await ask('suggest_choice', { stepId: 1, choice: null })), 'NOT_TEAMMATE');
    assert.equal(codeOf(await ask('take_card', { turnId: 1, characterId: 'naruto-1', attributeKey: 'iq' })), 'GAME_NOT_ACTIVE');
    assert.equal(codeOf(await ask('select_attribute', { turnId: 1, attributeKey: 'iq' })), 'GAME_NOT_ACTIVE');

    assert.deepEqual(await bid(8), done);
    assert.equal(codeOf(await bid(9)), 'ALREADY_LOCKED');
    world.clock.advance(stepMs);
    assert.deepEqual(roundIn(await look(table)).sides.map((side) => side.bid).sort(), [0, 8]);
    assert.deepEqual(await ask('lock_choice', { stepId: 2, choice: { step: 'pick', card: 'open' } }), done);

    const from = rin.client.messages.length;
    assert.deepEqual(await ask('lock_choice', { stepId: 3, choice: { step: 'place', attributeKey: 'battleIq' } }), done);
    await look(table);
    const between = JSON.stringify(rin.client.messages.slice(from).flatMap(({ event, payload }) => (event === 'room_state' ? [(payload as RoomState).selections, (payload as RoomState).round?.sides.map(({ isDone }) => isDone)] : event === 'side_state' ? [payload] : [])));
    assert.ok(!between.includes('battleIq'), 'LEAK CHECK: a slot before both have placed');
    assert.equal(archit.client.sides().at(-1)?.slot, 'battleIq');
    assert.deepEqual(rin.client.notices(), []);
    world.clock.advance(stepMs);
    const state = await look(table);
    assert.deepEqual(state.selections.map(({ source }) => source).sort(), ['auto', 'manual']);
    assert.deepEqual(rin.client.notices().map(({ type, playerId }) => [type, playerId]), [['auto_picked', rin.session.playerId]]);
  },
  { catalogue },
);

socketTest(
  'an error in the middle of a round is logged without the face-down card or a bid',
  async (world) => {
    const table = await openBidWar(world, ['Archit Red', 'Rin Red']);
    await start(table);
    const secret = readFaceDown(world, table);
    const [archit, rin] = table.players as [Player, Player];
    await archit.client.ask('lock_choice', { stepId: 1, choice: { step: 'bid', amount: 73 } });
    world.breakNextRandomNumber(); // the coin flip of equal bids
    assert.equal(codeOf(await rin.client.ask('lock_choice', { stepId: 1, choice: { step: 'bid', amount: 73 } })), 'SERVER_ERROR');
    const logged = [...world.errors.splice(0), ...world.warnings].join('\n');
    assert.ok(logged.includes('broken on purpose'));
    assert.ok(!logged.includes(secret) && !logged.includes('73'), 'LEAK CHECK: the log');
  },
  { catalogue },
);
