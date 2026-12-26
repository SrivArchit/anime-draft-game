import type { RoomState } from '@anime-draft/shared';
import { CharacterPicture } from './CharacterPicture.tsx';
import { landingMark } from './Flight.tsx';
import { PlayerStatus } from './PlayerStatus.tsx';
import { ReactionBubbles } from './Reactions.tsx';
import { buildKey, hasTeams, namesOf, playersOf, teamOf, teams } from './teams.ts';

type FriendsProps = { state: RoomState; myId: string; kanjiOf: (key: string) => string; shortOf: (key: string) => string };
type Player = RoomState['players'][number];

const isHere = ({ status, connection }: Player): boolean => status === 'active' && connection === 'connected';

/** One row of the friends' area: a friend's build, or in a Team duel the other team's. */
type Row = { key: string; name: string; builders: Player[]; isTeam: boolean };

/**
 * What everyone else has picked so far: one row for each friend, with a small cell for each
 * attribute. In a Team duel, one row for the other team, named by its number and players.
 */
export function Friends({ state, myId, kanjiOf, shortOf }: FriendsProps) {
  const { players } = state;
  const myTeam = teamOf(state, myId);
  const rows: Row[] = hasTeams(state)
    ? teams
        .filter((team) => team !== myTeam)
        .map((team) => {
          const builders = playersOf(state, team);
          return { key: `team ${team}`, name: `Team ${team} · ${namesOf(builders)}`, builders, isTeam: true };
        })
    : players.filter(({ playerId }) => playerId !== myId).map((player) => ({ key: player.playerId, name: player.username, builders: [player], isTeam: false }));
  const title = myTeam === null ? 'Your friends' : 'The other team';
  // Three rows leave a short phone little room for the turn panel below them, so they sit closer there.
  const closeRows = rows.length > 2 ? 'max-tablet:[@media(height<760px)]:[&>section]:py-0.5' : '';

  return (
    <section aria-label={title} className={`bg-card py-1.5 short:py-1 desktop:max-w-[460px] desktop:py-2 ${closeRows}`}>
      <h2 className="sr-only">{title}</h2>
      {rows.map((row) => (
        <FriendRow key={row.key} state={state} row={row} kanjiOf={kanjiOf} shortOf={shortOf} />
      ))}
    </section>
  );
}

/**
 * In a Mega draft below a laptop's width: your own build, or your team's, as one row like a
 * friend's. The open cards take the room that the slots have in the other modes.
 */
export function OwnBuild({ state, myId, kanjiOf, shortOf }: FriendsProps) {
  const myTeam = teamOf(state, myId);
  const builders = myTeam === null ? state.players.filter(({ playerId }) => playerId === myId) : playersOf(state, myTeam);
  const name = myTeam === null ? 'Your build' : `Your team · ${namesOf(builders)}`;
  return (
    <div className="bg-card py-1.5 short:py-1">
      <FriendRow state={state} row={{ key: buildKey(state, myId), name, builders, isTeam: myTeam !== null }} kanjiOf={kanjiOf} shortOf={shortOf} />
    </div>
  );
}

type FriendRowProps = { state: RoomState; row: Row; kanjiOf: (key: string) => string; shortOf: (key: string) => string };

function FriendRow({ state, row, kanjiOf, shortOf }: FriendRowProps) {
  const { attributes, selections, turn } = state;
  const { name, builders, isTeam } = row;
  const builderIds = builders.map(({ playerId }) => playerId);
  const picks = selections.filter(({ playerId }) => builderIds.includes(playerId));
  const picker = builders.find(({ playerId }) => playerId === turn?.playerId);
  // Whose connection to show: the picker's first, because a paused turn waits for them.
  const away = [picker, ...builders].find((player) => player && !isHere(player));
  const landing = buildKey(state, builderIds[0] ?? row.key);
  const placerOf = (playerId: string) => builders.find((player) => player.playerId === playerId)?.username ?? '';
  // A suggestion to this team's picker, which everyone may see.
  const suggestion = turn?.suggestion && builderIds.includes(turn.playerId) ? turn.suggestion : null;

  function describe() {
    // The turn panel says which of a team's players it is.
    if (picker && isHere(picker)) return <p>Picking</p>;
    if (!away) return <p>{`${picks.length} of ${attributes.length}`}</p>;
    if (!isTeam) return <PlayerStatus player={away} />;
    return (
      <div className="flex gap-1">
        <span>{away.username}:</span>
        <PlayerStatus player={away} />
      </div>
    );
  }

  return (
    <section
      aria-label={name}
      className={`px-3 py-1 tablet:max-desktop:grid tablet:max-desktop:grid-cols-[200px_minmax(0,1fr)] tablet:max-desktop:items-center tablet:max-desktop:gap-3 short:block short:px-2 short:py-0.5 desktop:px-4 desktop:py-2 ${picker ? 'bg-highlight text-bg' : ''}`}
    >
      <div className="mb-1 flex items-baseline justify-between gap-x-3 leading-tight tablet:max-desktop:mb-0 tablet:max-desktop:block short:mb-0.5 short:flex">
        {/* An emoji pops up beside the name. In a team's row it says who sent it. */}
        <div className="flex min-w-0 items-center gap-1.5">
          <h3 className="min-w-0 truncate font-body text-[14px] font-bold desktop:text-[16px]">{name}</h3>
          <ReactionBubbles playerIds={builderIds} withNames={isTeam} />
        </div>
        <div className={`shrink-0 text-[13px] ${picker ? '' : 'text-text-2'}`}>{describe()}</div>
      </div>
      {/* Only the pictures fade when someone is out. Their name and "Forfeited" must stay easy to read. */}
      <ul
        className={`grid auto-cols-[minmax(0,1fr)] grid-flow-col gap-[3px] ${builders.every(({ status }) => status === 'forfeited') ? 'opacity-50' : ''}`}
      >
        {attributes.map(({ key, name: attribute }) => {
          const pick = picks.find(({ attributeKey }) => attributeKey === key);
          const byServer = pick?.source === 'auto' ? ' (picked by the server)' : '';
          const placed = pick && isTeam ? `, placed by ${placerOf(pick.playerId)}` : '';
          const isSuggested = !pick && suggestion?.attributeKey === key;
          const suggested = isSuggested ? `, suggested by ${placerOf(suggestion.playerId)}` : '';
          const text = `${attribute}: ${pick ? pick.character.name : 'empty'}${byServer}${placed}${suggested}`;
          return (
            <li
              key={key}
              data-landing={landingMark(landing, key)}
              title={text}
              className={`relative h-[25px] border-b-[3px] tablet:h-[38px] short:h-[clamp(20px,6svh,25px)] bg-bg-2 [container-type:inline-size] ${pick ? 'border-purple' : isSuggested ? 'border-text outline-2 -outline-offset-2 outline-text' : 'border-mute'}`}
            >
              <span className="sr-only">{text}</span>
              {pick ? (
                <CharacterPicture character={pick.character} shape="face" />
              ) : (
                <>
                  <span aria-hidden data-short className={shortLabel}>
                    {shortOf(key)}
                  </span>
                  <span aria-hidden className={narrowKanji}>
                    {kanjiOf(key)}
                  </span>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// An empty cell says what the build still needs, with the same short labels as the vote: STR,
// SPD and so on. The widest, CMB, is 27px in bold 13px. In a cell under 28px the letters sit
// closer, and under 25px, where even then they wouldn't fit, the cell keeps its kanji. The
// cell is the container that these sizes measure. Only very narrow rows get under 25px, such as
// a Normal draft's on the smallest phones held sideways.
const shortLabel =
  'grid size-full place-items-center text-[13px] leading-none font-bold whitespace-nowrap text-text-2 [@container(width<28px)]:tracking-[-0.06em] [@container(width<25px)]:hidden';
const narrowKanji = 'hidden size-full place-items-center font-display text-[13px] leading-none text-line [@container(width<25px)]:grid';
