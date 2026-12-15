import type { Health, PublicConfig } from '@anime-draft/shared';
import { useEffect, useState } from 'react';
import { fetchConfig, fetchHealth } from '../api.ts';
import { useIsConnected } from '../room/socket.ts';

type ServerData = { health: Health; config: PublicConfig };

/** Shows that every part of the project is connected. The landing page replaces it in Phase 5. */
export function StatusPage() {
  const isConnected = useIsConnected();
  const { data, failed } = useServerData(isConnected);

  return (
    <>
      <header className="bg-impact">
        <div className="mx-auto max-w-4xl px-5 pt-14 pb-10 sm:pt-20">
          <h1 className="max-w-xl text-5xl leading-[0.95] font-black tracking-tight italic sm:text-7xl">
            Anime Attribute Draft
          </h1>
          <p className="mt-5 max-w-md text-lg">
            This page checks that every part of the project can reach the others.
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-5 py-10">
        <dl className="grid gap-x-10 gap-y-5 sm:grid-cols-3" aria-live="polite">
          <Check label="Live connection" ok={isConnected} value={isConnected ? 'Connected' : 'Not connected'} />
          <Check
            label="MongoDB"
            ok={isConnected && data?.health.database === 'connected'}
            value={isConnected && data ? capitalise(data.health.database) : 'Unknown'}
          />
          <Check
            label="Characters"
            ok={isConnected && data !== null && data.health.characters > 0}
            value={isConnected && data ? `${data.health.characters} loaded` : 'Unknown'}
          />
        </dl>

        {!isConnected && (
          <Help>
            The page can't reach the server. Look in the terminal where you ran <Command>npm run dev</Command> for an
            error from “server”.
          </Help>
        )}
        {isConnected && failed && <Help>The server is running, but it could not send its game settings. Check its terminal.</Help>}
        {isConnected && data?.health.characters === 0 && (
          <Help>
            There are no characters yet. Run <Command>npm run characters:sample</Command>, then restart the server.
          </Help>
        )}

        {isConnected && data && <GameSettings config={data.config} />}
      </main>
    </>
  );
}

/** Loads the data again after every reconnect, so a restarted server shows its new characters. */
function useServerData(isConnected: boolean) {
  const [data, setData] = useState<ServerData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!isConnected) return;
    let isCurrent = true;
    Promise.all([fetchHealth(), fetchConfig()])
      .then(([health, config]) => {
        if (!isCurrent) return;
        setData({ health, config });
        setFailed(false);
      })
      .catch((error: unknown) => {
        console.error(error);
        if (isCurrent) setFailed(true);
      });
    return () => {
      isCurrent = false;
    };
  }, [isConnected]);

  return { data, failed };
}

function GameSettings({ config }: { config: PublicConfig }) {
  return (
    <div className="mt-12 grid gap-12 md:grid-cols-[3fr_2fr]">
      <section>
        <h2 className="text-2xl font-extrabold">Attributes to draft</h2>
        <ul className="mt-4 border-t-2 border-ink">
          {config.attributes.map(({ key, name, description }) => (
            <li key={key} className="grid gap-x-4 border-b border-line py-3 sm:grid-cols-[7rem_1fr]">
              <span className="font-bold">{name}</span>
              <span className="text-ink-soft">{description}</span>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="text-2xl font-extrabold">Anime categories</h2>
        <ul className="mt-4 border-t-2 border-ink">
          {config.animeCategories.map(({ key, name, characterCount }) => (
            <li key={key} className="flex justify-between gap-4 border-b border-line py-3">
              <span className="font-bold">{name}</span>
              <span className="text-ink-soft tabular-nums">
                {characterCount} {characterCount === 1 ? 'character' : 'characters'}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Check({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return (
    <div>
      <dt className="text-ink-soft">{label}</dt>
      <dd className={`text-2xl font-extrabold ${ok ? 'text-good' : 'text-bad'}`}>{value}</dd>
    </div>
  );
}

function Help({ children }: { children: React.ReactNode }) {
  return <p className="mt-8 max-w-prose border-l-4 border-bad bg-white px-4 py-3">{children}</p>;
}

function Command({ children }: { children: string }) {
  return <code className="font-mono text-[0.95em] font-semibold">{children}</code>;
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
