import type { RoomState } from "@anime-draft/shared";
import { useRoom } from "../room/useRoom.ts";
import { LinkButton } from "./LinkButton.tsx";
import { PlayerStatus } from "./PlayerStatus.tsx";
import { Problem } from "./Problem.tsx";
import { hasTeams, playersOf, teams, type Team } from "./teams.ts";
import { useAction } from "./useAction.ts";
import { rankName, titleName } from "./xp.ts";

type SeatsProps = { state: RoomState; myId: string };
type Player = RoomState["players"][number];

const box =
  "flex min-h-[68px] flex-col gap-2 tablet:justify-end border-[1.5px] px-3 py-2.5 tablet:min-h-[92px]";

/** One box for every seat in the lobby, taken or not. In a Team duel, in two teams. */
export function Seats({ state, myId }: SeatsProps) {
  const { players, settings } = state;
  if (hasTeams(state)) return <TeamSeats state={state} myId={myId} />;
  const openSeats = Array.from(
    { length: settings.maxPlayers - players.length },
    (_, index) => index,
  );

  return (
    <>
      <h2 className="sr-only">
        Players ({players.length} of {settings.maxPlayers})
      </h2>
      <ul className="grid grid-cols-2 gap-2 tablet:auto-cols-[minmax(0,1fr)] tablet:grid-flow-col tablet:grid-cols-none tablet:gap-3">
        {players.map((player) => (
          <TakenSeat
            key={player.playerId}
            player={player}
            state={state}
            myId={myId}
          />
        ))}
        {openSeats.map((seat) => (
          <OpenSeat key={seat} />
        ))}
      </ul>
    </>
  );
}

/**
 * Team 1 and Team 2 side by side, each with its seats in the order they play. Your team's
 * heading has the button to switch. The team's name says which is which, not only its place.
 */
function TeamSeats({ state, myId }: SeatsProps) {
  const { players, settings } = state;
  const seatsPerTeam = settings.maxPlayers / teams.length;
  const me = players.find(({ playerId }) => playerId === myId);

  return (
    <>
      <h2 className="sr-only">
        Players ({players.length} of {settings.maxPlayers})
      </h2>
      {/* Each team takes two rows of this grid, its heading and its seats, so both teams' seats
          start at the same height when a phone wraps the switch under your team's name. */}
      <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 tablet:gap-x-6">
        {teams.map((team) => {
          const members = playersOf(state, team);
          const openSeats = Array.from(
            { length: Math.max(0, seatsPerTeam - members.length) },
            (_, index) => index,
          );
          const isMine = me?.team === team;
          return (
            <section
              key={team}
              aria-labelledby={`team-${team}`}
              className="row-span-2 grid min-w-0 grid-rows-subgrid"
            >
              {/* The switch sits right after its own team's name, well away from the other team's. */}
              <div className="flex flex-wrap content-start items-center gap-x-5">
                <h3
                  id={`team-${team}`}
                  className="font-body text-[15px] font-bold"
                >
                  Team {team}
                  {isMine && (
                    <span className="font-medium text-text-2">
                      {" "}
                      · your team
                    </span>
                  )}
                </h3>
                {isMine && me && <SwitchTeam player={me} team={team} />}
              </div>
              <ul className="grid gap-2 tablet:grid-cols-2 tablet:gap-3">
                {members.map((player) => (
                  <TakenSeat
                    key={player.playerId}
                    player={player}
                    state={state}
                    myId={myId}
                  />
                ))}
                {openSeats.map((seat) => (
                  <OpenSeat key={seat} />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}

function TakenSeat({
  player,
  state,
  myId,
}: {
  player: Player;
  state: RoomState;
  myId: string;
}) {
  const { config } = useRoom();
  const isMe = player.playerId === myId;
  const { rank, title, secretTitle } = player;
  return (
    <li className={`${box} min-w-0 border-line bg-bg-2`}>
      <div>
        {/* A long name is smaller on a laptop, where a seat is narrow, so that it needs one line less. */}
        <p className={`font-display text-[18px] leading-tight ${player.username.length > 10 ? "desktop:text-[16px]" : ""}`}>
          {player.username}
        </p>
        {/* Only signed-in players have a rank, and those who chose one a title. */}
        {title && (
          <p data-title className="text-[14px] leading-tight">
            {titleName(config, title, secretTitle)}
          </p>
        )}
        <div className="mt-1 text-[14px] text-text-2">
          {player.connection === "connected" ? (
            <p>
              {/* The space after it is on this side, so that a rank on a line of its own starts at the left. */}
              <span className={rank ? "mr-1" : ""}>
                {player.playerId === state.hostId ? "Host" : "Joined"}
                {isMe && " (you)"}
              </span>
              {rank && (
                <>
                  {" "}
                  <strong
                    data-rank
                    className="inline-block whitespace-nowrap text-text"
                  >
                    {rankName(config, rank)}
                  </strong>
                </>
              )}
            </p>
          ) : (
            <PlayerStatus player={player} />
          )}
          {player.wantsToSwitch && (
            <p className="font-bold text-highlight">Wants to switch</p>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * Moves you at once if the other team has a free seat. If it is full, you wait as
 * "Wants to switch", and swap when someone there asks too.
 */
function SwitchTeam({ player, team }: { player: Player; team: Team }) {
  const { isConnected, switchTeam } = useRoom();
  const { problem, run } = useAction();
  const other = team === 1 ? 2 : 1;
  return (
    <>
      {/* From tablets up the button reaches into the space around the heading, so the heading's line
          is no taller than its text. */}
      <div className="tablet:-my-[5px]">
        {player.wantsToSwitch ? (
          <LinkButton
            type="button"
            disabled={!isConnected}
            onClick={() => void run(() => switchTeam(false))}
          >
            Stay in Team {team}
          </LinkButton>
        ) : (
          <LinkButton
            type="button"
            disabled={!isConnected}
            onClick={() => void run(() => switchTeam(true))}
          >
            Switch to Team {other}
          </LinkButton>
        )}
      </div>
      <div className="basis-full text-[14px] font-bold text-highlight empty:hidden">
        <Problem text={problem} />
      </div>
    </>
  );
}

function OpenSeat() {
  return (
    <li className={`${box} border-dashed border-line`}>
      <div className="mt-auto max-tablet:mt-0">
        <p className="font-display text-[18px] leading-tight text-text-2">
          Open seat
        </p>
        <p className="mt-1 text-[14px] text-text-2">Waiting</p>
      </div>
    </li>
  );
}
