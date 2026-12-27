import type { RoomState } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeScreens } from '../browser-test/madeUpRooms.ts';
import { eventsIn, leaversSince, musicLevelFor, resultSound, tickEvent, type SoundEvent } from '../src/sound/soundEvents.ts';
import { defaultSettings, openPlayedList, readSettings, saveSettings } from '../src/sound/soundSettings.ts';

const screens = makeScreens(8);
function room(name: string): { state: RoomState; myId: string } {
  const screen = screens.find((each) => each.name === name);
  assert.ok(screen?.state && screen.myId, name);
  return { state: screen.state, myId: screen.myId };
}
const sounds = (events: SoundEvent[]) => events.map(({ sound }) => sound);

/** A Storage that keeps its items in a Map, like sessionStorage does for one tab. */
function memoryStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}
const brokenStorage = {
  getItem: (): string | null => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('full');
  },
};

// --- Which sounds a room has earned -------------------------------------------------

test('a lobby has a join for every other player, and nothing has started', () => {
  const { state, myId } = room('lobby-host');
  const events = eventsIn(state, myId);
  assert.deepEqual(sounds(events), ['player-join', 'player-join']);
  assert.ok(events.every(({ key }) => key.startsWith('join:') && !key.endsWith(myId)));
});

test('a turn has the start, every pick, the card and "your turn" only for its own player', () => {
  const mine = room('draft-your-turn');
  const events = eventsIn(mine.state, mine.myId);
  const picks = mine.state.selections;
  assert.equal(events.filter(({ key }) => key === 'match-1:start').length, 1);
  for (const { turnId, playerId } of picks) {
    const event = events.find(({ key }) => key === `match-1:pick:${turnId}`);
    assert.equal(event?.sound, playerId === mine.myId ? 'pick' : 'friend-pick');
  }
  const turnId = mine.state.turn!.turnId;
  assert.deepEqual(sounds(events.slice(-2)), ['card-reveal', 'your-turn']);
  assert.deepEqual(events.slice(-2).map(({ key }) => key), [`match-1:card:${turnId}`, `match-1:your-turn:${turnId}`]);

  const friend = room('draft-friend');
  assert.equal(sounds(eventsIn(friend.state, friend.myId)).includes('your-turn'), false);
});

test('a Mega draft lays out its cards with one card-reveal, and its turns have none of their own', () => {
  const look = room('mega-look');
  assert.deepEqual(sounds(eventsIn(look.state, look.myId)), ['player-join', 'match-start', 'card-reveal']);
  assert.ok(eventsIn(look.state, look.myId).some(({ key }) => key === 'match-1:cards'));

  const mine = room('mega-your-turn');
  const events = eventsIn(mine.state, mine.myId);
  assert.equal(sounds(events).filter((sound) => sound === 'card-reveal').length, 1);
  assert.deepEqual(events.at(-1), { key: `match-1:your-turn:${mine.state.turn!.turnId}`, sound: 'your-turn' });
  // The same key from the look to the end, so a reload or the next turn never plays it again.
  const results = room('results-mega-win');
  assert.ok(eventsIn(results.state, results.myId).some(({ key, sound }) => key === 'match-1:cards' && sound === 'card-reveal'));
});

test('a round of a Bid war: its cards, your turn to bid and to pick first, the card turning over, and only your own side’s picks', () => {
  const ofRound = (name: string) => {
    const { state, myId } = room(name);
    return eventsIn(state, myId).filter(({ key }) => key.includes(':round-')).map(({ key, sound }) => `${key.split(':').at(-1)} ${sound}`);
  };
  assert.deepEqual(ofRound('bid-set'), ['cards card-reveal', 'bid your-turn']);
  assert.deepEqual(ofRound('bid-locked'), ['cards card-reveal']);
  assert.deepEqual(ofRound('bid-no-coins'), ['cards card-reveal'], 'nothing to do without coins');
  assert.deepEqual(ofRound('bid-team-suggest'), ['cards card-reveal'], 'a teammate only suggests');
  assert.deepEqual(ofRound('bid-pick'), ['cards card-reveal', 'first your-turn']);
  assert.deepEqual(ofRound('bid-pick-other'), ['cards card-reveal', 'first friend-pick']);
  assert.deepEqual(ofRound('bid-place'), ['cards card-reveal', 'turned-over card-reveal']);

  const { state, myId } = room('bid-place');
  const picks = eventsIn(state, myId).filter(({ key }) => key.includes(':pick:'));
  assert.equal(picks.length, state.selections.filter(({ playerId }) => playerId === myId).length);
  assert.ok(picks.every(({ sound }) => sound !== 'friend-pick'));
});

test('a Bid war ticks only for a player who still has to choose, and never while it is paused', () => {
  const tick = (name: string) => {
    const { state, myId } = room(name);
    return tickEvent(state, myId, 3, true);
  };
  assert.deepEqual(tick('bid-set'), { key: 'match-1:tick:step-10:3', sound: 'timer-tick' });
  assert.ok(tick('bid-place'));
  for (const name of ['bid-locked', 'bid-no-coins', 'bid-away', 'bid-pick-other', 'bid-team-suggest', 'bid-last-look']) assert.equal(tick(name), null, name);
});

test('my own pick made by the timer sounds as time up', () => {
  const { state, myId } = room('draft-your-turn');
  const selections = state.selections.map((pick) => (pick.playerId === myId ? { ...pick, source: 'auto' as const } : pick));
  const events = eventsIn({ ...state, selections }, myId);
  const mine = selections.filter(({ playerId }) => playerId === myId).map(({ turnId }) => `match-1:pick:${turnId}`);
  assert.ok(mine.length > 0);
  for (const key of mine) assert.equal(events.find((event) => event.key === key)?.sound, 'time-up');
});

test('a player who forfeits leaves once, in a lobby and in a match', () => {
  const { state, myId } = room('draft-forfeited');
  const leaves = eventsIn(state, myId).filter(({ sound }) => sound === 'player-leave');
  assert.equal(leaves.length, 1);

  const lobby = room('lobby-host');
  const gone = lobby.state.players.at(-1)!;
  const after = { ...lobby.state, players: lobby.state.players.slice(0, -1) };
  assert.deepEqual(leaversSince(lobby.state, after, myId), [{ key: `match-1:leave:${gone.playerId}`, sound: 'player-leave' }]);
  assert.deepEqual(leaversSince(null, after, myId), []);
  assert.deepEqual(leaversSince({ ...lobby.state, roomCode: 'W4XYZ9' }, after, myId), [], 'another room is no leave');
  // I am never my own leaver: the page has its own way of showing that.
  const withoutMe = { ...lobby.state, players: lobby.state.players.filter(({ playerId }) => playerId !== myId) };
  assert.deepEqual(leaversSince(lobby.state, withoutMe, myId), []);
});

test('the results sound as win, lose or tie, and an abandoned match has none', () => {
  assert.equal(resultSound(room('results-win').state, room('results-win').myId), 'win');
  assert.equal(resultSound(room('results-lose').state, room('results-lose').myId), 'lose');
  assert.equal(resultSound(room('results-draw').state, room('results-draw').myId), 'tie');
  assert.equal(resultSound(room('results-walkover').state, room('results-walkover').myId), 'win');
  const { state, myId } = room('results-win');
  const abandoned = { ...state, status: 'abandoned' as const, results: { ...state.results!, endReason: 'abandoned' as const, winnerIds: [] } };
  assert.equal(resultSound(abandoned, myId), null);
  assert.equal(resultSound(room('draft-your-turn').state, myId), null);
  assert.equal(eventsIn(state, myId).at(-1)?.key, 'match-1:result');
});

test('in a Team duel, teammates hear the same sound: winning together is a win, and only equal teams tie', () => {
  for (const [name, sound] of [
    ['results-team-win', 'win'],
    ['results-team-lose', 'lose'],
    ['results-team-draw', 'tie'],
    ['results-team-walkover', 'win'],
  ] as const) {
    const { state, myId } = room(name);
    const teammate = state.results?.teams?.find(({ playerIds }) => playerIds.includes(myId))?.playerIds.find((id) => id !== myId);
    assert.ok(teammate, name);
    assert.equal(resultSound(state, myId), sound, name);
    assert.equal(resultSound(state, teammate), sound, `${name}, for the teammate`);
  }
});

test('a rematch has keys of its own, so its start, turns and results sound again', () => {
  const { state, myId } = room('draft-your-turn');
  const played = openPlayedList(memoryStorage(), state.roomCode, myId);
  assert.deepEqual(played.takeNew(eventsIn(state, myId)), []); // the first look plays nothing
  const rematch: RoomState = { ...state, matchNumber: 2 };
  const heard = sounds(played.takeNew(eventsIn(rematch, myId)));
  // Joins belong to the room, not to a match, so they don't sound again.
  assert.deepEqual(heard, sounds(eventsIn(rematch, myId)).filter((sound) => sound !== 'player-join'));
  assert.ok(heard.includes('match-start') && heard.includes('your-turn'));
});

test('a player a rematch started without sounds as one leave', () => {
  const { state, myId } = room('results-win');
  const gone = state.players.at(-1)!;
  const next: RoomState = { ...state, matchNumber: 2, players: state.players.slice(0, -1) };
  assert.deepEqual(leaversSince(state, next, myId), [{ key: `match-1:leave:${gone.playerId}`, sound: 'player-leave' }]);
});

test('the same room gives the same keys, so a reload or a reconnect finds them played', () => {
  for (const name of ['lobby-host', 'draft-your-turn', 'draft-forfeited', 'results-draw']) {
    const { state, myId } = room(name);
    const again: RoomState = structuredClone(state);
    assert.deepEqual(eventsIn(again, myId), eventsIn(state, myId), name);
    const keys = eventsIn(state, myId).map(({ key }) => key);
    assert.equal(new Set(keys).size, keys.length, `${name} has no key twice`);
  }
});

test('only my own running turn ticks, in its last 5 seconds', () => {
  const { state, myId } = room('draft-your-turn');
  const turnId = state.turn!.turnId;
  assert.deepEqual(tickEvent(state, myId, 5, true), { key: `match-1:tick:${turnId}:5`, sound: 'timer-tick' });
  assert.equal(tickEvent(state, myId, 1, true)?.key, `match-1:tick:${turnId}:1`);
  for (const seconds of [0, 6, 12]) assert.equal(tickEvent(state, myId, seconds, true), null, `${seconds}`);
  assert.equal(tickEvent(state, myId, 3, false), null, 'no ticks without a connection');
  assert.equal(tickEvent({ ...state, turn: { ...state.turn!, paused: true } }, myId, 3, true), null, 'none while paused');
  const friend = room('draft-friend');
  assert.equal(tickEvent(friend.state, friend.myId, 3, true), null, "none on a friend's turn");
  assert.equal(tickEvent(null, myId, 3, true), null);
});

test('the theme is at 40% on the landing page, in the lobby and on the results, and 28% in a match and its vote', () => {
  assert.equal(musicLevelFor(null), 0.4);
  assert.equal(musicLevelFor(room('lobby-host').state), 0.4);
  assert.equal(musicLevelFor(room('draft-friend').state), 0.28);
  assert.equal(musicLevelFor(room('vote-open').state), 0.28);
  assert.equal(musicLevelFor(room('results-win').state), 0.4);
});

test('in the vote, each friend who votes sounds once, my own vote is only its click, and nothing says who won', () => {
  const { state, myId } = room('vote-mine'); // Kabir, I and the third player have voted
  const events = eventsIn(state, myId);
  const votes = events.filter(({ key }) => key.includes(':vote:'));
  assert.deepEqual(sounds(votes), ['friend-pick', 'friend-pick']);
  assert.ok(votes.every(({ key }) => key.startsWith('match-1:vote:') && !key.endsWith(myId)));
  assert.equal(resultSound(state, myId), null);
  for (const ending of ['win', 'lose', 'tie'] as const) assert.equal(sounds(events).includes(ending), false);

  // A changed vote changes nothing that sounds, and the results bring the result sound.
  assert.deepEqual(eventsIn(structuredClone(state), myId), events);
  assert.equal(eventsIn(room('results-win').state, myId).at(-1)?.sound, 'win');
});

// --- What the player chose, and what has played -------------------------------------

test('the sound settings come back as they were saved, and anything odd gives the defaults', () => {
  const storage = memoryStorage();
  assert.deepEqual(readSettings(storage), defaultSettings);
  saveSettings(storage, { music: 40, effects: 0, muted: true });
  assert.deepEqual(readSettings(storage), { music: 40, effects: 0, muted: true });

  for (const saved of ['{', 'null', '7', '"loud"', '[]']) {
    storage.items.set('anime-draft-sound', saved);
    assert.deepEqual(readSettings(storage), defaultSettings, saved);
  }
  storage.items.set('anime-draft-sound', JSON.stringify({ music: 250, effects: -3, muted: 'yes' }));
  assert.deepEqual(readSettings(storage), { music: 100, effects: 0, muted: false });
  storage.items.set('anime-draft-sound', JSON.stringify({ music: 33.4 }));
  assert.deepEqual(readSettings(storage), { ...defaultSettings, music: 33 });

  // Storage that a private window blocks: the defaults, and saving does nothing.
  assert.deepEqual(readSettings(brokenStorage), defaultSettings);
  assert.doesNotThrow(() => saveSettings(brokenStorage, defaultSettings));
});

test('the first look at a room plays nothing, and after that each event plays once', () => {
  const storage = memoryStorage();
  const { state: draft, myId } = room('draft-your-turn');
  const lobby: RoomState = { ...room('lobby-host').state, players: draft.players };
  const played = openPlayedList(storage, lobby.roomCode, myId);
  assert.deepEqual(played.takeNew(eventsIn(lobby, myId)), [], 'what was there before the player arrived');

  const now = played.takeNew(eventsIn(draft, myId));
  assert.ok(sounds(now).includes('match-start') && sounds(now).includes('your-turn'));
  assert.equal(sounds(now).includes('player-join'), false, 'the lobby has already played');
  assert.deepEqual(played.takeNew(eventsIn(draft, myId)), [], 'the same state again');
  // React runs effects twice while developing. The second time plays nothing.
  assert.deepEqual(played.takeNew(eventsIn(draft, myId)), []);
});

test('a reload or a reconnect plays nothing again, and other rooms and players have their own list', () => {
  const storage = memoryStorage();
  const { state, myId } = room('draft-your-turn');
  const before = { ...state, selections: state.selections.slice(0, -1), turn: { ...state.turn!, turnId: state.turn!.turnId - 1 } };
  openPlayedList(storage, state.roomCode, myId).takeNew(eventsIn(before, myId));
  assert.ok(openPlayedList(storage, state.roomCode, myId).takeNew(eventsIn(state, myId)).length > 0);

  const reloaded = openPlayedList(storage, state.roomCode, myId);
  assert.deepEqual(reloaded.takeNew(eventsIn(state, myId)), [], 'after a reload');
  assert.deepEqual(reloaded.takeNew([...eventsIn(state, myId), { key: 'result', sound: 'win' }]), [{ key: 'result', sound: 'win' }]);

  // Another room, or another player in a second tab's storage, starts with a first look.
  assert.deepEqual(openPlayedList(storage, 'W4XYZ9', myId).takeNew(eventsIn(state, myId)), []);
  assert.deepEqual(openPlayedList(storage, state.roomCode, 'p_bbbbbbbbbb').takeNew(eventsIn(state, 'p_bbbbbbbbbb')), []);
});

test('a played list keeps at most 600 keys, and works without storage', () => {
  const storage = memoryStorage();
  const played = openPlayedList(storage, 'K7MPQ2', 'p_aaaaaaaaaa');
  played.takeNew([]);
  const many = Array.from({ length: 700 }, (_, index): SoundEvent => ({ key: `tick:${index}:1`, sound: 'timer-tick' }));
  assert.equal(played.takeNew(many).length, 700);
  const [saved = '[]'] = storage.items.values();
  assert.equal(JSON.parse(saved).length, 600);

  const unsaved = openPlayedList(brokenStorage, 'K7MPQ2', 'p_aaaaaaaaaa');
  assert.deepEqual(unsaved.takeNew(many), []);
  assert.deepEqual(unsaved.takeNew([...many, { key: 'start', sound: 'match-start' }]), [{ key: 'start', sound: 'match-start' }]);
});
