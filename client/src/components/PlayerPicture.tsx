import type { Account } from '@anime-draft/shared';
import { CharacterPicture } from './CharacterPicture.tsx';
import { initialsOf } from './pictureUrl.ts';

/** A player's own picture, or their initials until they choose one. Fills the box it is in. The name must stand next to it. */
export function PlayerPicture({ account: { picture, username } }: { account: Account }) {
  if (picture) return <CharacterPicture character={picture} shape="face" />;
  return (
    <div aria-hidden className="@container-[size] size-full bg-bg-2">
      <div className="grid size-full place-items-center font-display text-[max(13px,36cqmin)] leading-none text-highlight">{initialsOf(username)}</div>
    </div>
  );
}
