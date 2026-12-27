// Writes a pick into a match. A turn's pick and a Bid war's placement both use it, so the
// two are always recorded, and later scored, in the same way.

import type { Attribute } from '../config/game.ts';
import { buildOf, findPlayer, hasFullProfile, ratingOf, type DraftCharacter, type Match, type Selection } from './match.ts';

type Pick = { turnId: number; playerId: string; attribute: Attribute; character: DraftCharacter; source: Selection['source'] };

export function recordPick(match: Match, { turnId, playerId, attribute, character, source }: Pick, now: number): void {
  match.selections.push({
    turnId,
    playerId,
    attributeKey: attribute.key,
    character: {
      characterId: character.slug,
      name: character.name,
      title: character.title,
      anime: character.anime,
      imageUrl: character.imageUrl,
    },
    source,
    rating: ratingOf(character, attribute.key),
    ratingVersion: character.ratingVersion,
    pickedAt: now,
  });

  // An auto-pick can fill the last attribute of someone who is reconnecting, or of their
  // team. They have no turns left, so they keep their place instead of forfeiting.
  for (const builderId of buildOf(match, playerId)) {
    const player = findPlayer(match, builderId);
    if (player.status === 'active' && player.connection === 'reconnecting' && hasFullProfile(match, builderId)) {
      player.connection = 'offline';
      player.graceEndsAt = null;
    }
  }
}
