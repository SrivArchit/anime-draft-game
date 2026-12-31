// Everything the page knows: the connection, the saved session and the newest
// room_state. Nothing here depends on React or on how the pages look.
//
// The server decides everything. This file sends requests and keeps the answers.

import type {
  ClientToServerEvents,
  CreateRoom,
  EmptyReply,
  ErrorCode,
  FlagDirection,
  JoinRoom,
  PublicConfig,
  RoundChoice,
  RoomNotice,
  RoomReply,
  RoomState,
  ServerToClientEvents,
  Session,
  SessionEnded,
  SideState,
  UpdateLobbySettings,
  XpUpdate,
} from '@anime-draft/shared';
import type { Socket } from 'socket.io-client';
import { pathTo } from './address.ts';
import { deleteChoices, loadChoices, saveChoices, type Choices } from './choices.ts';
import { deleteSession, loadSession, saveSession } from './session.ts';

/** A notice with the names that were on the page when it arrived. A player who left is in no later state. */
export type Notice = { type: RoomNotice['type']; username: string; attributeName: string; version: number };

/** An emoji someone sent, while its bubble shows. The id tells two of the same emoji apart. */
export type ShownReaction = { id: number; playerId: string; emoji: string };

export type RoomView = {
  /** Also true while the page rests: it connects by itself as soon as someone needs it. */
  isConnected: boolean;
  /** Connecting takes so long that the server was probably asleep. */
  isWaking: boolean;
  /** Who this tab is. Null when it is in no room. */
  session: Session | null;
  /** The newest room_state. Null until the first one arrives. */
  state: RoomState | null;
  /** In a Bid war: what only this player's side may see, such as the bid it has set. It belongs to the step it names. */
  sideState: SideState | null;
  /** What a finished match gave this player, if they are signed in. It belongs to the match it names. */
  xpUpdate: XpUpdate | null;
  /** This player's flags and vote in the match on screen. Null when it is in no room. */
  choices: Choices | null;
  /** When it arrived, for countdowns. */
  stateAt: number;
  /** Why the server ended this tab's session. */
  ended: SessionEnded['reason'] | null;
  /** The results a player still sees after a rematch started without them. */
  leftOut: { state: RoomState; myId: string; xpUpdate: XpUpdate | null } | null;
  notice: Notice | null;
  /** Emoji sent in the last 3 seconds, at most one per player: a new one replaces their last. */
  reactions: ShownReaction[];
  /** The code from an invite link, until this tab enters a room or the player chooses to stay in theirs. */
  inviteCode: string;
  /** The lobby's options. Null until they have loaded. */
  config: PublicConfig | null;
  /** The host's newest ticks, until the server has them. Otherwise null. */
  chosenCategories: string[] | null;
  categoryProblem: string | null;
};

/** The code is null when the server sent no answer. */
export type ActionResult = { ok: true } | { ok: false; code: ErrorCode | null; message: string };

export type RoomStoreOptions = {
  socket: Socket<ServerToClientEvents, ClientToServerEvents>;
  storage: Storage;
  inviteCode: string;
  loadConfig: () => Promise<PublicConfig>;
  /** Changes the address bar. */
  showPath: (path: string) => void;
  now: () => number;
  /** With accounts on, and nobody signed in here. Missing where there are no accounts. */
  isGuest?: () => boolean;
  /** Connects again with the browser's newest cookie. False if the player isn't signed in any more. */
  renewSignIn?: () => Promise<boolean>;
};

export type RoomStore = ReturnType<typeof createRoomStore>;

export const replyLimitMs = 5_000;
/** Ticking several anime quickly becomes one request, because the server allows 10 a second. */
export const groupClicksMs = 300;
/** How long an emoji's bubble shows. */
export const reactionShownMs = 3_000;
const retryConfigMs = 3_000;
/** A server that is awake answers far sooner. */
export const wakingMs = 4_000;

const done: ActionResult = { ok: true };
const failed = (message: string): ActionResult => ({ ok: false, code: null, message });

export const messages = {
  notConnected: 'You’re not connected. Try again in a moment.',
  noReply: 'The server didn’t answer. Try again.',
  noCategory: 'Choose at least one anime.',
};

export function createRoomStore({ socket, storage, inviteCode, loadConfig, showPath, now, isGuest = () => false, renewSignIn = async () => false }: RoomStoreOptions) {
  let view: RoomView = {
    isConnected: false,
    isWaking: false,
    session: loadSession(storage),
    state: null,
    sideState: null,
    xpUpdate: null,
    choices: null,
    stateAt: 0,
    ended: null,
    leftOut: null,
    notice: null,
    reactions: [],
    inviteCode,
    config: null,
    chosenCategories: null,
    categoryProblem: null,
  };
  const listeners = new Set<() => void>();
  let acceptAnyVersion = true;
  let categoryTimer: ReturnType<typeof setTimeout> | undefined;
  let reactionCount = 0;
  let isResting = false;
  let wakingTimer: ReturnType<typeof setTimeout> | undefined;

  function change(changes: Partial<RoomView>): void {
    view = { ...view, ...changes };
    for (const listener of listeners) listener();
  }

  // --- What the server sends ----------------------------------------------------

  socket.on('connect', () => {
    // A server that restarted may be one version behind.
    acceptAnyVersion = true;
    isResting = false;
    clearTimeout(wakingTimer);
    change({ isConnected: true, isWaking: false });
    void refreshConfig();
  });

  socket.on('disconnect', () => {
    if (isResting) return; // the page closed it itself, and shows nothing
    change({ isConnected: false });
    expectConnection();
  });

  /** From here on a connection should come soon. If it doesn't, the page says why. */
  function expectConnection(): void {
    clearTimeout(wakingTimer);
    wakingTimer = setTimeout(() => change({ isConnected: false, isWaking: true }), wakingMs);
  }

  function rest(): void {
    isResting = true;
    clearTimeout(wakingTimer);
    socket.disconnect(); // also ends the tries of a page that isn't connected
    change({ isConnected: true, isWaking: false });
  }

  function wake(): void {
    if (!isResting) return;
    isResting = false;
    expectConnection();
    socket.connect();
  }

  /** False if the page isn't connected and doesn't expect to be in a moment. */
  function untilConnected(): Promise<boolean> {
    wake();
    return new Promise((resolve) => {
      const stop = subscribe(() => {
        if (!socket.connected && view.isConnected) return;
        stop();
        resolve(socket.connected);
      });
    });
  }

  socket.on('room_state', (state) => {
    if (state.roomCode !== view.session?.roomCode) return;
    if (!acceptAnyVersion && view.state && state.version < view.state.version) return;
    acceptAnyVersion = false;
    // Some notices come just before the state they belong to, so each one stays for one more.
    const isOld = view.notice !== null && state.version > view.notice.version + 1;
    change({ state, choices: choicesFor(state), stateAt: now(), notice: isOld ? null : view.notice });
  });

  // Always right behind the room_state of its step.
  socket.on('side_state', (sideState) => {
    if (sideState.roomCode === view.session?.roomCode) change({ sideState });
  });

  // Once the results show: at once, or later if the server could not save it.
  socket.on('xp_update', (xpUpdate) => {
    if (xpUpdate.roomCode === view.session?.roomCode) change({ xpUpdate });
  });

  socket.on('room_notice', (notice) => {
    const { state } = view;
    const username = state?.players.find(({ playerId }) => playerId === notice.playerId)?.username;
    if (username === undefined) return; // missing a notice breaks nothing
    const attributeKey = notice.type === 'auto_picked' ? notice.attributeKey : '';
    const attributeName = state?.attributes.find(({ key }) => key === attributeKey)?.name ?? attributeKey;
    change({ notice: { type: notice.type, username, attributeName, version: state?.version ?? 0 } });
  });

  socket.on('reaction', ({ playerId, emoji }) => {
    // Only from someone on the page. Missing one breaks nothing.
    if (!view.state?.players.some((player) => player.playerId === playerId)) return;
    reactionCount += 1;
    const id = reactionCount;
    change({ reactions: [...view.reactions.filter((shown) => shown.playerId !== playerId), { id, playerId, emoji }] });
    setTimeout(() => {
      if (view.reactions.some((shown) => shown.id === id)) change({ reactions: view.reactions.filter((shown) => shown.id !== id) });
    }, reactionShownMs);
  });

  socket.on('session_ended', ({ reason }) => {
    const { state, session, xpUpdate } = view;
    // A player left out of a rematch keeps seeing the results they had.
    const isLeftOut = reason === 'REMATCH_STARTED' && state?.results && session;
    forgetRoom({ ended: reason, leftOut: isLeftOut ? { state, myId: session.playerId, xpUpdate } : null });
  });

  /** Loads again on every connect, so a restarted server shows its new characters. */
  async function refreshConfig(): Promise<void> {
    try {
      change({ config: await loadConfig() });
    } catch {
      setTimeout(() => void (socket.connected && refreshConfig()), retryConfigMs);
    }
  }

  /** A rematch is a new match, so it starts with no flags and no vote. */
  function choicesFor({ roomCode, matchNumber }: RoomState): Choices {
    const { choices } = view;
    if (choices?.roomCode === roomCode && choices.matchNumber === matchNumber) return choices;
    return loadChoices(storage, roomCode, matchNumber);
  }

  /**
   * Keeps a choice that the server has saved. A reply that comes after a rematch started
   * belongs to no match on screen. Two quick clicks both count, the later one last.
   */
  function remember(asked: Choices | null, changeChoices: (choices: Choices) => Choices): void {
    const { choices } = view;
    if (!choices || choices.roomCode !== asked?.roomCode || choices.matchNumber !== asked.matchNumber) return;
    const changed = changeChoices(choices);
    saveChoices(storage, changed);
    change({ choices: changed });
  }

  function forgetRoom(changes: Partial<RoomView>): void {
    deleteSession(storage);
    deleteChoices(storage);
    clearTimeout(categoryTimer);
    // An invite to another room still counts. One to this room would lead back here.
    const inviteCode = view.inviteCode === view.session?.roomCode ? '' : view.inviteCode;
    const empty = { session: null, state: null, sideState: null, xpUpdate: null, choices: null, notice: null, reactions: [], chosenCategories: null, categoryProblem: null };
    change({ ...empty, inviteCode, ...changes });
  }

  /** The start page. With an invite, its address keeps the code, so a refresh does too. */
  const showStart = (): void => showPath(pathTo(view.inviteCode || null));

  // --- What the player asks for ---------------------------------------------------

  /**
   * Sends a request and passes the reply to `receive` in the same moment it
   * arrives. With a promise, a room_state right behind the reply could come first.
   */
  function ask<Reply extends RoomReply | EmptyReply>(
    event: keyof ClientToServerEvents,
    payload: object,
    receive: (reply: Reply) => ActionResult,
  ): Promise<ActionResult> {
    // Socket.IO would keep the request and send it after reconnecting. By then an
    // old click on Leave could be the last thing the player wants.
    if (!socket.connected && !view.isConnected) return Promise.resolve(failed(messages.notConnected));
    // The tap that wakes a resting page may already be on a button.
    if (!socket.connected) return untilConnected().then((isBack) => (isBack ? ask(event, payload, receive) : failed(messages.notConnected)));
    return new Promise((resolve) => {
      const untyped = socket as unknown as Socket; // the two types above fix the names and payloads
      untyped.timeout(replyLimitMs).emit(event, payload, (problem: Error | null, reply: Reply) => {
        resolve(problem ? failed(messages.noReply) : receive(reply));
      });
    });
  }

  const request = (event: keyof ClientToServerEvents, payload: object = {}) =>
    ask<EmptyReply>(event, payload, (reply) => (reply.ok ? done : { ok: false, ...reply.error }));

  /**
   * A signed-in player enters with the account, which the server knows from the cookie. A page
   * that shows no account says so, or a cookie from another tab would name the player.
   */
  async function enter(event: 'create_room' | 'join_room', { asGuest, ...payload }: CreateRoom | JoinRoom): Promise<ActionResult> {
    const send = () =>
      ask<RoomReply>(event, asGuest || isGuest() ? { ...payload, asGuest: true } : payload, (reply) => {
        if (!reply.ok) return { ok: false, ...reply.error };
        const { session, state } = reply.data;
        saveSession(storage, session);
        acceptAnyVersion = false;
        change({ session, state, sideState: null, xpUpdate: null, choices: choicesFor(state), stateAt: now(), ended: null, leftOut: null, notice: null, inviteCode: '' });
        showPath(pathTo(session.roomCode));
        return done;
      });
    const result = await send();
    // A new password, set in another tab, gave the browser a new cookie. This connection still has the old one.
    const isOldCookie = !result.ok && result.code === 'SIGNED_OUT';
    return isOldCookie && (await renewSignIn()) ? send() : result;
  }

  async function leave(): Promise<ActionResult> {
    const result = await request('leave_room');
    // NOT_IN_ROOM means that an earlier Leave worked, but its reply got lost.
    if (!result.ok && result.code !== 'NOT_IN_ROOM') return result;
    forgetRoom({ ended: null, leftOut: null });
    showStart();
    return done;
  }

  /** Leaves the room, if this tab is still in one, and makes a new one with the same name. */
  async function makeNewRoom(username: string): Promise<ActionResult> {
    if (view.session) {
      const left = await leave();
      if (!left.ok) return left;
    }
    const result = await enter('create_room', { username });
    // Without a new room, the start page is where to try again.
    if (!result.ok) change({ ended: null, leftOut: null });
    return result;
  }

  /** Shows the ticks at once, and sends the whole list when the host stops clicking. */
  function chooseCategories(keys: string[]): void {
    clearTimeout(categoryTimer);
    change({ chosenCategories: keys, categoryProblem: null });
    if (keys.length === 0) return; // the server needs at least one, so this waits for the next click
    categoryTimer = setTimeout(async () => {
      const result = await sendCategories();
      if (!result.ok) change({ categoryProblem: result.message });
    }, groupClicksMs);
  }

  async function sendCategories(): Promise<ActionResult> {
    clearTimeout(categoryTimer);
    const chosen = view.chosenCategories;
    if (!chosen) return done;
    if (chosen.length === 0) return failed(messages.noCategory);
    const result = await request('update_lobby_settings', { animeCategories: chosen });
    if (view.chosenCategories === chosen) change({ chosenCategories: null }); // unless there was another click
    return result;
  }

  /** "This feels wrong" about a pick on the results page. Null takes the flag back. */
  async function flagPick(turnId: number, direction: FlagDirection | null): Promise<ActionResult> {
    const asked = view.choices;
    const result = await request('flag_pick', { turnId, direction });
    if (result.ok) {
      remember(asked, (choices) => {
        const flags = { ...choices.flags };
        if (direction === null) delete flags[turnId];
        else flags[turnId] = direction;
        return { ...choices, flags };
      });
    }
    return result;
  }

  /** "Who do you think won?" The tab remembers its own vote, because room_state never says it. */
  async function castVote(choiceId: string): Promise<ActionResult> {
    const asked = view.choices;
    const result = await request('cast_vote', { choiceId });
    if (result.ok) remember(asked, (choices) => ({ ...choices, vote: choiceId }));
    return result;
  }

  const actions = {
    /** `asGuest` is for a signed-in player who wants to be a guest this time. */
    createRoom: (username: string, asGuest?: true) => enter('create_room', { username, asGuest }),
    joinRoom: (roomCode: string, username: string, asGuest?: true) => enter('join_room', { roomCode, username, asGuest }),
    changeSettings: (settings: UpdateLobbySettings) => request('update_lobby_settings', settings),
    /** In a Team duel lobby, or on its results page: move to the other team, or wait there to swap. False stops waiting. */
    switchTeam: (wants: boolean) => request('switch_team', { wants }),
    chooseCategories,
    /** Sends any waiting ticks first. Otherwise the match would start without them. */
    async startGame(): Promise<ActionResult> {
      const sent = await sendCategories();
      return sent.ok ? request('start_game') : sent;
    },
    pick: (turnId: number, attributeKey: string) => request('select_attribute', { turnId, attributeKey }),
    /** In a Team duel, while your teammate picks: suggest a free attribute, or null to take it back. */
    suggest: (turnId: number, attributeKey: string | null) => request('suggest_attribute', { turnId, attributeKey }),
    /** In a Mega draft: one of the open cards, into one of your free attributes. */
    takeCard: (turnId: number, characterId: string, attributeKey: string) => request('take_card', { turnId, characterId, attributeKey }),
    /** In a Mega draft of 2 against 2, while your teammate picks: suggest an open card, or null to take it back. */
    suggestCard: (turnId: number, characterId: string | null) => request('suggest_card', { turnId, characterId }),
    /** In a Bid war: the amount you have set so far, which counts if the time runs out. */
    setBid: (stepId: number, amount: number) => request('set_bid', { stepId, amount }),
    /** In a Bid war: your bid, the card you take, or its slot. It can't be changed. */
    lockChoice: (stepId: number, choice: RoundChoice) => request('lock_choice', { stepId, choice }),
    /** In a Bid war of 2 against 2, in your teammate's round: suggest any of these, or null to take it back. */
    suggestChoice: (stepId: number, choice: RoundChoice | null) => request('suggest_choice', { stepId, choice }),
    /** Play again, or undo it. */
    setReady: (ready: boolean) => request('set_rematch_ready', { ready }),
    /** Sends any waiting ticks first, as startGame does. */
    async startRematch(): Promise<ActionResult> {
      const sent = await sendCategories();
      return sent.ok ? request('start_rematch') : sent;
    },
    flagPick,
    castVote,
    /** In the Clash: go to the results. It can't be undone, and the results open once everyone here has. */
    skipClash: () => request('skip_clash'),
    /** One of the config's emoji, for everyone in the room. The server takes one every 2 seconds. */
    sendReaction: (emoji: string) => request('send_reaction', { emoji }),
    leave,
    makeNewRoom,
    /** From "session ended", or from results that a rematch left behind, to the start page. */
    goToStart(): void {
      change({ ended: null, leftOut: null });
      showStart();
    },
    /** The player doesn't want to go to the room they were invited to. */
    ignoreInvite: () => change({ inviteCode: '' }),
    /** On the start page: the invite was wrong. The address loses the code, so a refresh doesn't bring it back. */
    dropInvite(): void {
      change({ inviteCode: '' });
      showStart();
    },
  };

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }

  return {
    actions,
    read: (): RoomView => view,
    subscribe,
    /** The first connection of the page. */
    start(): void {
      expectConnection();
      socket.connect();
    },
    /** Closes the connection of a page that nobody uses, and opens it again. room/rest.ts says when. */
    rest,
    wake,
    /** For when the player looks at the page again. If a phone slept, this also finds out that the connection is dead. */
    wakeUp: () => void (view.session && request('request_sync')),
  };
}
