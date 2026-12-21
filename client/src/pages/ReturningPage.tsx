import { panelHeading } from '../components/Dialog.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { Panel } from '../components/Panel.tsx';

/** After a refresh, until the server has sent the room. */
export function ReturningPage() {
  return (
    <Panel>
      <PageHeading className={panelHeading}>Returning to your seat…</PageHeading>
      <p className="mt-3">This can take a few seconds. Keep this page open.</p>
    </Panel>
  );
}
