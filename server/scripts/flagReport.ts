// The rows of server/data/flags.csv: for each pick that players flagged, how many said
// it should be better or worse, and in how many matches. Built only from the flags, the
// characters' names and the names of the Clash labels, so a rating can't end up in the file.
//
// A flag from a Clash also says what the pick was up against and how close it was, so
// those get rows of their own: "worse against Goku, Neg diff" is not the same complaint
// as "worse" alone.

import type { Flag } from '../src/persistence/flagStore.ts';

export type FlagRow = {
  id: string;
  name: string;
  attribute: string;
  better: number;
  worse: number;
  /** How many different matches these flags came from. */
  matches: number;
  /** After a Clash: the names of the characters it was up against, joined by " & ". Empty otherwise. */
  upAgainst: string;
  /** After a Clash: how close the round was, such as "Neg diff". Empty otherwise. */
  clashLabel: string;
};

/** Flags saved before there was a Clash have no clash field. */
type FlagFields = Pick<Flag, 'characterId' | 'attributeKey' | 'direction' | 'gameId'> & { clash?: Flag['clash'] };

/** For a character that is no longer in the database. */
export const missingName = '(not in the database)';

/**
 * One row per character and attribute, most-flagged first. On a tie, the one from more
 * matches comes first, because many players agree more than one player clicking often.
 */
export function buildFlagRows(
  flags: FlagFields[],
  names: Map<string, string>,
  attributes: { key: string; name: string }[],
  clashLabels: { key: string; name: string }[],
): FlagRow[] {
  const groups = new Map<string, { row: FlagRow; games: Set<string>; order: number }>();
  const orderOf = (key: string) => attributes.findIndex((attribute) => attribute.key === key);

  for (const { characterId, attributeKey, direction, gameId, clash = null } of flags) {
    // The same opponents in any order are the same row.
    const againstIds = [...(clash?.againstIds ?? [])].sort();
    const groupKey = JSON.stringify([characterId, attributeKey, againstIds, clash?.label ?? null]);
    let group = groups.get(groupKey);
    if (!group) {
      const attribute = attributes.find(({ key }) => key === attributeKey)?.name ?? attributeKey;
      const upAgainst = againstIds.map((id) => names.get(id) ?? missingName).join(' & ');
      const clashLabel = clash ? (clashLabels.find(({ key }) => key === clash.label)?.name ?? clash.label) : '';
      const row = { id: characterId, name: names.get(characterId) ?? missingName, attribute, better: 0, worse: 0, matches: 0, upAgainst, clashLabel };
      group = { row, games: new Set(), order: orderOf(attributeKey) };
      groups.set(groupKey, group);
    }
    group.row[direction] += 1;
    group.games.add(gameId);
    group.row.matches = group.games.size;
  }

  const total = ({ row }: { row: FlagRow }) => row.better + row.worse;
  return [...groups.values()]
    .sort(
      (a, b) =>
        total(b) - total(a) ||
        b.row.matches - a.row.matches ||
        a.row.id.localeCompare(b.row.id, 'en', { numeric: true }) ||
        a.order - b.order ||
        a.row.upAgainst.localeCompare(b.row.upAgainst) ||
        a.row.clashLabel.localeCompare(b.row.clashLabel),
    )
    .map(({ row }) => row);
}

const header = ['Id', 'Name', 'Attribute', 'Should be better', 'Should be worse', 'Matches', 'Up against', 'Clash label'];

/** A value with a comma, quote or line break goes in quotes, with its quotes doubled. */
const cell = (value: string | number): string => {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export function toCsv(rows: FlagRow[]): string {
  const lines = rows.map(({ id, name, attribute, better, worse, matches, upAgainst, clashLabel }) => [
    id,
    name,
    attribute,
    better,
    worse,
    matches,
    upAgainst,
    clashLabel,
  ]);
  return [header, ...lines].map((line) => line.map(cell).join(',')).join('\r\n') + '\r\n';
}
