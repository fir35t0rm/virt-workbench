import { useCallback, useEffect, useState } from 'react';
import type { SessionInfo } from '../shared/types.ts';
import { ConnectDialog } from './ConnectDialog.tsx';
import { Workspace } from './Workspace.tsx';

export interface Session extends SessionInfo {
  /** Why the host ended the session. The server stays listed so the user can sign in again. */
  ended?: string;
}

export function App() {
  const [sessions, setSessions] = useState<Session[]>([]);
  /** Servers that stay in the sidebar while they are not connected. */
  const [saved, setSaved] = useState<SessionInfo[]>([]);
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

  const loadSaved = useCallback(() => void window.api.savedServers().then(setSaved), []);
  useEffect(loadSaved, [loadSaved]);

  const [idleWarning, setIdleWarning] = useState(false);
  useEffect(() => window.api.onIdleWarning(setIdleWarning), []);

  function signedIn(info: SessionInfo) {
    setSessions((all) =>
      all.some((item) => item.address === info.address)
        ? all.map((item) => (item.address === info.address ? info : item))
        : [...all, info],
    );
    setConnecting(null);
    // The user may have just chosen to have this server remembered, or not any more.
    loadSaved();
  }

  const drop = (address: string) =>
    setSessions((all) => all.filter((item) => item.address !== address));

  return (
    <>
      <Workspace
        sessions={sessions}
        saved={saved}
        onConnect={(previous) => setConnecting({ previous })}
        onDisconnect={(address) => {
          void window.api.signOut(address);
          drop(address);
        }}
        onForget={(address) => {
          void window.api.forgetServer(address).then(loadSaved);
          drop(address);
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
