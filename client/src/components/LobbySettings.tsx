import type { PublicConfig, RoomState } from "@anime-draft/shared";
import { useId, type ReactNode } from "react";
import { useRoom, type ActionResult } from "../room/useRoom.ts";
import { Problem } from "./Problem.tsx";
import { modeOf } from "./teams.ts";
import { useAction } from "./useAction.ts";

type Props = { state: RoomState; config: PublicConfig };

const rowGrid = "grid grid-cols-[84px_1fr] gap-x-4 tablet:gap-x-6";
const row = `${rowGrid} items-center`;
/** For the long list of anime. On a phone its label goes above it. */
const tallRow = "grid gap-x-6 tablet:grid-cols-[84px_1fr]";

const segmentsFrame =
  "flex divide-line-2 rounded-[3px] border-[1.5px] border-line-2";
const segments = `${segmentsFrame} w-fit divide-x-[1.5px]`;
const segment =
  "relative grid h-9 min-w-14 place-items-center px-4 font-bold outline-offset-3 outline-highlight not-has-disabled:not-has-checked:hover:bg-mute has-checked:bg-purple has-checked:text-bg has-focus-visible:z-10 has-focus-visible:outline-3 has-disabled:opacity-50 max-tablet:h-11 pointer-coarse:h-11";
const segmentInput =
  "absolute inset-0 m-0 size-full cursor-pointer scroll-mb-32 opacity-0 disabled:cursor-not-allowed";
/**
 * How the modes, and the ways to win, look. In the lobby: one row of choices from tablets up,
 * with the description beside them, or under them where less than 120px is left. On phones a
 * list, one per row, so that more fit later. The Next match window is narrow on every screen,
 * so there they are always a list. The label ("Mode") lines up with the first choice, and the
 * description goes under the list.
 */
const listLooks = {
  lobby: {
    row: `${row} max-tablet:items-start`,
    label: "max-tablet:py-2.5",
    choiceAndDescription: "tablet:flex tablet:flex-wrap tablet:items-center tablet:gap-x-4 tablet:gap-y-1",
    choices: `${segments} max-tablet:w-full max-tablet:flex-col max-tablet:divide-x-0 max-tablet:divide-y-[1.5px] tablet:shrink-0`,
    // Four modes in a row leave little room beside them, so the names stand closer together below 1280px.
    choice: "text-center whitespace-nowrap max-tablet:justify-items-start max-tablet:text-left tablet:max-[1279.98px]:px-2.5",
    description: "tablet:mt-0 tablet:flex-[1_1_120px]",
  },
  window: {
    row: `${rowGrid} items-start`,
    label: "py-1.5 max-tablet:py-2.5 pointer-coarse:py-2.5",
    choiceAndDescription: "",
    choices: `${segmentsFrame} w-full flex-col divide-y-[1.5px]`,
    choice: "justify-items-start text-left",
    description: "",
  },
};

/**
 * On the results page: the modes the server allows for the next match now, and the one just
 * played, so that the choice keeps its shape when the host changes it. In a lobby: every mode.
 */
export function modeOptions({ rematch, settings }: RoomState, config: PublicConfig) {
  if (!rematch) return config.modes;
  return config.modes.filter(({ key }) => rematch.modes.includes(key) || key === settings.mode);
}

type ModeChoiceProps = Props & {
  isHost: boolean;
  /** In the results page's Next match window, rather than the lobby. */
  isInWindow?: boolean;
};

/**
 * How to play, above the seats: the list of modes from /api/config. The host chooses,
 * and everyone sees the choice and what it means. A new mode on the server shows here by itself.
 * On the results page it is the next match's mode, in the host's Next match window.
 */
export function ModeChoice({ state, config, isHost, isInWindow = false }: ModeChoiceProps) {
  const { changeSettings } = useRoom();
  const { rematch } = state;
  return (
    <ListChoice
      label="Mode"
      options={modeOptions(state, config)}
      value={(rematch?.settings ?? state.settings).mode}
      isHost={isHost}
      isInWindow={isInWindow}
      isAllowed={(key) => !rematch || rematch.modes.some((allowed) => allowed === key)}
      onChoose={(mode) => changeSettings({ mode })}
    />
  );
}

/**
 * How the match is won, under the mode: the list from /api/config, such as Highest score and
 * Lowest score. It works in every mode. The host chooses, here and for a rematch, and everyone
 * sees the choice and what it means. A new way to win on the server shows here by itself.
 */
export function WinRuleChoice({ state, config, isHost, isInWindow = false }: ModeChoiceProps) {
  const { changeSettings } = useRoom();
  return (
    <ListChoice
      label="How to win"
      options={config.winRules}
      value={(state.rematch?.settings ?? state.settings).howToWin}
      isHost={isHost}
      isInWindow={isInWindow}
      isAllowed={() => true}
      onChoose={(howToWin) => changeSettings({ howToWin })}
    />
  );
}

type ListChoiceProps = {
  label: string;
  options: { key: string; name: string; description: string }[];
  value: string;
  isHost: boolean;
  isInWindow: boolean;
  isAllowed: (key: string) => boolean;
  onChoose: (key: string) => Promise<ActionResult>;
};

/** One of a list of named choices, each with a description. Guests see only the chosen one. */
function ListChoice({ label, options, value, isHost, isInWindow, isAllowed, onChoose }: ListChoiceProps) {
  const { isConnected } = useRoom();
  const { problem, run } = useAction();
  const id = useId();
  const current = options.find(({ key }) => key === value);
  const look = isInWindow ? listLooks.window : listLooks.lobby;
  return (
    <div
      role={isHost ? "radiogroup" : "group"}
      aria-labelledby={id}
      className={look.row}
    >
      <span id={id} className={`font-bold ${look.label}`}>
        {label}
      </span>
      <div className="min-w-0">
        <div className={look.choiceAndDescription}>
          {isHost ? (
            <div className={`${look.choices} max-w-full`}>
              {options.map(({ key, name }) => (
                <label
                  key={key}
                  className={`${segment} ${look.choice} min-w-0 leading-tight`}
                >
                  <input
                    type="radio"
                    name={id}
                    checked={key === value}
                    disabled={!isConnected || !isAllowed(key)}
                    onChange={() => void run(() => onChoose(key))}
                    className={segmentInput}
                  />
                  {name}
                </label>
              ))}
            </div>
          ) : (
            <p className="font-bold max-tablet:py-2.5 tablet:shrink-0">
              {current?.name}
            </p>
          )}
          <p className={`mt-1 text-[14px] leading-snug text-text-2 ${look.description}`}>
            {current?.description}
          </p>
        </div>
        <Problem text={problem} />
      </div>
    </div>
  );
}

/**
 * Players still here for a rematch: in the ranking, with their place still held. The
 * server counts the same, and a mode that fills every seat gets exactly this many.
 */
export const playersHere = ({ players }: RoomState): number =>
  players.filter(({ status, connection }) => status === "active" && connection !== "offline").length;

/** "3", or in a mode of two sides "2 against 2". */
export function seatsName(seats: number, fillsEverySeat: boolean): string {
  return fillsEverySeat ? `${seats / 2} against ${seats / 2}` : String(seats);
}

/**
 * The lobby's settings, or on the results page the rematch's. A rematch keeps its seat
 * count, except that a mode of two sides can shrink to the players still here.
 */
export function HostSettings({ state, config }: Props) {
  const { settings: matchSettings, players, rematch } = state;
  const {
    isConnected,
    changeSettings,
    chooseCategories,
    chosenCategories,
    categoryProblem,
  } = useRoom();
  const settings = rematch?.settings ?? matchSettings;
  const { problem, run } = useAction();
  const { lobbyOptions, animeCategories } = config;
  const chosen = chosenCategories ?? settings.animeCategories;
  const allKeys = animeCategories.map(({ key }) => key);
  const mode = modeOf(config, settings.mode);
  // A Team duel always has 4 seats. A Mega draft has 2 or 4, never 3.
  const seatOptions = mode?.seats ?? lobbyOptions.maxPlayers;
  const fillsEverySeat = mode?.fillsEverySeat ?? false;
  // On the results page, a mode of two sides can only take as many seats as there are players here.
  const canChooseSeats = seatOptions.length > 1 && (!rematch || fillsEverySeat);
  const isSeatsAllowed = (seats: number) => isConnected && (rematch ? seats === playersHere(state) : seats >= players.length);
  const minPool = mode?.minPool ?? lobbyOptions.minPoolSize;
  const chosenCount = animeCategories.filter(({ key }) => chosen.includes(key)).reduce((sum, { characterCount }) => sum + characterCount, 0);

  const toggle = (key: string) =>
    chooseCategories(
      chosen.includes(key)
        ? chosen.filter((other) => other !== key)
        : [...chosen, key],
    );

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-x-10 gap-y-3">
        {canChooseSeats && (
          <Choice
            label={fillsEverySeat ? "Players" : "Seats"}
            options={seatOptions}
            nameOf={fillsEverySeat ? (seats) => seatsName(seats, true) : undefined}
            value={settings.maxPlayers}
            isAllowed={isSeatsAllowed}
            onChoose={(maxPlayers) =>
              void run(() => changeSettings({ maxPlayers }))
            }
          />
        )}
        <Choice
          label="Turn time"
          unit="seconds"
          options={lobbyOptions.turnSeconds}
          value={settings.turnSeconds}
          isAllowed={() => isConnected}
          onChoose={(turnSeconds) =>
            void run(() => changeSettings({ turnSeconds }))
          }
        />
      </div>
      <Problem text={problem} />

      <div role="group" aria-labelledby="anime-label" className={tallRow}>
        <span
          id="anime-label"
          className="font-bold tablet:py-1 pointer-coarse:tablet:py-3"
        >
          Anime
        </span>
        <div>
          <div className="flex flex-wrap gap-1.5 max-tablet:gap-2 max-tablet:pt-1">
            <Chip
              isTicked={chosen.length === allKeys.length}
              isDisabled={!isConnected}
              onToggle={() =>
                chooseCategories(
                  chosen.length === allKeys.length ? [] : allKeys,
                )
              }
            >
              All anime
            </Chip>
            {animeCategories.map(({ key, name, characterCount }) => (
              <Chip
                key={key}
                isTicked={chosen.includes(key)}
                isDisabled={!isConnected}
                onToggle={() => toggle(key)}
              >
                {name} <span className="font-medium">({characterCount})</span>
              </Chip>
            ))}
          </div>
          {chosen.length === 0 ? (
            <p role="status" className="mt-1 text-[14px] text-highlight">
              Choose at least one anime.
            </p>
          ) : chosenCount < minPool ? (
            <p role="status" className="mt-1 text-[14px] text-highlight">
              {mode?.name ?? "This mode"} needs at least {minPool} characters.
              Tick more anime.
            </p>
          ) : (
            <p className="mt-1 text-[14px] text-text-2">
              The numbers are characters. A match needs at least {minPool}.
            </p>
          )}
          <Problem text={categoryProblem} />
        </div>
      </div>
    </div>
  );
}

type ChoiceProps = {
  label: string;
  /** Short on the page, such as "15 s". A screen reader says the whole word. */
  unit?: string;
  /** A name in place of the number, such as "1 against 1". */
  nameOf?: (option: number) => string;
  options: number[];
  value: number;
  isAllowed: (option: number) => boolean;
  onChoose: (option: number) => void;
};

/** One of a few numbers. These are radio buttons, so the arrow keys work too. */
function Choice({
  label,
  unit,
  nameOf,
  options,
  value,
  isAllowed,
  onChoose,
}: ChoiceProps) {
  const id = useId();
  // Every choice stays on one line. On a phone, names such as "1 against 1" share the whole
  // width for that, and numbers stand a little closer to their borders.
  const [frameLook, optionLook] = nameOf
    ? ["max-tablet:w-full", "max-tablet:flex-1 max-tablet:px-0"]
    : ["", "max-tablet:px-3"];
  return (
    <div role="radiogroup" aria-labelledby={id} className={`${row} max-tablet:w-full`}>
      <span id={id} className="font-bold">
        {label}
      </span>
      <div className={`${segments} ${frameLook}`}>
        {options.map((option) => (
          <label key={option} className={`${segment} whitespace-nowrap ${optionLook}`}>
            <input
              type="radio"
              name={id}
              aria-label={
                nameOf ? nameOf(option) : unit ? `${option} ${unit}` : String(option)
              }
              checked={option === value}
              disabled={!isAllowed(option)}
              onChange={() => onChoose(option)}
              className={segmentInput}
            />
            {nameOf ? nameOf(option) : option}
            {unit && ` ${unit.charAt(0)}`}
          </label>
        ))}
      </div>
    </div>
  );
}

type ChipProps = {
  isTicked: boolean;
  isDisabled: boolean;
  onToggle: () => void;
  children: ReactNode;
};

/** A checkbox that looks like a chip. It has a purple edge and fill while it is chosen. */
function Chip({ isTicked, isDisabled, onToggle, children }: ChipProps) {
  return (
    <label className="relative flex h-7 items-center rounded-[3px] border-[1.5px] border-line px-2 text-[14px] font-bold text-text-2 outline-offset-2 outline-highlight not-has-disabled:not-has-checked:hover:bg-mute has-checked:border-purple has-checked:bg-purple/25 has-checked:text-text has-focus-visible:outline-3 has-disabled:opacity-50 desktop:px-1.5 max-tablet:h-11 max-tablet:px-3 pointer-coarse:h-11 pointer-coarse:px-3 max-tablet:text-[15px]">
      <input
        type="checkbox"
        checked={isTicked}
        disabled={isDisabled}
        onChange={onToggle}
        className="absolute inset-0 m-0 size-full cursor-pointer scroll-mb-32 opacity-0 disabled:cursor-not-allowed"
      />
      <span className="whitespace-pre">{children}</span>
    </label>
  );
}

/** What everyone except the host sees. */
export function SettingsList({ state: { settings }, config }: Props) {
  const names = config.animeCategories.filter(({ key }) =>
    settings.animeCategories.includes(key),
  );
  const fillsEverySeat = modeOf(config, settings.mode)?.fillsEverySeat ?? false;
  const lines = [
    [fillsEverySeat ? "Players" : "Seats", seatsName(settings.maxPlayers, fillsEverySeat)],
    ["Turn time", `${settings.turnSeconds} seconds`],
    ["Anime", names.map(({ name }) => name).join(", ")],
  ] as const;
  return (
    <dl className="grid gap-2">
      {lines.map(([label, value]) => (
        <div key={label} className={`${row} items-start`}>
          <dt className="font-bold">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
