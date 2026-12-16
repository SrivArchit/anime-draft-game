import { PageHeading } from '../components/PageHeading.tsx';

/** After a refresh, until the server has sent the room. */
export function ReturningPage() {
  return (
    <>
      <PageHeading>Returning to your seat…</PageHeading>
      <p>This can take a few seconds. Keep this page open.</p>
    </>
  );
}
