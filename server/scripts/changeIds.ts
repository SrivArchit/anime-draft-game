// The one-time Id change: npm run characters:import -- --change-ids
//
// In December 2026 the sheet was renumbered, and the new Ids 1 to 94 already belonged
// to other characters (old Id 1 was Frieza, new Id 1 is Akame). So the characters in
// the database are matched to the sheet by anime + name, never by Id, and every Id
// changes in one transaction. A normal import refuses an Id whose character changed.

/** What the matching needs to know about a character. */
export type Identity = { slug: string; name: string; anime: string; isActive?: boolean };

/** One character whose Id changes. */
export type IdMove = { from: string; to: string; name: string; anime: string };

export type IdPlan = {
  /** Every character in the database with its row in the sheet, in old-Id order. Some keep their Id. */
  matched: IdMove[];
  /** Only the ones whose Id changes. Empty when the change was already saved. */
  moves: IdMove[];
  /** Sheet rows that no saved character matches. */
  newCharacters: Identity[];
  /** Characters already out of the game, such as the old sample. They keep their Id and stay out. */
  leftAlone: Identity[];
  /** If there is even one, nothing changes. */
  errors: string[];
};

/**
 * Anime + name, the same however the apostrophes, capitals and spaces are typed.
 * "Speed-o'-Sound Sonic" and "Speed-o’-Sound  sonic" are one character.
 */
export const identityKey = ({ anime, name }: Pick<Identity, 'anime' | 'name'>): string =>
  [anime, name].map((text) => text.normalize('NFC').replace(/[‘’ʼ`]/g, "'").trim().replace(/\s+/g, ' ').toLowerCase()).join(' / ');

/**
 * Matches every character in the game to exactly one sheet row, by anime + name.
 * Characters already out of the game are left as they are, but none may hold a new Id.
 */
export function planIdChange(saved: Identity[], sheet: Identity[]): IdPlan {
  const rowsByKey = Map.groupBy(sheet, identityKey);
  const errors: string[] = [];
  const matched: IdMove[] = [];
  const matchedBy = new Map<Identity, Identity>(); // sheet row → saved character
  const active = saved.filter(({ isActive }) => isActive !== false);
  const leftAlone = saved.filter(({ isActive }) => isActive === false);

  for (const character of [...active].sort(byId)) {
    const rows = rowsByKey.get(identityKey(character)) ?? [];
    const label = `${character.anime} / ${character.name} (Id ${character.slug})`;
    if (rows.length === 0) {
      errors.push(`${label} matches no row in the sheet.`);
      continue;
    }
    if (rows.length > 1) {
      errors.push(`${label} matches ${rows.length} rows: Ids ${rows.map(({ slug }) => slug).join(', ')}.`);
      continue;
    }
    const [row] = rows as [Identity];
    const other = matchedBy.get(row);
    if (other) {
      errors.push(`${label} and Id ${other.slug} both match the row with Id ${row.slug}.`);
      continue;
    }
    matchedBy.set(row, character);
    matched.push({ from: character.slug, to: row.slug, name: character.name, anime: character.anime });
  }

  // Ids are never reused, not even one that a character out of the game still holds.
  const leftAloneById = new Map(leftAlone.map((character) => [character.slug, character]));
  for (const { to, anime, name } of matched) {
    const holder = leftAloneById.get(to);
    if (holder) errors.push(`${anime} / ${name} would get Id ${to}, which ${holder.anime} / ${holder.name} still holds, out of the game.`);
  }

  return {
    matched,
    moves: errors.length > 0 ? [] : matched.filter(({ from, to }) => from !== to),
    newCharacters: sheet.filter((row) => !matchedBy.has(row)),
    leftAlone,
    errors,
  };
}

/**
 * The normal import's guard: an Id that is already saved must still be the same
 * character. Otherwise the import would overwrite one character with another.
 */
export function findIdConflicts(saved: Identity[], sheet: Identity[]): string[] {
  const savedById = new Map(saved.map((character) => [character.slug, character]));
  return sheet.flatMap((row) => {
    const current = savedById.get(row.slug);
    if (current === undefined || identityKey(current) === identityKey(row)) return [];
    return [`Id ${row.slug} is ${current.anime} / ${current.name} in the database, but ${row.anime} / ${row.name} in the sheet.`];
  });
}

/** The writes that the Id change and the restore need. Tests pass a fake. */
export type CharacterWrites = {
  /** Gives each character a new Id. Fails if a character is missing or an Id is taken. */
  changeIds: (changes: { from: string; to: string }[]) => Promise<void>;
  /** Deletes every character and saves these documents instead. */
  replaceAll: (documents: StoredDocument[]) => Promise<void>;
};

/** A saved character exactly as MongoDB holds it, ratings included. Never print one. */
export type StoredDocument = Record<string, unknown> & Identity;

export type CharacterTable = {
  readAll: () => Promise<StoredDocument[]>;
  /** Saves all the writes, or none of them if one fails. */
  inTransaction: (work: (writes: CharacterWrites) => Promise<void>) => Promise<void>;
};

/** A name no sheet Id can have, because Ids use only a-z, 0-9 and single hyphens. */
export const temporaryId = (id: string) => `__moving-${id}`;

/**
 * Moves every Id in one transaction. The Ids overlap (Frieza 1 → 91 while Akame
 * takes 1), and the database never allows two characters with one Id, not even
 * for a moment. So each one first moves to a temporary Id, then to its new one.
 */
export async function applyIdChange(moves: IdMove[], table: CharacterTable): Promise<void> {
  if (moves.length === 0) return;
  await table.inTransaction(async ({ changeIds }) => {
    await changeIds(moves.map(({ from }) => ({ from, to: temporaryId(from) })));
    await changeIds(moves.map(({ from, to }) => ({ from: temporaryId(from), to })));
  });
}

/** Number order for number Ids such as 2 and 10, text order for the rest. */
const byId = (a: Identity, b: Identity) => a.slug.localeCompare(b.slug, 'en', { numeric: true });
