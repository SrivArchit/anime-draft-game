// The feats that earn titles, read from a finished match.
//
// Titles need what XP needs: a signed-in opponent, half of the slots filled, and a player who
// placed their own cards. awards.ts checks that, and only then asks here.

import type { TitleKey } from '@anime-draft/shared';
import { xpSettings } from '../config/game.ts';
import type { SavedMatch } from '../persistence/savedMatch.ts';

/** Which titles this match counts for. Teammates share a build, so they share its feats. */
export function findFeats(match: SavedMatch, playerId: string): TitleKey[] {
  const { mode, howToWin } = match.settings;
  const hasWon = match.winnerIds.includes(playerId);
  // Null after a walkover, and when it couldn't be worked out.
  const explained = match.luckOrSkill?.sides.find(({ playerIds }) => playerIds.includes(playerId));
  const perfect = mode === 'mega-draft' ? xpSettings.perfectFitInMegaDraft : xpSettings.perfectFit;
  const negRounds = (match.clashRounds ?? []).filter(({ label, wonBy }) => label === 'neg' && wonBy.includes(playerId)).length;
  const lastBrokeRound = match.attributes.length - xpSettings.brokeRoundsLeft;
  const wentBroke = match.broke.some((broke) => broke.playerId === playerId && broke.round <= lastBrokeRound);
  const isClose = isCloseMatch(match, playerId);

  // Record makes TypeScript ask for every title.
  const feats: Record<TitleKey, boolean> = {
    'unlucky-genius': hasWon && explained?.luck === 'very-unlucky',
    'perfect-fit': explained !== undefined && explained.placing >= perfect,
    'broke-billionaire': hasWon && mode === 'bid-war' && wentBroke,
    'no-mercy': hasWon && negRounds >= xpSettings.negRounds,
    'trash-collector': hasWon && howToWin === 'lowest-score',
    'by-a-hair': hasWon && isClose,
    'so-close': !hasWon && isClose,
    'big-brain': false, // only the daily questions count for it
    'final-boss': false, // and only the Tower for these two
    secret: false,
  };
  return (Object.keys(feats) as TitleKey[]).filter((title) => feats[title]);
}

/**
 * Whether less than a point lies between this player and the winner, or for the winner between
 * them and whoever came next. A draw isn't close, because nobody lost it, and in a Clash the
 * rounds decide, not the scores.
 */
function isCloseMatch({ endReason, settings, winnerIds, results, players }: SavedMatch, playerId: string): boolean {
  if (endReason !== 'completed' || settings.howToWin === 'clash') return false;
  const scoreOf = (id: string | undefined) => results.find((result) => result.playerId === id)?.score ?? null;
  const teamOf = (id: string) => players.find((player) => player.playerId === id)?.team ?? null;
  const isSameSide = (id: string) => id === playerId || (teamOf(id) !== null && teamOf(id) === teamOf(playerId));

  const own = scoreOf(playerId);
  const others = winnerIds.includes(playerId)
    ? results.filter((result) => !isSameSide(result.playerId)).map(({ score }) => score)
    : [scoreOf(winnerIds[0])];
  const gaps = others.flatMap((score) => (own === null || score === null ? [] : [Math.abs(own - score)]));
  const smallest = Math.min(...gaps); // Infinity when there is nobody to compare with
  return smallest > 0 && smallest < xpSettings.closeGap;
}
