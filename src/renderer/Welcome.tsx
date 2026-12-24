import { useEffect, useState } from 'react';

/** Fills the main area while no server is connected. */
export function Welcome({ onConnect }: { onConnect: () => void }) {
  const [name, setName] = useState('');

  useEffect(() => {
    void window.api.appName().then(setName);
  }, []);

  return (
    <div className="empty welcome">
      <h1>{name}</h1>
      <p className="tagline">for Proxmox Virtual Environment</p>
      <p>Connect to a server to see its virtual machines and containers.</p>
      <button type="button" className="primary" onClick={onConnect}>
        Connect to a server
      </button>
    </div>
  );
}
