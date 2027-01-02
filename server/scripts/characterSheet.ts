import { parse } from 'csv-parse/sync';
import { attributes } from '../src/config/game.ts';
import type { TowerFloor } from '../src/persistence/characterModel.ts';
import { firstBossFloor } from '../src/tower/bosses.ts';
import { isWebLink } from './imageFiles.ts';

export type SheetCharacter = {
  slug: string;
  name: string;
  /** Optional. Shown on the card under the name. */
  title: string;
  anime: string;
  /** A web link, or the name of a file in server/data/images. */
  imageSource: string;
  ratings: Record<string, number>;
  /** Never on the landing page. Matches still use the character. */
  isHidden: boolean;
  /** PRIVATE. Only for a character that leads a boss of the Tower. */
  towerFloor: TowerFloor | null;
};

export type SheetResult = {
  characters: SheetCharacter[];
  /** If there is even one error, nothing is imported. */
  errors: string[];
  notices: string[];
};

const requiredColumns = ['Id', 'Anime Name', 'Name', 'Title', ...attributes.map(({ name }) => name), 'Img Src'];
const effectColumns = ['Vid Src', 'Sound Src'];
const knownColumns = [...requiredColumns, 'Hidden', 'Tower Floor', ...effectColumns]; // only the first ones must be there

/**
 * Reads the sheet's CSV export and checks every row. It never touches the database.
 * `imageFiles` are the names of the files in server/data/images.
 */
export function readCharacterSheet(csv: string, imageFiles: ReadonlySet<string>): SheetResult {
  const rows: string[][] = parse(csv, { bom: true, trim: true, relax_column_count: true });
  const { columnIndex, errors, notices } = readHeader(rows[0] ?? []);
  if (errors.length > 0) return { characters: [], errors, notices };

  const characters: SheetCharacter[] = [];
  const rowBySlug = new Map<string, number>();
  const rowByIdentity = new Map<string, number>();
  const rowByFloor = new Map<number, number>();
  let hasWrongFloor = false;
  let effectLinks = 0;

  rows.forEach((cells, index) => {
    if (index === 0 || cells.every((cell) => cell === '')) return;

    const row = index + 1; // the row number shown in Google Sheets
    const cell = (column: string) => cells[columnIndex.get(normalise(column)) ?? -1] ?? '';
    const report = (message: string) => errors.push(`Row ${row} (${cell('Name') || 'no name'}): ${message}`);

    const slug = cell('Id');
    const name = curly(cell('Name'));
    const anime = curly(cell('Anime Name'));
    const imageSource = cell('Img Src');

    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
      report(`Id "${slug}" must use lowercase letters, numbers and single hyphens, such as naruto-minato-namikaze.`);
    } else if (rowBySlug.has(slug)) {
      report(`Id "${slug}" is already used in row ${rowBySlug.get(slug)}.`);
    } else {
      rowBySlug.set(slug, row);
    }

    if (name === '') report('Name is blank.');
    if (anime === '') report('Anime Name is blank.');
    const identity = `${normalise(anime)}/${normalise(name)}`;
    if (name !== '' && rowByIdentity.has(identity)) {
      report(`the same character is already in row ${rowByIdentity.get(identity)}.`);
    } else {
      rowByIdentity.set(identity, row);
    }

    if (imageSource === '') {
      report('Img Src is blank.');
    } else if (!isWebLink(imageSource) && !imageFiles.has(imageSource)) {
      report(
        `Img Src "${imageSource}" is not a file in server/data/images. ` +
          'Capitals and the ending, such as .jpg, must match. A link must start with https://.',
      );
    }

    const ratings: Record<string, number> = {};
    for (const attribute of attributes) {
      const value = cell(attribute.name);
      if (/^\d{1,3}$/.test(value) && Number(value) <= 100) ratings[attribute.key] = Number(value);
      else if (value === '') report(`${attribute.name} is blank.`);
      else report(`${attribute.name} is "${value}", but it must be a whole number from 0 to 100.`);
    }

    const hidden = cell('Hidden').toLowerCase();
    if (!['', 'yes', 'no'].includes(hidden)) report(`Hidden is "${cell('Hidden')}", but it must be yes, no or blank.`);

    const place = readTowerFloor(cell('Tower Floor'));
    const isTaken = place !== null && typeof place !== 'string' && rowByFloor.has(place.floor);
    if (typeof place === 'string') report(place);
    else if (isTaken) report(`Tower Floor ${place.floor} is already used in row ${rowByFloor.get(place.floor)}.`);
    else if (place) rowByFloor.set(place.floor, row);
    if (typeof place === 'string' || isTaken) hasWrongFloor = true;

    effectLinks += effectColumns.filter((column) => cell(column) !== '').length;
    characters.push({ slug, name, title: curly(cell('Title')), anime, imageSource, ratings, isHidden: hidden === 'yes', towerFloor: typeof place === 'string' ? null : place });
  });

  // Each boss knows the last floor, so that the server notices when one of them is missing.
  const lastFloor = Math.max(...rowByFloor.keys());
  for (const { towerFloor } of characters) if (towerFloor) towerFloor.lastFloor = lastFloor;
  let free = firstBossFloor;
  while (rowByFloor.has(free)) free += 1;
  // A floor that is written wrong isn't missing, so that is reported alone.
  if (free < lastFloor && !hasWrongFloor) errors.push(`Tower Floor: nobody stands on floor ${free}, but somebody does on ${lastFloor}. The floors must go up from ${firstBossFloor} without a gap.`);

  if (characters.length === 0) errors.push('The sheet has no characters below the header row.');
  const hiddenNames = characters.filter(({ isHidden }) => isHidden).map(({ name }) => name);
  if (hiddenNames.length > 0) notices.push(`Hidden from the landing page: ${hiddenNames.join(', ')}. Matches still use them.`);
  if (effectLinks > 0) notices.push(`Found ${effectLinks} video or sound links. They are future scope, so they were not imported.`);

  return { characters, errors, notices };
}

/** "11", or "16: 20-80" with the part of the list for the partners. Null if it is blank, and a text if something is wrong. */
function readTowerFloor(text: string): TowerFloor | string | null {
  if (text === '') return null;
  const [, floorText = '', partText] = /^(\d{1,3})(?:\s*:\s*(.*))?$/.exec(text) ?? [];
  if (floorText === '') return `Tower Floor is "${text}", but it must look like ${firstBossFloor}, or like ${firstBossFloor + 1}: 20-80.`;
  const floor = Number(floorText);
  if (floor < firstBossFloor) return `Tower Floor is ${floor}, but ${firstBossFloor} is the first floor that can have a boss from the sheet.`;
  if (floor === firstBossFloor) {
    return partText === undefined ? { floor, lastFloor: floor, part: null } : `Tower Floor ${floor} takes no part of the list, because this boss stands alone. Write only ${floor}.`;
  }
  if (partText === undefined) return `Tower Floor ${floor} needs the part of the list for the partners, such as ${floor}: 20-80.`;
  const [, from, to] = /^(\d{1,3})\s*[-–]\s*(\d{1,3})\s*%?$/.exec(partText) ?? [];
  const part = { from: Number(from), to: Number(to) };
  if (from === undefined || part.from >= part.to || part.to > 100) return `Tower Floor ${floor} has the part "${partText}", but it must be two numbers from 0 to 100, the smaller one first, such as 20-80.`;
  return { floor, lastFloor: floor, part };
}

/** Players see these texts, and every apostrophe on the page is the curly one. */
const curly = (text: string) => text.replace(/(?<=[\p{L}\p{N}])'/gu, '’');

function readHeader(header: string[]) {
  const columnIndex = new Map<string, number>();
  const errors: string[] = [];
  const notices: string[] = [];
  const known = new Set(knownColumns.map(normalise));

  const unknown: string[] = [];
  header.forEach((title, index) => {
    const key = normalise(title);
    if (key === '') return;
    if (columnIndex.has(key)) errors.push(`The column "${title}" appears more than once. Delete or rename one.`);
    else columnIndex.set(key, index);
    if (!known.has(key)) unknown.push(`"${title}"`);
  });

  const missing = requiredColumns.filter((column) => !columnIndex.has(normalise(column)));
  if (missing.length > 0) errors.push(`Missing columns: ${missing.join(', ')}.`);
  if (unknown.length > 0) {
    const message = `Columns that are not recognised: ${unknown.join(', ')}.`;
    // Next to a missing column this is probably a spelling slip. Otherwise it is just an extra column.
    if (missing.length > 0) errors.push(`${message} Check the spelling.`);
    else notices.push(`${message} They were ignored.`);
  }

  return { columnIndex, errors, notices };
}

/** Headers match even if their capitals or spaces differ. */
const normalise = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();
