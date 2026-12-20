import { useState } from 'react';
import { initialsOf, pictureUrl, type PictureShape } from './pictureUrl.ts';

type Props = {
  character: { name: string; imageUrl: string };
  shape: PictureShape;
  /** The page has loaded this picture before, so it must not fade in. */
  isLoaded?: boolean;
};

/**
 * Fills the box it is in. The initials are always there, and the picture covers
 * them when it has loaded. So a slow or missing picture never leaves a hole.
 * The character's name must stand next to it, because a screen reader skips this.
 */
export function CharacterPicture({ character, shape, isLoaded = false }: Props) {
  const url = pictureUrl(character.imageUrl, shape);
  return (
    <div className="@container-[size] relative size-full overflow-hidden bg-bg-2" aria-hidden="true">
      <div className="absolute inset-0 grid place-items-center font-display text-[max(13px,32cqmin)] leading-none text-line-2">
        {initialsOf(character.name)}
      </div>
      {/* The key starts again for every picture, so an old one never stands in for a new one. */}
      <Picture key={url} url={url} isLoaded={isLoaded} />
    </div>
  );
}

function Picture({ url, isLoaded }: { url: string; isLoaded: boolean }) {
  const [hasLoaded, setHasLoaded] = useState(isLoaded);
  return (
    <img
      // A picture that the browser already has shows at once, without fading in again.
      ref={(image) => void (image?.complete && image.naturalWidth > 0 && setHasLoaded(true))}
      src={url}
      alt=""
      draggable={false}
      onLoad={() => setHasLoaded(true)}
      className={`absolute inset-0 size-full object-cover transition-opacity duration-200 ${hasLoaded ? '' : 'opacity-0'}`}
    />
  );
}
