// The Tower for signed-in players and guests. It knows nothing about HTTP or cookies:
// http/tower.ts does that. The rules are in tower.ts.
//
// There is no timer and nothing in memory but the limits. Every move is one step in the
// database, so a restart, a second tab or a second server can't do any harm.
//
// Never log or send a run. The player gets only what describeTower copies.

import type { PlaceCard, StartFight, Tower, TowerErrorCode } from '@anime-draft/shared';
import { randomBytes, randomInt as cryptoRandomInt } from 'node:crypto';
import type { AccountService } from '../accounts/accountService.ts';
import { accountSettings, towerSettings, type Attribute, type Limit } from '../config/game.ts';
import type { RandomInt } from '../domain/match.ts';
import { errorText } from '../errorText.ts';
import type { CharacterCatalogue } from '../persistence/characterCatalogue.ts';
import type { ChangedRun, ChangeRun, TowerStore } from '../persistence/towerStore.ts';
import { hashToken } from '../rooms/identity.ts';
import type { Badge } from '../rooms/room.ts';
import type { Schedule } from '../rooms/roomService.ts';
import { createAddressLimiter } from '../sockets/rateLimiter.ts';
import { withTimeLimit } from '../timeLimit.ts';
import { dayOf } from '../xp/levels.ts';
import { badgeOf } from '../xp/news.ts';
import { buildBosses } from './bosses.ts';
import { drawRun } from './draw.ts';
import { accountKey, countRun, describeTower, fightOpponent, giveUp, guestKey, makeRun, payFloor, placeCard, progressWithTower, type RunOwner, type SavedRun } from './tower.ts';

export type TowerServiceOptions = {
  store: TowerStore;
  /** Null while accounts are off. Then everyone is a guest. */
  accounts: Pick<AccountService, 'findSignedIn' | 'isDeleted'> | null;
  catalogue: CharacterCatalogue;
  /** With the weights from .env, which are PRIVATE. */
  attributes: Attribute[];
  /** The name of the title for beating the last floor, from .env. PRIVATE. Without one, nobody gets it. */
  secretTitle?: string | null;
  isDatabaseConnected: () => boolean;
  /** The player may sit in a room, in another tab. Its rank can change with the XP. */
  updateBadge: (accountId: string, badge: Badge) => void;
  schedule: Schedule;
  limits: { requestsPerAddress: Limit; runsPerAddress: Limit };
  now?: () => number;
  /** Only tests pass this. */
  randomInt?: RandomInt;
};

/** Who asks: a guest with their own token, or whoever the cookie belongs to. Both are secret. */
export type Climber = { address: string } & ({ guestToken: string } | { signInToken: string | null });
export type TowerResult = { ok: true; tower: Tower } | { ok: false; code: TowerErrorCode };
type MoveKey = { runId: string; step: number };
type Player = RunOwner & { address: string };

export type TowerService = ReturnType<typeof createTowerService>;

class Refusal extends Error {
  code: TowerErrorCode;
  constructor(code: TowerErrorCode) {
    super(code);
    this.code = code;
  }
}

/** How often the counters of addresses that have been quiet are thrown away. */
const cleanEveryMs = 60_000;

export function createTowerService(options: TowerServiceOptions) {
  const { store, accounts, catalogue, attributes, secretTitle = null, isDatabaseConnected, updateBadge, schedule, limits, now = Date.now, randomInt = (max) => cryptoRandomInt(max) } = options;
  const ask = <Result>(work: Promise<Result>): Promise<Result> => withTimeLimit(work, accountSettings.databaseLimitMs, schedule);
  const requests = createAddressLimiter(limits.requestsPerAddress, now);
  const starts = createAddressLimiter(limits.runsPerAddress, now);
  let cleanedAt = now();
  // Built once. Each run gets its own copy when it starts.
  const bosses = buildBosses(catalogue.characters, attributes);
  if (!bosses) console.warn(`The Tower ends on floor ${towerSettings.floors.length}: a character that leads one of its bosses is missing. Run npm run characters:import again, and then restart the server.`);
  else if (bosses.length > 0 && accounts && secretTitle === null) console.warn(`SECRET_TITLE is not set, but the Tower has bosses above floor ${towerSettings.floors.length}. Whoever beats all of them gets no title, and can't get it later either.`);

  function allowRequest(address: string): boolean {
    if (now() - cleanedAt > cleanEveryMs) {
      cleanedAt = now();
      for (const limiter of [requests, starts]) limiter.removeEnded();
    }
    return requests.allow(address);
  }

  /** Runs one request. Whatever goes wrong, the player gets a reason and the log gets nothing private. */
  async function run(climber: Climber, work: (player: Player) => Promise<ChangedRun>): Promise<TowerResult> {
    if (!allowRequest(climber.address)) return { ok: false, code: 'TOO_MANY_TRIES' };
    const isGuest = 'guestToken' in climber;
    if (!isGuest && (climber.signInToken === null || !accounts)) return { ok: false, code: 'NOT_SIGNED_IN' };
    if (!isDatabaseConnected()) return { ok: false, code: 'TRY_AGAIN' };
    try {
      const { run: saved, account } = await work({ ...(await findPlayer(climber)), address: climber.address });
      return { ok: true, tower: describeTower(keepFresh(saved), account && progressWithTower(account), secretTitle) };
    } catch (error) {
      if (error instanceof Refusal) return { ok: false, code: error.code };
      console.error('A request about the Tower failed.', errorText(error));
      return { ok: false, code: 'TRY_AGAIN' };
    }
  }

  async function findPlayer(climber: Climber): Promise<RunOwner> {
    if ('guestToken' in climber) return { key: guestKey(hashToken(climber.guestToken)), accountId: null };
    const account = climber.signInToken === null ? null : await accounts?.findSignedIn(climber.signInToken);
    if (!account || accounts?.isDeleted(account._id)) throw new Refusal('NOT_SIGNED_IN');
    return { key: accountKey(account._id), accountId: account._id };
  }

  /** MongoDB deletes an old run up to a minute late. Until then it counts as gone. */
  const keepFresh = (saved: SavedRun | null): SavedRun | null => (saved && saved.expiresAt.getTime() > now() ? saved : null);

  async function change(player: Player, decide: ChangeRun): Promise<ChangedRun> {
    const changed = await ask(store.change(player, (saved, progress) => decide(saved, progress)));
    if (!changed) throw new Refusal('NOT_SIGNED_IN');
    return changed;
  }

  const expiryOf = ({ accountId }: Player): Date => new Date(now() + (accountId === null ? towerSettings.keepGuestMs : towerSettings.keepAccountMs));

  /** Only the saved run's next step counts. An older one came twice, or from a tab that is behind. */
  async function move(player: Player, { runId, step }: MoveKey, play: (run: SavedRun) => SavedRun | null): Promise<ChangedRun> {
    let hasXp = false;
    const changed = await change(player, (saved, progress) => {
      hasXp = false;
      const before = keepFresh(saved);
      if (!before || before.runId !== runId || step < before.step) return null;
      const after = step === before.step ? play(before) : null;
      if (!after) throw new Refusal('INVALID_REQUEST');
      const next = { ...after, expiresAt: expiryOf(player) };
      if (!progress || after.state.floorsCleared === before.state.floorsCleared) return { run: next, progress: null };
      hasXp = true;
      return payFloor(next, progress, secretTitle !== null);
    });
    if (hasXp && changed.account) updateBadge(changed.account._id, badgeOf(changed.account));
    return changed;
  }

  /** A start takes the place of a run that is over, and only of the one it names. An open one has to be given up first. */
  const mayReplace = (saved: SavedRun | null, replaces: string | null): boolean => !saved || (saved.state.phase === 'over' && saved.runId === replaces);

  return {
    /** Counts one request that never gets as far as the functions below. */
    allowRequest,

    /** What the page shows when it opens. It starts and saves nothing. */
    read: (climber: Climber) => run(climber, (player) => change(player, () => null)),

    /** Draws the whole run and saves it before the player sees anything of it. */
    start: (climber: Climber, { replaces }: { replaces: string | null }) =>
      run(climber, async (player) => {
        const known = keepFresh(await ask(store.find(player.key)));
        if (!mayReplace(known, replaces)) return change(player, () => null);
        if (!starts.allow(player.address)) throw new Refusal('TOO_MANY_RUNS');
        const drawn = drawRun(catalogue.characters, attributes, randomInt, bosses ?? []);
        if (!drawn) throw new Refusal('TOO_FEW_CHARACTERS');
        const fresh = makeRun({ ownerKey: player.key, runId: randomBytes(12).toString('base64url'), day: dayOf(new Date(now())), drawn }, expiryOf(player));
        return change(player, (saved, progress) => (mayReplace(keepFresh(saved), replaces) ? { run: fresh, progress: progress && countRun(progress) } : null));
      }),

    place: (climber: Climber, { attributeKey, ...key }: PlaceCard) => run(climber, (player) => move(player, key, (saved) => placeCard(saved, attributeKey))),

    /** The whole fight is decided and saved at once. The page only shows it round by round. */
    fight: (climber: Climber, { runId, step, ...choice }: StartFight) => run(climber, (player) => move(player, { runId, step }, (saved) => fightOpponent(saved, choice, randomInt))),

    giveUp: (climber: Climber, key: MoveKey) => run(climber, (player) => move(player, key, giveUp)),
  };
}
