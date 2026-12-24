// Plays the game's sounds with Web Audio. Nothing here may break the game: a sound that
// is missing, can't be decoded, or plays in a browser without Web Audio is skipped.
//
// Browsers block sound until the player clicks or presses a key, so nothing plays before
// that. The effects download after the page has, so they never slow down the first
// screen, but are decoded only after that first click or key press. Decoded, they take
// about 8 MB. The theme takes 19 MB, so it also downloads only then, when it can start.
// While the sound is muted, nothing is decoded and the audio stands still.
//
// Each file is asked for with a fingerprint of its contents, such as pick.mp3?v=3f9a1c07d2.
// vite.config.ts makes them. A file that changes under the same name gets a new address,
// so no browser keeps playing the copy it saved before.
// Every sound that starts is also sent as an "anime-draft:sound" event on document, with
// its name, how many seconds until it starts, and how long it lasts. The browser tests
// listen for it.

import { effectNames, type SoundName } from './soundEvents.ts';
import type { SoundSettings } from './soundSettings.ts';

/** The background music, on every page. */
const themeName = 'soft-2-lofi-night';
/** The theme plays once from the start, then loops between these two points, in seconds. */
const loop = { start: 0.5, end: 53.8333 };
/** How long the theme takes to move to a page's level, or to fade in, in seconds. */
const levelFade = 1;
/** How long a volume that the player changes takes, in seconds. Short, so it feels direct. */
const settingFade = 0.1;

/** Every sound file's fingerprint, by name. vite.config.ts puts them here. */
declare const __SOUND_VERSIONS__: Record<string, string>;
const addressOf = (name: string): string => `/sounds/${name}.mp3?v=${__SOUND_VERSIONS__[name] ?? ''}`;

/** These never overlap: each waits for the one before to finish. */
const inTurns: readonly SoundName[] = ['match-start', 'card-reveal', 'your-turn'];
/** A card-reveal that would have to wait longer than this, after match-start, is left out. */
const longestWait: Partial<Record<SoundName, number>> = { 'card-reveal': 1 };

const buffers = new Map<string, AudioBuffer>();
let context: AudioContext | null = null;
let master: GainNode | null = null;
let music: GainNode | null = null;
/** Turns the theme down while win, lose or tie plays. */
let ducking: GainNode | null = null;
let effects: GainNode | null = null;
let theme: AudioBufferSourceNode | null = null;
/** When the last sound that takes turns ends, on the context's clock. */
let busyUntil = 0;
let settings: SoundSettings = { music: 100, effects: 100, muted: false };
let musicLevel = 0.4;
let isStarted = false;
/** Files that have downloaded but not been decoded yet. */
const waiting = new Map<string, ArrayBuffer>();
let isThemeAsked = false;

/** Downloads the effects once the page itself has loaded, and waits for the first click or key press. */
export function startLoading(): void {
  if (isStarted) return;
  isStarted = true;
  afterPageLoad(() => void download(effectNames));
  // A click or key press is what browsers accept as permission to play sound. Some keys
  // don't count, so every one tries again until the sound runs.
  for (const event of ['pointerdown', 'keydown'] as const) addEventListener(event, onGesture, { capture: true });
  document.addEventListener('visibilitychange', () => void runOrRest());
}

function afterPageLoad(then: () => void): void {
  if (document.readyState === 'complete') setTimeout(then, 0);
  else addEventListener('load', () => setTimeout(then, 0), { once: true });
}

/** Downloads these files one by one, in order. */
async function download(names: readonly string[]): Promise<void> {
  for (const name of names) {
    try {
      const response = await fetch(addressOf(name));
      if (response.ok) waiting.set(name, await response.arrayBuffer());
    } catch {
      // A missing file is simply never played.
    }
    void decode();
  }
}

const isMuted = (): boolean => settings.muted || (settings.music === 0 && settings.effects === 0);

/** Decodes what has downloaded, once there is a context and the sound isn't muted. */
async function decode(): Promise<void> {
  for (const [name, file] of waiting) {
    if (!context || isMuted()) return;
    waiting.delete(name);
    try {
      buffers.set(name, await context.decodeAudioData(file));
      if (name === themeName) startTheme();
    } catch {
      // A broken file is simply never played.
    }
  }
}

/** The theme downloads the first time there is a context and Music can be heard. */
function askForTheme(): void {
  if (isThemeAsked || !context || settings.muted || settings.music === 0) return;
  isThemeAsked = true;
  afterPageLoad(() => void download([themeName]));
}

function onGesture(): void {
  if (!context) unlock();
  else if (context.state === 'suspended') void runOrRest();
}

function unlock(): void {
  try {
    context = new AudioContext();
  } catch {
    // No Web Audio here, so no sound.
    for (const event of ['pointerdown', 'keydown'] as const) removeEventListener(event, onGesture, { capture: true });
    return;
  }
  master = context.createGain();
  music = context.createGain();
  ducking = context.createGain();
  effects = context.createGain();
  music.connect(ducking).connect(master);
  effects.connect(master);
  master.connect(context.destination);
  // Start at the chosen levels, not at full volume. The theme fades in from silence.
  master.gain.value = settings.muted ? 0 : 1;
  effects.gain.value = settings.effects / 100;
  music.gain.value = 0;
  applySettings(settings);
}

/** The audio runs only while the tab is showing and the sound isn't muted. */
async function runOrRest(): Promise<void> {
  try {
    if (document.hidden || isMuted()) await context?.suspend();
    else await context?.resume();
  } catch {
    // Nothing to do. The next change tries again.
  }
}

function startTheme(): void {
  const buffer = buffers.get(themeName);
  if (!context || !music || !buffer || theme) return;
  theme = context.createBufferSource();
  theme.buffer = buffer;
  theme.loop = true;
  theme.loopStart = loop.start;
  theme.loopEnd = Math.min(loop.end, buffer.duration);
  theme.connect(music);
  // It fades in from silence. After that it never stops or starts again, whatever the page.
  music.gain.cancelScheduledValues(context.currentTime);
  music.gain.setValueAtTime(0, context.currentTime);
  fadeTo(music.gain, musicVolume(), levelFade);
  theme.start();
  tell(themeName, 0, buffer.duration);
}

export type SoundHeard = { name: string; startsIn: number; seconds: number };

function tell(name: string, startsIn: number, seconds: number): void {
  const detail: SoundHeard = { name, startsIn, seconds };
  document.dispatchEvent(new CustomEvent('anime-draft:sound', { detail }));
}

/** Nothing is started that nobody could hear. */
const canPlay = (): boolean =>
  context !== null && context.state === 'running' && !document.hidden && !settings.muted && settings.effects > 0;

function start(name: SoundName, at: number): AudioBufferSourceNode | null {
  const buffer = buffers.get(name);
  if (!context || !effects || !buffer) return null;
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(effects);
  source.start(at);
  tell(name, Math.max(0, at - context.currentTime), buffer.duration);
  return source;
}

/**
 * Plays a sound once. match-start, card-reveal and your-turn take turns, so the card's
 * sound never covers "your turn". Every other sound starts at once.
 */
export function play(name: SoundName): void {
  if (!canPlay() || !context) return;
  try {
    if (!inTurns.includes(name)) {
      start(name, 0);
      return;
    }
    const now = context.currentTime;
    const at = Math.max(now, busyUntil);
    if (at - now > (longestWait[name] ?? Infinity)) return;
    const source = start(name, at);
    if (source?.buffer) busyUntil = at + source.buffer.duration;
  } catch {
    // A sound that can't play is skipped.
  }
}

/** Turns the theme down for this many seconds, then slowly back up. For win, lose and tie. */
export function duckMusic(seconds: number): void {
  if (!context || !ducking) return;
  const now = context.currentTime;
  ducking.gain.cancelScheduledValues(now);
  ducking.gain.setTargetAtTime(0, now, 0.15);
  ducking.gain.setTargetAtTime(1, now + seconds, 1);
}

/** Moves a volume in a straight line from where it is now to `value`, in this many seconds. */
function fadeTo(volume: AudioParam, value: number, seconds: number): void {
  if (!context) return;
  const now = context.currentTime;
  volume.cancelScheduledValues(now);
  volume.setValueAtTime(volume.value, now);
  volume.linearRampToValueAtTime(value, now + seconds);
}

/** The page's level for the theme, times the player's own Music volume. */
const musicVolume = (): number => (musicLevel * settings.music) / 100;

/** The theme's level on this page: 40% outside a match, 28% in one. It moves there in about a second. */
export function setMusicLevel(level: number): void {
  musicLevel = level;
  if (music) fadeTo(music.gain, musicVolume(), levelFade);
}

export function applySettings(next: SoundSettings): void {
  settings = next;
  if (!context || !master || !music || !effects) return;
  void runOrRest();
  void decode();
  askForTheme();
  fadeTo(master.gain, next.muted ? 0 : 1, settingFade);
  fadeTo(music.gain, musicVolume(), settingFade);
  fadeTo(effects.gain, next.effects / 100, settingFade);
}

/** How long a sound lasts, in seconds, or 0 if it hasn't loaded. */
export const lengthOf = (name: SoundName): number => buffers.get(name)?.duration ?? 0;
