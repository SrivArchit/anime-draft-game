import { useMedia } from '../scene/useMedia.ts';
import { ReactionButton } from './Reactions.tsx';
import { SoundButton } from './SoundButton.tsx';

/**
 * The draft's buttons beside Leave. Below a laptop's width the status panel has no room
 * for a third button, so there the emoji are in the sound panel, whose button then says so.
 */
export function SoundAndReactions() {
  const isNarrow = useMedia('(width < 1024px)');
  if (isNarrow) return <SoundButton withReactions />;
  return (
    <>
      <ReactionButton />
      <SoundButton />
    </>
  );
}
