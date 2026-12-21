import type { RoomState } from '@anime-draft/shared';
import { CharacterPicture } from './CharacterPicture.tsx';
import { landingMark } from './Flight.tsx';
import { PlayerStatus } from './PlayerStatus.tsx';

type FriendsProps = { state: RoomState; myId: string; kanjiOf: (key: string) => string };

/** What everyone else has picked so far: one row for each friend, with a small cell for each attribute. */
export function Friends({ state, myId, kanjiOf }: FriendsProps) {
  const { players, attributes, selections, turn } = state;
  return (
    <section aria-label="Your friends" className="bg-card py-1.5 short:py-1 desktop:max-w-[460px] desktop:py-2">
      <h2 className="sr-only">Your friends</h2>
      {players
        .filter(({ playerId }) => playerId !== myId)
        .map((player) => {
          const picks = selections.filter(({ playerId }) => playerId === player.playerId);
          const isPicking = turn?.playerId === player.playerId;
          const isHere = player.status === 'active' && player.connection === 'connected';
          return (
            <section
              key={player.playerId}
              aria-label={player.username}
              className={`px-3 py-1 tablet:max-desktop:grid tablet:max-desktop:grid-cols-[200px_minmax(0,1fr)] tablet:max-desktop:items-center tablet:max-desktop:gap-3 short:block short:px-2 short:py-0.5 desktop:px-4 desktop:py-2 ${isPicking ? 'bg-highlight text-bg' : ''}`}
            >
              <div className="mb-1 flex items-baseline justify-between gap-x-3 leading-tight tablet:max-desktop:mb-0 tablet:max-desktop:block short:mb-0.5 short:flex">
                <h3 className="min-w-0 truncate font-body text-[14px] font-bold desktop:text-[16px]">{player.username}</h3>
                <div className={`shrink-0 text-[13px] ${isPicking ? '' : 'text-text-2'}`}>
                  {!isHere && <PlayerStatus player={player} />}
                  {isHere && <p>{isPicking ? 'Picking' : `${picks.length} of ${attributes.length}`}</p>}
                </div>
              </div>
              {/* Only the pictures fade when someone is out. Their name and "Forfeited" must stay easy to read. */}
              <ul className={`grid auto-cols-[minmax(0,1fr)] grid-flow-col gap-[3px] desktop:gap-1 ${player.status === 'forfeited' ? 'opacity-50' : ''}`}>
                {attributes.map(({ key, name }) => {
                  const pick = picks.find(({ attributeKey }) => attributeKey === key);
                  const text = `${name}: ${pick ? pick.character.name : 'empty'}${pick?.source === 'auto' ? ' (picked by the server)' : ''}`;
                  return (
                    <li
                      key={key}
                      data-landing={landingMark(player.playerId, key)}
                      title={text}
                      className={`relative h-[25px] border-b-[3px] tablet:h-[38px] short:h-[clamp(20px,6svh,25px)] bg-bg-2 ${pick ? 'border-purple' : 'border-mute'}`}
                    >
                      <span className="sr-only">{text}</span>
                      {pick ? (
                        <CharacterPicture character={pick.character} shape="face" />
                      ) : (
                        <span aria-hidden className="grid size-full place-items-center font-display text-[13px] leading-none text-line desktop:text-[17px]">
                          {kanjiOf(key)}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
    </section>
  );
}
