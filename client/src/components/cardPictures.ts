import { useEffect, useState } from 'react';
import { pictureUrl } from './pictureUrl.ts';

type WithPicture = { imageUrl: string };

/** The longest wait for the first pictures of a fight. */
const longestWaitMs = 1_000;

/** While a picture is kept here, the browser has it ready, so a card shows it at once. */
let kept = new Map<string, { image: HTMLImageElement; isReady: Promise<void> }>();

function load(url: string) {
  const image = new Image();
  image.src = url;
  return { image, isReady: image.decode().catch(() => {}) }; // a missing picture shows the initials
}

/** Loads the large card pictures of these characters ahead, the first ones first. Only those of the newest list are kept. */
export function loadCardPictures(characters: WithPicture[]): void {
  const urls = characters.map(({ imageUrl }) => pictureUrl(imageUrl, 'card'));
  kept = new Map(urls.map((url) => [url, kept.get(url) ?? load(url)]));
}

/** Loads the card pictures of a fight. True while the first round's are still missing, but never for longer than a second. */
export function useWaitForPictures(rounds: { own: WithPicture; other: WithPicture }[]): boolean {
  const [isWaiting, setIsWaiting] = useState(true);
  useEffect(() => {
    const goOn = () => setIsWaiting(false);
    loadCardPictures(rounds.flatMap(({ own, other }) => [own, other]));
    void Promise.all([...kept.values()].slice(0, 2).map(({ isReady }) => isReady)).then(goOn);
    const timer = setTimeout(goOn, longestWaitMs);
    return () => clearTimeout(timer);
  }, []);
  return isWaiting;
}
