// The one place for attributes, weights and lobby options.
// Change them here and nowhere else.

export type Attribute = {
  key: string;
  name: string;
  description: string;
  /** Whole number. All weights add up to 100. Never sent to players. */
  weight: number;
};

// The weights are placeholders until the real ratings are filled in.
// If this repository becomes public, move the final weights out of this file.
export const attributes: Attribute[] = [
  { key: 'strength', name: 'Strength', weight: 14, description: 'Raw physical power' },
  { key: 'speed', name: 'Speed', weight: 13, description: 'How fast the character travels' },
  { key: 'durability', name: 'Durability', weight: 13, description: 'How much damage they can take and keep going' },
  { key: 'abilities', name: 'Abilities', weight: 16, description: 'Power and range of their special techniques' },
  { key: 'support', name: 'Support', weight: 10, description: "Healing, emotional support, boosting allies' power, and teamwork" },
  { key: 'iq', name: 'IQ', weight: 12, description: 'Knowledge, planning and deduction outside a fight' },
  { key: 'battleIq', name: 'Battle IQ', weight: 14, description: 'Tactics and adapting during a fight' },
  { key: 'aura', name: 'Aura', weight: 8, description: 'Charisma and presence' },
];

export const lobbyOptions = {
  maxPlayers: [2, 3, 4],
  turnSeconds: [10, 15, 20],
  /** A match needs at least this many characters in its chosen categories. */
  minPoolSize: 10,
};

/** What a new lobby starts with. It also starts with every anime category. */
export const lobbyDefaults = { maxPlayers: 4, turnSeconds: 15 };

/** How long a room stays open when nothing happens in it. */
export const roomTimes = {
  idleLobbyMs: 30 * 60_000,
  endedMatchMs: 10 * 60_000,
  /** After a restart, the server brings back matches saved within this time. */
  keepSavedMs: 10 * 60_000,
  /** How often the server looks for rooms to close. */
  checkEveryMs: 60_000,
};

export const timing = {
  /** How long a disconnected player has to return before they forfeit. */
  graceMs: 10_000,
  /** The same, after the server restarts. */
  restartGraceMs: 60_000,
  /** Added to every turn for network delay and the character reveal. Players never see it. */
  turnBufferMs: 1_500,
};

/** At most this many events in this time. */
export type Limit = { max: number; perMs: number };

export const limits = {
  eventsPerConnection: { max: 10, perMs: 1_000 },
  // Loose, because everyone in a hostel or on a campus can share one address.
  roomsPerAddress: { max: 20, perMs: 10 * 60_000 },
  joinsPerAddress: { max: 30, perMs: 60_000 },
} satisfies Record<string, Limit>;

export type Limits = Record<keyof typeof limits, Limit>;

export const saving = {
  /** A save that takes longer counts as failed, so it can't block the saves after it. */
  timeLimitMs: 5_000,
  /** The wait after a failed save. It doubles each time, up to the longest one. */
  firstRetryMs: 1_000,
  longestRetryMs: 30_000,
  /** How long a server that is shutting down waits for its last saves. */
  shutdownLimitMs: 10_000,
};

export const startup = {
  /** The wait before trying again when the database can't be reached. */
  retryMs: 5_000,
};

/** An anime with fewer characters than this goes into Special Mentions. */
export const minCategorySize = 10;

/** Throws if the attribute list is broken, so the server never starts with bad scoring. */
export function assertValidAttributes(list: Attribute[]): void {
  const keys = new Set(list.map((attribute) => attribute.key));
  if (keys.size !== list.length) throw new Error('Two attributes share the same key.');

  if (list.some(({ weight }) => !Number.isInteger(weight) || weight <= 0)) {
    throw new Error('Every attribute weight must be a whole number above 0.');
  }

  const total = list.reduce((sum, { weight }) => sum + weight, 0);
  if (total !== 100) throw new Error(`Attribute weights must add up to 100, but they add up to ${total}.`);
}
