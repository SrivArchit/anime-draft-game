import type { AccountPicture } from '@anime-draft/shared';
import { useEffect, useState } from 'react';
import { useAccount } from '../account/useAccount.ts';
import { CharacterPicture } from './CharacterPicture.tsx';
import { Dialog, panelHeading, useOpenDialog } from './Dialog.tsx';
import { LinkButton } from './LinkButton.tsx';
import { Problem } from './Problem.tsx';
import { useAccountAction } from './useAccountAction.ts';

/** The game's own characters by anime, in the order the server sends them. */
function groupByAnime(pictures: AccountPicture[]): [string, AccountPicture[]][] {
  const groups = new Map<string, AccountPicture[]>();
  for (const picture of pictures) groups.set(picture.anime, [...(groups.get(picture.anime) ?? []), picture]);
  return [...groups];
}

/** A click on a face takes it at once. There are no uploads: only the game's characters. */
export function PictureDialog({ current, onClose }: { current: string | null; onClose: () => void }) {
  const { choosePicture, loadPictures } = useAccount();
  const { problem, run } = useAccountAction();
  const [pictures, setPictures] = useState<AccountPicture[] | 'failed' | null>(null);
  const ref = useOpenDialog();

  useEffect(() => {
    let isOpen = true;
    void loadPictures().then((found) => isOpen && setPictures(found ?? 'failed'));
    return () => void (isOpen = false);
    // Once, when it opens. The function is the same one every time.
  }, [loadPictures]);

  async function choose(characterId: string | null) {
    if (await run(() => choosePicture(characterId))) ref.current?.close();
  }

  return (
    <Dialog ref={ref} labelledBy="picture-title" isWide onClose={onClose}>
      <h2 id="picture-title" tabIndex={-1} className={panelHeading}>
        Choose a picture
      </h2>
      <div className="text-[15px] text-highlight not-empty:mt-3">
        <Problem text={pictures === 'failed' ? 'The pictures didn’t load. Close this and try again.' : problem} />
      </div>
      {pictures === null && <p className="mt-3 text-text-2">Loading the pictures…</p>}
      {Array.isArray(pictures) && (
        <div data-pictures className="-mx-2 mt-3 max-h-[min(460px,52svh)] overflow-y-auto px-2 pb-2">
          {groupByAnime(pictures).map(([anime, group]) => (
            <section key={anime} aria-label={anime}>
              <h3 className="mt-4 mb-2 font-body text-[15px] font-bold text-text-2">{anime}</h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-2">
                {group.map((picture) => (
                  <button
                    key={picture.characterId}
                    type="button"
                    title={picture.name}
                    aria-label={picture.name}
                    aria-pressed={picture.characterId === current}
                    onClick={() => void choose(picture.characterId)}
                    className="m-0 aspect-square cursor-pointer rounded-none border-line-2 bg-transparent p-0 hover:border-highlight aria-pressed:border-[3px] aria-pressed:border-highlight"
                  >
                    <CharacterPicture character={picture} shape="face" isLazy />
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
      <div className="mt-4 flex flex-wrap justify-between gap-x-6">
        <LinkButton type="button" onClick={() => ref.current?.close()}>
          Close
        </LinkButton>
        {current !== null && (
          <LinkButton type="button" onClick={() => void choose(null)}>
            Use no picture
          </LinkButton>
        )}
      </div>
    </Dialog>
  );
}
