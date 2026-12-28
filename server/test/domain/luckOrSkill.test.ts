// "Luck or skill?": how well the cards were placed, how lucky they were, and what decided the match.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { luckLabels } from '../../src/config/game.ts';
import { dealerKeyOf, dealToOneSide, describeResult, explainMatch, findLuck, hasDealtCards, makeDealer } from '../../src/domain/luckOrSkill.ts';
import { isTeamMatch, type DraftCharacter, type Match, type ModeKey, type WinRuleKey } from '../../src/domain/match.ts';
import { modeOf } from '../../src/domain/modes/index.ts';
import { completeTurn, startMatch } from '../../src/domain/turns.ts';
import { winRules } from '../../src/domain/winRules/index.ts';
import { attributes, first, makeCharacter, startTime } from './helpers.ts';
import { playRandomMatch, shapes } from './playRandomMatch.ts';
import { seededRandom } from './simulateMatch.ts';

// The three attributes of these tests weigh 50, 30 and 20.

type Build = [strength: DraftCharacter, speed: DraftCharacter, iq: DraftCharacter];
type Options = { howToWin?: WinRuleKey; mode?: ModeKey; ids?: string[]; forfeited?: string[] };

/**
 * A match played to the end with these builds. In a mode with teams, give only the first
 * player of each team a build: the teammate shares it.
 */
function finishedMatch(builds: Record<string, Build>, { howToWin = 'highest-score', mode = 'normal', ids = Object.keys(builds), forfeited = [] }: Options = {}): Match {
  const hasTeams = modeOf(mode).hasTeams(ids.length);
  const players = ids.map((playerId, seat) => ({ playerId, seat, team: hasTeams ? (seat < 2 ? (1 as const) : (2 as const)) : null }));
  const pool = [...new Set([...Object.values(builds).flat(), ...Array.from({ length: 30 }, (_, index) => makeCharacter(`filler${index}`, 1, 1, 1))])];
  const match = startMatch({ mode, howToWin, players, attributes, pool, turnSeconds: 10 }, startTime, first);
  match.selections = Object.entries(builds).flatMap(([playerId, build], side) =>
    build.map(({ slug, name, title, anime, imageUrl, ratings, ratingVersion }, slot) => {
      const { key } = attributes[slot]!;
      const character = { characterId: slug, name, title, anime, imageUrl };
      return { turnId: side * 3 + slot + 1, playerId, attributeKey: key, character, source: 'manual' as const, rating: ratings[key]!, ratingVersion, pickedAt: startTime };
    }),
  );
  for (const player of match.players) if (forfeited.includes(player.playerId)) player.status = 'forfeited';
  match.status = 'finished';
  match.turn = null;
  match.round = null;
  match.lookEndsAt = null;
  match.results = modeOf(mode).buildResults(match, 'completed');
  return match;
}

/** The same rating everywhere, so every way to place these is the best one. */
const flat = (rating: number, ...others: number[]): Build =>
  [rating, others[0] ?? rating, others[1] ?? rating].map((value, slot) => makeCharacter(`flat${value}-${slot}-${flatCount++}`, value, value, value)) as Build;
let flatCount = 0;

// Good at one thing each. Placed right they bring in 9,000, and on average 3,666.67.
const fighter = makeCharacter('fighter', 90, 10, 10);
const runner = makeCharacter('runner', 10, 90, 10);
const thinker = makeCharacter('thinker', 10, 10, 90);

const placingsOf = (match: Match) => explainMatch(match)?.sides.map(({ playerIds, percent }) => `${playerIds.join('+')} ${percent}%`);
const verdictOf = (match: Match) => explainMatch(match)?.verdict;

/** Every order of these cards. */
const ordersOf = <Card>(cards: Card[]): Card[][] =>
  cards.length === 0 ? [[]] : cards.flatMap((card, index) => ordersOf(cards.toSpliced(index, 1)).map((others) => [card, ...others]));

// --- Placing --------------------------------------------------------------------

test('placing is 100% for the best order of a side’s own cards, and 0% for an average or worse one', () => {
  const match = finishedMatch({
    a: [fighter, runner, thinker], // 9,000: every one where it's best
    b: [fighter, thinker, runner], // 4,500 + 300 + 200 = 5,000
    c: [runner, thinker, fighter], // 500 + 300 + 200 = 1,000
  });
  // b: (5,000 - 3,666.67) of the (9,000 - 3,666.67) that were possible is exactly 25%.
  assert.deepEqual(placingsOf(match), ['a 100%', 'b 25%', 'c 0%']);
});

test('with Lowest score, the lowest possible score is the best placing', () => {
  const builds: Record<string, Build> = { a: [fighter, runner, thinker], b: [fighter, thinker, runner], c: [runner, thinker, fighter] };
  // c has the lowest score, 1,000, and no order of these three has a lower one.
  assert.deepEqual(placingsOf(finishedMatch(builds, { howToWin: 'lowest-score' })), ['c 100%', 'b 0%', 'a 0%']);
});

test('in random matches of every mode and way to win, the numbers and the sentence match a second calculation', () => {
  const seen = new Map<string, number>();
  const count = (what: string) => void seen.set(what, (seen.get(what) ?? 0) + 1);
  for (const shape of shapes) {
    for (const { key: howToWin } of winRules) {
      for (let seed = 1; seed <= 120; seed += 1) {
        const match = playRandomMatch(seed, shape, howToWin);
        const where = `${shape.mode} with ${shape.seats}, ${howToWin}, seed ${seed}`;
        const { results } = match;
        assert.ok(results, where);
        const explanation = explainMatch(match);

        if (results.endReason !== 'completed') {
          assert.equal(explanation, null, where);
          count(results.endReason);
          continue;
        }

        // In a mode without teams, a player who left early has no score, and isn't compared.
        const finishers = results.ranking.filter(({ score }) => score !== null);
        if (results.teams === null && finishers.length < results.ranking.length) count('someone left early');
        const entries = results.teams ?? finishers.map((entry) => ({ ...entry, playerIds: [entry.playerId] }));
        const isLowest = howToWin === 'lowest-score';
        const expected = entries.map(({ playerIds, score, rank }) => {
          assert.ok(score !== null);
          const cards = match.selections.filter(({ playerId }) => playerIds.includes(playerId)).map(({ character }) => match.pool.find(({ slug }) => slug === character.characterId));
          assert.equal(cards.length, 3, where);
          const totals = ordersOf(cards).map((order) => order.reduce((sum, card, slot) => sum + card!.ratings[attributes[slot]!.key]! * attributes[slot]!.weight, 0));
          const best = isLowest ? Math.min(...totals) : Math.max(...totals);
          // Six times each number, so that the average of the six orders stays whole.
          const [all, reached, possible] = [totals.reduce((sum, total) => sum + total, 0), 6 * score, 6 * best];
          const share = possible === all ? 1 : (reached - all) / (possible - all);
          const placing = possible === all ? 100 : Math.max(0, Math.floor((100 * (reached - all)) / (possible - all)));
          return { playerIds, rank, score, best, share, placing };
        });

        assert.ok(explanation, where);
        assert.deepEqual(
          explanation.sides.map(({ playerIds, percent, best }) => ({ playerIds, placing: percent, best: isLowest ? 0 - best : best })),
          expected.map(({ playerIds, placing, best }) => ({ playerIds, placing, best })),
          where,
        );

        const winners = expected.filter(({ rank }) => rank === 1);
        const seconds = expected.filter(({ rank }) => rank === 2);
        const [winner] = winners;
        assert.ok(winner, where);
        const isBetter = (a: number, b: number) => (isLowest ? a < b : a > b);
        const cards = seconds.every(({ best }) => isBetter(winner.best, best));
        const placing = seconds.every((other) => winner.placing > other.placing);
        const isClose = winners.length > 1 || seconds.some(({ score }) => Math.abs(score - winner.score) < 50);
        const verdict = isClose
          ? 'close'
          : cards && placing
            ? 'cards-and-placing'
            : cards
              ? 'cards'
              : placing || seconds.every(({ share }) => winner.share > share)
                ? 'placing'
                : 'close';
        assert.equal(explanation.verdict, verdict, where);
        count(verdict);
        if (winners.length > 1) count('draw');
        if (match.players.some(({ status }) => status === 'forfeited')) count('a team with someone who left');
      }
    }
  }
  // Proof that the run covered the cases that matter.
  for (const what of ['cards-and-placing', 'cards', 'placing', 'close', 'draw', 'walkover', 'someone left early', 'a team with someone who left']) {
    assert.ok((seen.get(what) ?? 0) >= 10, `${what}: only ${seen.get(what) ?? 0}`);
  }
});

// --- When there is nothing to explain -------------------------------------------

test('there is no explanation after a walkover, or before the end', () => {
  const builds: Record<string, Build> = { a: flat(80), b: flat(60) };
  const walkover = finishedMatch(builds);
  walkover.results = modeOf('normal').buildResults(walkover, 'walkover');
  assert.equal(explainMatch(walkover), null);

  const unfinished = finishedMatch(builds);
  unfinished.results = null;
  assert.equal(explainMatch(unfinished), null);
});

test('a player who left a Normal match early is left out, and those who finished are compared', () => {
  // c would have been second, but left. So a is compared with b.
  const builds: Record<string, Build> = { a: [fighter, runner, thinker], b: [fighter, thinker, runner], c: flat(85) };
  const ids = ['a', 'b', 'c'];
  assert.deepEqual([placingsOf(finishedMatch(builds, { ids })), verdictOf(finishedMatch(builds, { ids }))], [['a 100%', 'c 100%', 'b 25%'], 'cards']);
  const match = finishedMatch(builds, { ids, forfeited: ['c'] });
  match.selections = match.selections.filter(({ playerId, attributeKey }) => playerId !== 'c' || attributeKey === 'speed');
  assert.deepEqual([placingsOf(match), verdictOf(match)], [['a 100%', 'b 25%'], 'placing']);

  // Someone who left with every slot filled has no score either.
  assert.deepEqual(placingsOf(finishedMatch(builds, { ids, forfeited: ['c'] })), ['a 100%', 'b 25%']);

  // In a team, the teammate filled every slot, so the team is compared as usual.
  const team = finishedMatch({ a: flat(80), c: flat(60) }, { mode: 'team-duel', ids: ['a', 'b', 'c', 'd'], forfeited: ['b'] });
  assert.deepEqual(placingsOf(team), ['a+b 100%', 'c+d 100%']);
});

test('there is no explanation when a restart brought other ratings or took a character out', () => {
  const builds: Record<string, Build> = { a: [fighter, runner, thinker], b: flat(60) };
  const gone = finishedMatch(builds);
  gone.pool = gone.pool.filter(({ slug }) => slug !== 'runner');
  assert.equal(explainMatch(gone), null);

  const changed = finishedMatch(builds);
  changed.pool = changed.pool.map((character) => (character.slug === 'runner' ? { ...character, ratingVersion: 2 } : character));
  assert.equal(explainMatch(changed), null);
});

// --- What decided the match -------------------------------------------------------

test('the winner had better cards, better placing or both', () => {
  // Both sides placed as well as possible, and a's cards are stronger.
  assert.equal(verdictOf(finishedMatch({ a: flat(80), b: flat(60) })), 'cards');
  // The same three cards.
  assert.equal(verdictOf(finishedMatch({ a: [fighter, runner, thinker], b: [fighter, thinker, runner] })), 'placing');
  const weaker: Build = [makeCharacter('x', 5, 50, 5), makeCharacter('y', 50, 5, 5), makeCharacter('z', 5, 5, 50)];
  assert.equal(verdictOf(finishedMatch({ a: [fighter, runner, thinker], b: weaker })), 'cards-and-placing');
});

test('with Lowest score, weaker cards are the better ones', () => {
  const howToWin = 'lowest-score';
  assert.equal(verdictOf(finishedMatch({ a: flat(80), b: flat(60) }, { howToWin })), 'cards');
  assert.equal(verdictOf(finishedMatch({ a: [runner, thinker, fighter], b: [fighter, runner, thinker] }, { howToWin })), 'placing');
});

test('a draw, or less than half a point between first and second, is too close to call', () => {
  assert.equal(verdictOf(finishedMatch({ a: flat(60), b: flat(60) })), 'close');
  // 1 more in iq is 20, and 1 more in strength is 50: exactly half a point, as players see it.
  assert.equal(verdictOf(finishedMatch({ a: flat(60, 60, 61), b: flat(60) })), 'close');
  assert.equal(verdictOf(finishedMatch({ a: flat(61, 60, 60), b: flat(60) })), 'cards');
  // First place is shared, however far behind third place is.
  assert.equal(verdictOf(finishedMatch({ a: flat(60), b: flat(60), c: flat(10) })), 'close');
});

test('when several share second place, the winner has to be ahead of them all', () => {
  // b placed its cards as well as possible, and c didn't. Both have 5,000.
  const b = flat(50);
  const c: Build = [fighter, thinker, runner];
  assert.deepEqual(placingsOf(finishedMatch({ a: flat(95), b, c })), ['a 100%', 'b 100%', 'c 25%']);
  assert.equal(verdictOf(finishedMatch({ a: flat(95), b, c })), 'cards', 'better placed than c, but not than b');
  // These cards are better than b's but not than c's, and this order is better than c's but not than b's.
  const a: Build = [makeCharacter('p', 80, 60, 60), makeCharacter('q', 60, 40, 70), makeCharacter('r', 60, 70, 40)];
  const match = finishedMatch({ a, b, c });
  assert.equal(match.results?.ranking[0]?.playerId, 'a');
  assert.equal(verdictOf(match), 'close');
});

test('when both show 0%, the exact placing still says who placed better', () => {
  // Both did worse than random. b's cards are stronger, but it placed them far worse.
  const strong: Build = [makeCharacter('x', 0, 100, 100), makeCharacter('y', 100, 0, 100), makeCharacter('z', 100, 100, 0)];
  const match = finishedMatch({ a: [runner, fighter, thinker], b: strong });
  assert.deepEqual(placingsOf(match), ['a 0%', 'b 0%']);
  assert.equal(verdictOf(match), 'placing');
});

test('a Clash can be won with weaker cards and worse placing, because the rounds decide it', () => {
  // a wins speed and iq by 10 each, and loses strength by 90.
  const builds: Record<string, Build> = { a: flat(10, 60, 60), b: flat(100, 50, 50) };
  const match = finishedMatch(builds, { howToWin: 'clash' });
  assert.deepEqual(match.results?.winnerIds, ['a']);
  assert.deepEqual(placingsOf(match), ['a 0%', 'b 100%']);
  assert.equal(verdictOf(match), 'close');
  assert.equal(verdictOf(finishedMatch(builds)), 'cards-and-placing', 'by the score, b wins');
});

// --- Luck -----------------------------------------------------------------------

test('the luck labels: the lowest 10%, the next 20%, the middle 40%, the next 20% and the top 10%', () => {
  assert.equal(luckLabels.reduce((sum, { share }) => sum + share, 0), 100);
  const strengths = Array.from({ length: 1_000 }, (_, index) => index);
  const labels = strengths.map((strength) => findLuck(strength, strengths));
  const expected = [
    ...Array.from({ length: 100 }, () => 'very-unlucky'),
    ...Array.from({ length: 200 }, () => 'unlucky'),
    ...Array.from({ length: 400 }, () => 'average'),
    ...Array.from({ length: 200 }, () => 'lucky'),
    ...Array.from({ length: 100 }, () => 'very-lucky'),
  ];
  assert.deepEqual(labels, expected);
  assert.equal(findLuck(-1, strengths), 'very-unlucky');
  assert.equal(findLuck(1_000, strengths), 'very-lucky');
});

test('cards that are as strong as all the others are average', () => {
  assert.equal(findLuck(500, Array.from({ length: 50 }, () => 500)), 'average');
});

test('with Lowest score, weak cards are the lucky ones', () => {
  const pool = Array.from({ length: 101 }, (_, rating) => makeCharacter(`c${rating}`, rating, rating, rating));
  const strengthsFor = (howToWin: WinRuleKey) => {
    const match = finishedMatch({ a: flat(10), b: flat(90) }, { howToWin });
    match.pool = pool;
    const deal = makeDealer(match, seededRandom(4));
    return Array.from({ length: 500 }, deal);
  };
  const luckOf = (howToWin: WinRuleKey) => {
    const explanation = explainMatch(finishedMatch({ a: flat(10), b: flat(90) }, { howToWin }));
    assert.ok(explanation);
    return describeResult(explanation, strengthsFor(howToWin)).sides.map(({ playerIds, luck }) => `${playerIds.join()} ${luck}`);
  };
  assert.deepEqual(luckOf('highest-score'), ['b very-lucky', 'a very-unlucky']);
  assert.deepEqual(luckOf('clash'), ['b very-lucky', 'a very-unlucky']);
  assert.deepEqual(luckOf('lowest-score'), ['a very-lucky', 'b very-unlucky']);
});

test('one side of a match gets every second, third or fourth card of the decks', () => {
  const deck = ['a', 'b', 'c', 'd', 'e'];
  const random = seededRandom(5);
  for (let round = 0; round < 500; round += 1) {
    // Enough cards for everyone: all different.
    assert.equal(new Set(dealToOneSide(deck, 5, 1, random)).size, 5);
    // 3 sides and 5 cards a deck: this side gets the 1st, 4th, 7th, 10th and 13th card, so
    // two from the first deck, two from the second and one from the third.
    const cards = dealToOneSide(deck, 5, 3, random);
    assert.equal(new Set(cards.slice(0, 2)).size, 2, 'the same card twice from one deck');
    assert.equal(new Set(cards.slice(2, 4)).size, 2, 'the same card twice from one deck');
  }
  assert.deepEqual(deck, ['a', 'b', 'c', 'd', 'e'], 'the deck itself stays as it was');
  assert.deepEqual(dealToOneSide(['only'], 3, 4, random), ['only', 'only', 'only']);
});

test('dealing is fair: every card comes up as often in every place', () => {
  const deck = ['a', 'b', 'c', 'd'];
  const random = seededRandom(6);
  const seen = new Map<string, number>();
  for (let round = 0; round < 8_000; round += 1) {
    for (const [place, card] of dealToOneSide(deck, 3, 2, random).entries()) seen.set(`${place}${card}`, (seen.get(`${place}${card}`) ?? 0) + 1);
  }
  assert.equal(seen.size, 12);
  for (const [what, times] of seen) assert.ok(Math.abs(times - 2_000) < 200, `${what} came up ${times} times`);
});

test('real matches get each label about as often as it should, also when the deck runs out', () => {
  const random = seededRandom(7);
  const eight = Array.from({ length: 8 }, (_, index) => ({ key: `a${index}`, name: `A${index}`, description: '', weight: 5 + index * 2 }));
  // 4 players with 8 slots each take 32 cards. That is most of 40 characters, but more than
  // three decks of 10, so then a side often has the same character twice.
  for (const size of [40, 10]) {
    const pool = Array.from({ length: size }, (_, index) => ({
      ...makeCharacter(`c${index}`, 0, 0, 0),
      ratings: Object.fromEntries(eight.map(({ key }) => [key, random(101)])),
    }));
    const players = ['a', 'b', 'c', 'd'].map((playerId, seat) => ({ playerId, seat }));
    const start = () => startMatch({ players, attributes: eight, pool, turnSeconds: 10 }, startTime, random);
    const strengths = Array.from({ length: 2_000 }, makeDealer(start(), random));
    const seen = new Map<string, number>();
    for (let round = 0; round < 500; round += 1) {
      const match = start();
      while (match.turn) completeTurn(match, { source: 'auto', turnId: match.turn.turnId }, match.turn.deadlineAt!, random);
      const explanation = explainMatch(match);
      assert.ok(explanation);
      for (const { luck } of describeResult(explanation, strengths).sides) seen.set(luck!, (seen.get(luck!) ?? 0) + 1);
    }
    for (const { key, share } of luckLabels) {
      const percent = (seen.get(key) ?? 0) / 20; // of 2,000 sides
      assert.ok(Math.abs(percent - share) < 4, `${key} with ${size} characters: ${percent}% instead of ${share}%`);
    }
  }
});

test('matches share their random cards only when those would be just as strong', () => {
  const make = (options: Partial<Parameters<typeof startMatch>[0]> = {}) => {
    const pool = Array.from({ length: 12 }, (_, index) => makeCharacter(`c${index}`, 50, 50, 50));
    const players = ['a', 'b'].map((playerId, seat) => ({ playerId, seat }));
    return startMatch({ players, attributes, pool, turnSeconds: 10, ...options }, startTime, first);
  };
  const key = dealerKeyOf(make());
  assert.equal(dealerKeyOf(make({ turnSeconds: 20 })), key);
  assert.equal(dealerKeyOf(make({ howToWin: 'clash' })), key, 'a Clash needs high ratings too');

  assert.notEqual(dealerKeyOf(make({ howToWin: 'lowest-score' })), key);
  assert.notEqual(dealerKeyOf(make({ pool: make().pool.slice(1) })), key);
  assert.notEqual(dealerKeyOf(make({ players: ['a', 'b', 'c'].map((playerId, seat) => ({ playerId, seat })) })), key);
  assert.notEqual(dealerKeyOf(make({ attributes: attributes.map((attribute, index) => ({ ...attribute, weight: [40, 40, 20][index]! })) })), key);
});

// --- What players see ---------------------------------------------------------------

test('players get only the percentage, the label and the kind of sentence', () => {
  const explanation = explainMatch(finishedMatch({ a: flat(80), b: flat(60) }));
  assert.ok(explanation);
  assert.deepEqual(describeResult(explanation, [7_000]), {
    sides: [
      { playerIds: ['a'], placing: 100, luck: 'very-lucky' },
      { playerIds: ['b'], placing: 100, luck: 'very-unlucky' },
    ],
    verdict: 'cards',
  });
  assert.deepEqual(
    describeResult(explanation, null).sides.map(({ luck }) => luck),
    [null, null],
  );
});

test('only Normal and Team duel deal the cards, so only they have luck', () => {
  for (const { mode, seats } of shapes) {
    const match = playRandomMatch(1, { mode, seats }, 'highest-score');
    assert.equal(hasDealtCards(match), mode === 'normal' || mode === 'team-duel', mode);
    assert.equal(isTeamMatch(match), modeOf(mode).hasTeams(seats));
  }
});
