import { useMedia } from '../scene/useMedia.ts';
import { ReactionButton } from './Reactions.tsx';
import { SoundButton } from './SoundButton.tsx';

/**
 * A Mega draft's buttons beside Leave. A phone's status line has no room for a third
 * button: at 360px its text would get about 50px. So there the emoji are at the top of
 * the sound panel, whose button then says so. The panel opens downwards from the top of
 * the page, so all six show at once.
 */
export function SoundAndReactions() {
  const isPhone = useMedia('(width < 620px)');
  if (isPhone) return <SoundButton withReactions />;
  return (
    <>
      <ReactionButton />
      <SoundButton />
    </>
  );
}
