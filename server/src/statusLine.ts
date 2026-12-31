// One short line a minute while npm run dev:phone runs, so a slow connection can be told
// apart from a slow server. It holds numbers only: no name, address, room code or rating.

import type { MatchSaver, SaveReport } from './rooms/matchSaver.ts';
import type { GameServer } from './sockets/handlers.ts';

/** How often the server checks that its own timers run on time. */
const tickMs = 200;

type Options = {
  io: GameServer;
  saver: MatchSaver;
  everyMs?: number;
  // Tests replace these.
  now?: () => number;
  print?: (line: string) => void;
};

/** Starts printing. Returns a function that stops it. */
export function startStatusLine({ io, saver, everyMs = 60_000, now = Date.now, print = console.log }: Options): () => void {
  // A timer that runs late means the server was busy with something else. On Windows a timer
  // is often up to about 16ms late even when nothing is busy.
  let expectedAt = performance.now() + tickMs;
  let lateTotal = 0;
  let lateWorst = 0;
  let ticks = 0;
  const ticking = setInterval(() => {
    const late = Math.max(0, performance.now() - expectedAt);
    lateTotal += late;
    lateWorst = Math.max(lateWorst, late);
    ticks += 1;
    expectedAt = performance.now() + tickMs;
  }, tickMs);

  const printing = setInterval(() => {
    // Only connections in a room, so a landing page someone left open doesn't count.
    const checks = [...io.of('/').sockets.values()].flatMap(({ data }) => (data.member ? [data.checkMs ?? null] : []));
    const delay = { averageMs: ticks > 0 ? lateTotal / ticks : 0, worstMs: lateWorst };
    print(describeStatus({ checks, delay, saves: saver.takeReport(), freeBytes: process.availableMemory(), now: now() }));
    lateTotal = 0;
    lateWorst = 0;
    ticks = 0;
  }, everyMs);

  // Neither keeps the server running on its own.
  ticking.unref();
  printing.unref();
  return () => {
    clearInterval(ticking);
    clearInterval(printing);
  };
}

type Status = {
  /** Each player's last connection check, or null before the first. */
  checks: (number | null)[];
  delay: { averageMs: number; worstMs: number };
  saves: { last: SaveReport | null; failed: number };
  /** What this process may still use. On a small host that is far less than the whole machine has. */
  freeBytes: number;
  now: number;
};

/**
 * For example:
 * 14:05 | Players: 48, 52, 310 ms | Server delay: 9 ms, worst 16 ms | Last save: 0.4 s, 12 s ago | Free memory: 5.2 GB
 */
export function describeStatus({ checks, delay, saves, freeBytes, now }: Status): string {
  const time = new Date(now).toTimeString().slice(0, 5);
  const known = checks.filter((ms) => ms !== null).sort((a, b) => a - b);
  const waiting = checks.length - known.length;
  const times = [...known.map(String), ...Array<string>(waiting).fill('?')];
  const players = checks.length === 0 ? 'none' : `${times.join(', ')} ms`;
  const server = `${Math.round(delay.averageMs)} ms, worst ${Math.round(delay.worstMs)} ms`;
  const megabytes = freeBytes / 1024 ** 2;
  const memory = megabytes < 1024 ? `${Math.round(megabytes)} MB` : `${(megabytes / 1024).toFixed(1)} GB`;
  return [time, `Players: ${players}`, `Server delay: ${server}`, `Last save: ${describeSaves(saves, now)}`, `Free memory: ${memory}`].join(' | ');
}

function describeSaves({ last, failed }: Status['saves'], now: number): string {
  if (!last) return 'none yet';
  const took = `${(last.tookMs / 1_000).toFixed(1)} s`;
  const ago = `${Math.round((now - last.endedAt) / 1_000)} s ago`;
  const text = last.ok ? `${took}, ${ago}` : `failed after ${took}, ${ago}`;
  return failed > 0 ? `${text}, ${failed} failed this minute` : text;
}
