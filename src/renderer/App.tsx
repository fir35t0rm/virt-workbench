import { useEffect, useState } from 'react';
import type { SessionInfo } from '../shared/types.ts';
import { ConnectDialog } from './ConnectDialog.tsx';
import { Workspace } from './Workspace.tsx';

export interface Session extends SessionInfo {
  /** Why the host ended the session. The server stays listed so the user can sign in again. */
  ended?: string;
}

export function App() {
  const [sessions, setSessions] = useState<Session[]>([]);
  /** The open connect dialog, with the session to renew if there is one. */
  const [connecting, setConnecting] = useState<{ previous?: SessionInfo } | null>(null);

  useEffect(
    () =>
      window.api.onSessionEnded(({ address, reason }) =>
        setSessions((all) =>
          all.map((item) => (item.address === address ? { ...item, ended: reason } : item)),
        ),
      ),
    [],
  );

  const [idleWarning, setIdleWarning] = useState(false);
  useEffect(() => window.api.onIdleWarning(setIdleWarning), []);

  function signedIn(info: SessionInfo) {
    setSessions((all) =>
      all.some((item) => item.address === info.address)
        ? all.map((item) => (item.address === info.address ? info : item))
        : [...all, info],
    );
    setConnecting(null);
  }

  return (
    <>
      <Workspace
        sessions={sessions}
        onConnect={(previous) => setConnecting({ previous })}
        onDisconnect={(address) => {
          void window.api.signOut(address);
          setSessions((all) => all.filter((item) => item.address !== address));
        }}
      />
      {idleWarning && (
        <p className="toast" role="alert">
          You will be signed out soon because nothing is happening here. Move the mouse or press a
          key in this window to stay signed in.
        </p>
      )}
      {connecting && (
        <ConnectDialog
          previous={connecting.previous}
          suggestLast={sessions.length === 0}
          onSignedIn={signedIn}
          onCancel={() => setConnecting(null)}
        />
      )}
    </>
  );
}
