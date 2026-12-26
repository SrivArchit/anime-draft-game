import type { RoomState } from '@anime-draft/shared';
import { useRef } from 'react';
import { ArrivingCard } from '../components/ArrivingCard.tsx';
import { Flights, isTaken } from '../components/Flight.tsx';
import { Friends } from '../components/Friends.tsx';
import { Hand } from '../components/Hand.tsx';
import { News } from '../components/News.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { ReactionButton } from '../components/Reactions.tsx';
import { TurnPanel } from '../components/TurnPanel.tsx';
import { useRoom } from '../room/useRoom.ts';

type DraftPageProps = { state: RoomState; turn: NonNullable<RoomState['turn']>; myId: string };

/**
 * The card stands in front of the moon, so moon.ts and the sizes here belong together.
 * In a narrow window every row below the friends has a fixed height. So nothing moves
 * from turn to turn, and the card stands at the same place with any number of friends.
 */
export function DraftPage({ state, turn, myId }: DraftPageProps) {
  const { config } = useRoom();
  const turnHeading = useRef<HTMLHeadingElement>(null);
  // The kanji and the short labels aren't a part of the match, so they come from the config. It may still be loading.
  const kanjiOf = (key: string) => config?.attributes.find((attribute) => attribute.key === key)?.kanji ?? '';
  const shortOf = (key: string) => config?.attributes.find((attribute) => attribute.key === key)?.short ?? '';
  // Normal and Team duel deal a card every turn. A Mega draft has its own page.
  const { character } = turn;
  if (!character) return null;

  return (
    <div className="absolute inset-x-0 top-0">
      <PageHeading className="sr-only">Draft</PageHeading>
      <div className="grid h-svh min-h-[600px] grid-cols-[minmax(0,54fr)_minmax(0,46fr)] grid-rows-[auto_minmax(0,1fr)_40px_34svh] gap-x-2.5 gap-y-1.5 p-2 [grid-template-areas:'friends_friends'_'card_turn'_'news_news'_'hand_hand'] tablet:gap-x-6 tablet:gap-y-3 tablet:grid-rows-[auto_minmax(0,1fr)_40px_31svh] tablet:p-6 desktop:min-h-[560px] desktop:grid-cols-[minmax(0,1fr)_36svh_minmax(0,1fr)] desktop:grid-rows-[auto_minmax(0,1fr)_32.2svh] desktop:gap-x-8 desktop:gap-y-4 desktop:px-[26px] desktop:pt-5 desktop:pb-[22px] desktop:[grid-template-areas:'friends_card_turn'_'friends_card_news'_'hand_hand_hand'] short:min-h-[310px] short:grid-cols-[minmax(0,1fr)_30svh_minmax(0,1fr)] short:grid-rows-[minmax(0,1fr)_auto_43svh] short:gap-x-3 short:gap-y-1.5 short:p-2 short:[grid-template-areas:'friends_card_turn'_'friends_card_news'_'hand_hand_hand']">
        <div data-region="turn" className="flex min-h-0 flex-col justify-center [grid-area:turn] max-tablet:justify-end tablet:max-desktop:[container-type:size] short:justify-start short:[container-type:normal] desktop:w-[330px] desktop:max-w-full desktop:justify-self-end">
          <TurnPanel state={state} turn={turn} character={character} myId={myId} heading={turnHeading} />
        </div>
        <div data-region="card" className="flex min-h-0 items-end [grid-area:card]">
          {/* This box stands still while the card in it arrives, so a flight can start from it. */}
          <div data-take-off className="size-full max-desktop:max-h-[46svh]">
            {!isTaken(state, turn) && <ArrivingCard key={turn.turnId} character={character} />}
          </div>
        </div>
        <div data-region="hand" className="[grid-area:hand]">
          {/* The key gives every turn new buttons, without the last turn's error. */}
          <Hand key={turn.turnId} state={state} turn={turn} myId={myId} card={character} kanjiOf={kanjiOf} nextFocus={turnHeading} />
        </div>
        {/* Below a laptop's width the reactions button ends the news line, under the turn panel. With four players
            a phone has no room above that panel, and the panel itself is full. On a laptop it is beside Leave. */}
        <div data-region="news" className="[grid-area:news] max-desktop:flex max-desktop:items-end max-desktop:justify-between max-desktop:gap-2 max-desktop:self-end desktop:w-[330px] desktop:max-w-full desktop:justify-self-end">
          <News state={state} myId={myId} />
          <ReactionButton className="desktop:hidden" />
        </div>
        <div data-region="friends" className="[grid-area:friends]">
          <Friends state={state} myId={myId} kanjiOf={kanjiOf} shortOf={shortOf} />
        </div>
      </div>
      <Flights state={state} />
    </div>
  );
}
