import type { AnimeCategory } from '@anime-draft/shared';
import { attributes, minCategorySize } from '../config/game.ts';
import { CharacterModel, type TowerFloor } from './characterModel.ts';

/** A character as the game uses it. It holds private ratings, so never send it to a client. */
export type CatalogueCharacter = {
  slug: string;
  name: string;
  title: string;
  anime: string;
  categoryKey: string;
  imageUrl: string;
  ratings: Record<string, number>;
  ratingVersion: number;
  /** Never on the landing page. Matches still use the character. */
  isHidden?: boolean;
  /** PRIVATE. Only for the character that leads a boss of the Tower. */
  towerFloor?: TowerFloor | null;
};

export type CharacterCatalogue = {
  characters: CatalogueCharacter[];
  categories: AnimeCategory[];
};

type UncategorisedCharacter = Omit<CatalogueCharacter, 'categoryKey'>;

const specialMentions = { key: 'special-mentions', name: 'Special Mentions' };

/** Reads every playable character once. The game then never waits for the database to draw one. */
export async function loadCatalogue(): Promise<CharacterCatalogue> {
  const records = await CharacterModel.find({ isActive: true }).select('+ratings +towerFloor').sort({ slug: 1 }).lean();
  const playable: UncategorisedCharacter[] = [];

  for (const record of records) {
    const ratings = record.ratings as unknown as Record<string, number>;
    const missing = attributes.filter(({ key }) => !isRating(ratings[key])).map(({ name }) => name);
    if (missing.length > 0) {
      console.warn(`Skipping ${record.name}: no valid rating for ${missing.join(', ')}.`);
      continue;
    }
    playable.push({
      slug: record.slug,
      name: record.name,
      title: record.title ?? '',
      anime: record.anime,
      imageUrl: record.image.url,
      ratings,
      ratingVersion: record.ratingVersion,
      isHidden: record.isHidden === true,
      towerFloor: readTowerFloor(record.towerFloor),
    });
  }

  return buildCatalogue(playable);
}

/** Groups characters by anime. Anime with too few characters share Special Mentions. */
export function buildCatalogue(characters: UncategorisedCharacter[]): CharacterCatalogue {
  const byAnime = new Map<string, AnimeCategory>();
  for (const { anime } of characters) {
    const key = toKey(anime);
    const category = byAnime.get(key) ?? { key, name: anime, characterCount: 0 };
    category.characterCount += 1;
    byAnime.set(key, category);
  }

  const large = [...byAnime.values()].filter(({ characterCount }) => characterCount >= minCategorySize);
  const largeKeys = new Set(large.map(({ key }) => key));
  const categorised = characters.map((character) => {
    const key = toKey(character.anime);
    return { ...character, categoryKey: largeKeys.has(key) ? key : specialMentions.key };
  });

  const categories = large.sort((a, b) => a.name.localeCompare(b.name));
  const specialCount = categorised.filter(({ categoryKey }) => categoryKey === specialMentions.key).length;
  if (specialCount > 0) categories.push({ ...specialMentions, characterCount: specialCount });

  return { characters: categorised, categories };
}

/** Copies the fields by name. */
const readTowerFloor = (saved: { floor: number; lastFloor: number; part?: { from: number; to: number } | null } | null | undefined): TowerFloor | null =>
  saved ? { floor: saved.floor, lastFloor: saved.lastFloor, part: saved.part ? { from: saved.part.from, to: saved.part.to } : null } : null;

const isRating = (value: unknown) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100;

/** "Dragon Ball Z" becomes "dragon-ball-z". */
const toKey = (anime: string) =>
  anime
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');
