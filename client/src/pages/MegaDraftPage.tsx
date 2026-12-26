import type { RoomState } from '@anime-draft/shared';
import { useRef, useState, type CSSProperties } from 'react';
import { ActionButton } from '../components/ActionButton.tsx';
import { CardBack } from '../components/CardBack.tsx';
import { CardView } from '../components/CardView.tsx';
import { CharacterCard, cardShape, type Character } from '../components/CharacterCard.tsx';
import { Flights, isTaken } from '../components/Flight.tsx';
import { Friends, OwnBuild } from '../components/Friends.tsx';
import { Hand } from '../components/Hand.tsx';
import { MegaStatus } from '../components/MegaStatus.tsx';
import { News } from '../components/News.tsx';
import { OpenCards, takerOf } from '../components/OpenCards.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { Problem } from '../components/Problem.tsx';
import { useAction } from '../components/useAction.ts';
import { useRoom } from '../room/useRoom.ts';
import { megaMoon } from '../scene/moon.ts';
import { useMedia } from '../scene/useMedia.ts';

type MegaDraftPageProps = { state: RoomState; myId: string };

/** The square for the moon, from the numbers that moon.ts puts the moon in. */
const moonSizes: CSSProperties & Record<'--box' | '--box-tablet' | '--box-short', string> = {
  '--box': `${megaMoon.phone.box}px`,
  '--box-tablet': `${megaMoon.tablet.box}px`,
  '--box-short': `${megaMoon.sideways.box}px`,
};

/**
 * A Mega draft: 30 open cards, and each turn the player takes one of them into a free
 * attribute. On a laptop you choose a card, which then stands large in front of the moon,
 * and then a slot. In a smaller window a card opens in a panel with your free attributes.
 * The page never scrolls. Its paddings belong to megaMoon in moon.ts.
 */
export function MegaDraftPage({ state, myId }: MegaDraftPageProps) {
  const { config } = useRoom();
  const isWide = useMedia('(min-width: 1024px)');
  // Full slots from tablets up. A phone, also held sideways, shows each build as one row.
  const hasSlots = useMedia('(min-width: 1024px), (min-width: 620px) and (min-height: 500px)');
  const [chosenId, setChosenId] = useState<string | null>(null);
  const panel = useRef<HTMLDialogElement>(null);
  const statusHeading = useRef<HTMLHeadingElement>(null);
  // The kanji and the short labels aren't a part of the match, so they come from the config. It may still be loading.
  const kanjiOf = (key: string) => config?.attributes.find((attribute) => attribute.key === key)?.kanji ?? '';
  const shortOf = (key: string) => config?.attributes.find((attribute) => attribute.key === key)?.short ?? '';
  const { turn } = state;
  const chosen = state.openCards?.find(({ characterId }) => characterId === chosenId) ?? null;
  const taker = chosen && takerOf(state, myId, chosen.characterId);
  // On a laptop the card you placed leaves the middle. One that someone else took stays there, marked.
  const shown = taker?.name === 'You' ? null : chosen;
  const placeable = shown && !taker ? shown : null;

  function choose(card: Character) {
    setChosenId(card.characterId);
    if (!isWide) panel.current?.showModal();
  }

  return (
    <div className="absolute inset-x-0 top-0" style={moonSizes}>
      <PageHeading className="sr-only">Mega draft</PageHeading>
      <div className="grid h-svh min-h-[540px] grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-1 p-2 [grid-template-areas:'status'_'other'_'cards'_'mine'] tablet:grid-rows-[auto_auto_minmax(0,1fr)_23svh] tablet:gap-3 tablet:p-6 desktop:min-h-[560px] desktop:grid-cols-[minmax(0,1fr)_30svh_minmax(0,1fr)] desktop:grid-rows-[auto_auto_minmax(0,1fr)_25svh] desktop:gap-x-8 desktop:gap-y-4 desktop:px-[26px] desktop:pt-5 desktop:pb-[22px] desktop:[grid-template-areas:'cards_card_status'_'cards_card_other'_'cards_card_news'_'mine_mine_mine'] short:min-h-[300px] short:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] short:grid-rows-[auto_minmax(0,1fr)_auto] short:gap-2 short:p-2 short:[grid-template-areas:'status_status'_'cards_cards'_'other_mine']">
        <div data-region="status" className="[grid-area:status] desktop:w-[400px] desktop:max-w-full desktop:justify-self-end">
          <MegaStatus state={state} myId={myId} chosen={isWide ? placeable : null} isWide={isWide} heading={statusHeading} />
        </div>
        <div data-region="other" className="[grid-area:other] desktop:w-[400px] desktop:max-w-full desktop:justify-self-end">
          <Friends state={state} myId={myId} kanjiOf={kanjiOf} shortOf={shortOf} />
        </div>
        <div data-region="cards" className="min-h-0 [grid-area:cards]">
          <OpenCards state={state} myId={myId} chosenId={isWide ? (shown?.characterId ?? null) : undefined} onChoose={choose} />
        </div>
        {isWide && (
          <div data-region="card" className="min-h-0 [grid-area:card]">
            <ChosenCard state={state} myId={myId} card={shown} />
          </div>
        )}
        <div data-region="mine" className="min-h-0 [grid-area:mine]">
          {hasSlots ? (
            // The key gives every turn new buttons, without the last turn's error.
            <Hand key={turn?.turnId ?? 0} state={state} turn={turn} myId={myId} card={isWide ? placeable : null} kanjiOf={kanjiOf} nextFocus={statusHeading} />
          ) : (
            <OwnBuild state={state} myId={myId} kanjiOf={kanjiOf} shortOf={shortOf} />
          )}
        </div>
        {/* Only a laptop has room for it. Elsewhere a screen reader still hears it, and the rows show the same. */}
        <div className="max-desktop:sr-only desktop:w-[400px] desktop:max-w-full desktop:justify-self-end desktop:[grid-area:news]">
          <News state={state} myId={myId} />
        </div>
      </div>
      {!isWide && <CardView state={state} myId={myId} card={chosen} dialog={panel} kanjiOf={kanjiOf} />}
      <Flights state={state} isFromOpenCards />
    </div>
  );
}

/**
 * On a laptop: the open card you chose, large in front of the moon, or the back of a card.
 * One that someone took is faded, with who took it. While your teammate picks, you can
 * suggest it to them from here.
 */
function ChosenCard({ state, myId, card }: { state: RoomState; myId: string; card: Character | null }) {
  const { isConnected, suggestCard } = useRoom();
  const { problem, run } = useAction();
  const { turn } = state;
  const taker = card && takerOf(state, myId, card.characterId);
  const canSuggest = card !== null && !taker && turn !== null && !isTaken(state, turn) && turn.suggesterIds.includes(myId);
  const isMySuggestion = card !== null && turn?.suggestedCard?.characterId === card.characterId && turn.suggestedCard.playerId === myId;

  return (
    <div className="flex h-full flex-col items-center justify-center gap-3">
      <div className={`min-h-0 w-full flex-1 ${taker ? 'opacity-50' : ''}`}>
        {card ? (
          <CharacterCard key={card.characterId} character={card} />
        ) : (
          <div aria-hidden className="grid size-full place-items-center [container-type:size]">
            <CardBack className={cardShape} />
          </div>
        )}
      </div>
      {taker && (
        <p role="status" className="m-0 text-center font-bold">
          {taker.name} took it for {taker.attribute}.
        </p>
      )}
      {canSuggest && card && turn && (
        <ActionButton
          type="button"
          aria-pressed={isMySuggestion}
          disabled={!isConnected}
          onClick={() => void run(() => suggestCard(turn.turnId, isMySuggestion ? null : card.characterId))}
        >
          {isMySuggestion ? 'Take back suggestion' : 'Suggest this card'}
        </ActionButton>
      )}
      <div className="font-bold text-highlight empty:hidden">
        <Problem text={problem} />
      </div>
    </div>
  );
}
