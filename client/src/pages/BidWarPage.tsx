import type { RoomState, RoundState } from '@anime-draft/shared';
import { useRef } from 'react';
import { BidPanel } from '../components/BidPanel.tsx';
import { BidStatus } from '../components/BidStatus.tsx';
import { Friends, OwnBuild } from '../components/Friends.tsx';
import { Hand } from '../components/Hand.tsx';
import { News } from '../components/News.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { PlaceButtons } from '../components/PlaceButtons.tsx';
import { RoundCards } from '../components/RoundCards.tsx';
import { RoundFlights } from '../components/RoundFlights.tsx';
import { characterOfSide, sidesFor, sideStateOf } from '../components/rounds.ts';
import { useRoom } from '../room/useRoom.ts';
import { useMedia } from '../scene/useMedia.ts';

type BidWarPageProps = { state: RoomState; round: RoundState; myId: string };

/**
 * A Bid war: each round has one open and one face-down card. Both sides bid in secret, the
 * higher bid picks first, and then both place their card. On phones everything stands in one
 * column, on tablets the bids are beside the cards unless the tablet is tall, and on a laptop
 * the cards and bids are in the middle, in front of the moon. The page never scrolls.
 */
export function BidWarPage({ state, round, myId }: BidWarPageProps) {
  const { config, sideState, lockChoice, suggestChoice } = useRoom();
  const isWide = useMedia('(min-width: 1024px)');
  // A phone held sideways has no room for slots, so there each build is a row and the slots are buttons beside the cards.
  const isSideways = useMedia('(min-width: 620px) and (max-width: 1023.98px) and (max-height: 499.98px)');
  const statusHeading = useRef<HTMLHeadingElement>(null);
  // The kanji and the short labels aren't a part of the match, so they come from the config. It may still be loading.
  const kanjiOf = (key: string) => config?.attributes.find((attribute) => attribute.key === key)?.kanji ?? '';
  const shortOf = (key: string) => config?.attributes.find((attribute) => attribute.key === key)?.short ?? '';

  const { mine } = sidesFor(round, myId);
  const secret = sideStateOf(sideState, state, round);
  const card = characterOfSide(round, mine);
  const suggestion = secret?.suggestion;
  const isPlacing = round.step === 'place' && !mine.isDone;
  const place = (attributeKey: string) => lockChoice(round.stepId, { step: 'place', attributeKey });
  const suggestSlot = (attributeKey: string | null) => suggestChoice(round.stepId, attributeKey === null ? null : { step: 'place', attributeKey });

  // Placing a card works like a turn for the slots: the same buttons, and the same suggestions.
  const turn: RoomState['turn'] = isPlacing
    ? {
        turnId: round.stepId,
        playerId: mine.playerId,
        character: null,
        availableAttributes: mine.availableAttributes,
        remainingMs: round.remainingMs,
        paused: round.paused,
        suggesterIds: mine.suggesterIds,
        suggestion: suggestion?.choice.step === 'place' ? { playerId: suggestion.playerId, attributeKey: suggestion.choice.attributeKey } : null,
        suggestedCard: null,
      }
    : null;

  // The slot you locked in shows your card at once, on this side's pages only.
  const isFilled = state.selections.some(({ playerId, attributeKey }) => mine.playerIds.includes(playerId) && attributeKey === secret?.slot);
  const withMyCard: RoomState =
    secret?.slot && card && !isFilled
      ? { ...state, selections: [...state.selections, { turnId: 2 * round.number, playerId: mine.playerId, attributeKey: secret.slot, character: card, source: 'manual' }] }
      : state;

  return (
    <div className="absolute inset-x-0 top-0">
      <PageHeading className="sr-only">Bid war</PageHeading>
      <div className="grid h-svh min-h-[580px] grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto_22svh] gap-1 p-2 [grid-template-areas:'status'_'other'_'cards'_'bids'_'mine'] tablet:min-h-[540px] tablet:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] tablet:grid-rows-[auto_auto_minmax(0,1fr)_max(21svh,126px)] tablet:gap-2 tablet:p-6 tall:gap-3 tablet:[grid-template-areas:'status_status'_'other_other'_'cards_bids'_'mine_mine'] tall:grid-rows-[auto_auto_minmax(0,1fr)_auto_21svh] tall:[grid-template-areas:'status_status'_'other_other'_'cards_cards'_'bids_bids'_'mine_mine'] desktop:min-h-[560px] desktop:grid-cols-[minmax(312px,1fr)_minmax(0,520px)_minmax(312px,1fr)] desktop:grid-rows-[auto_minmax(0,1fr)_auto_25svh] desktop:gap-x-6 desktop:gap-y-3 desktop:px-[26px] desktop:pt-5 desktop:pb-[22px] desktop:[grid-template-areas:'other_cards_status'_'news_cards_status'_'news_bids_status'_'mine_mine_mine'] short:min-h-[300px] short:grid-rows-[auto_minmax(0,1fr)_auto] short:gap-2 short:p-2 short:[grid-template-areas:'status_status'_'cards_bids'_'other_mine']">
        <div data-region="status" className="min-w-0 [grid-area:status] desktop:w-[400px] desktop:max-w-full desktop:justify-self-end">
          <BidStatus state={state} round={round} myId={myId} secret={secret} isWide={isWide} heading={statusHeading} />
        </div>
        <div data-region="other" className="min-w-0 [grid-area:other]">
          <Friends state={state} myId={myId} kanjiOf={kanjiOf} shortOf={shortOf} />
        </div>
        <div data-region="cards" className="min-h-0 min-w-0 [grid-area:cards]">
          <RoundCards state={state} round={round} myId={myId} secret={secret} isWide={isWide} nextFocus={statusHeading} />
        </div>
        <div data-region="bids" className="min-w-0 self-end [grid-area:bids] short:self-start">
          <BidPanel state={state} round={round} myId={myId} secret={secret} nextFocus={statusHeading} />
          {isSideways && turn && <PlaceButtons key={round.stepId} state={state} turn={turn} myId={myId} shortOf={shortOf} onTake={place} onSuggest={suggestSlot} nextFocus={statusHeading} />}
        </div>
        <div data-region="mine" className="min-h-0 min-w-0 [grid-area:mine]">
          {isSideways ? (
            <OwnBuild state={withMyCard} myId={myId} kanjiOf={kanjiOf} shortOf={shortOf} />
          ) : (
            // The key gives every step new buttons, without the last one's error.
            <Hand key={round.stepId} state={withMyCard} turn={turn} myId={myId} card={card} kanjiOf={kanjiOf} nextFocus={statusHeading} onTake={place} onSuggest={suggestSlot} />
          )}
        </div>
        {/* Only a laptop has room for it. Elsewhere a screen reader still hears it, and the builds show the same. */}
        <div className="max-desktop:sr-only desktop:[grid-area:news]">
          <News state={state} myId={myId} />
        </div>
      </div>
      <RoundFlights state={state} />
    </div>
  );
}
