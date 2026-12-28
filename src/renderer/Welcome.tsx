import { useEffect, useState } from 'react';
import logo from '../../build/icon.png';

/** Fills the main area while no server is connected. */
export function Welcome({ onConnect }: { onConnect: () => void }) {
  const [name, setName] = useState('');

  useEffect(() => {
    void window.api.appName().then(setName);
  }, []);

  return (
    <div className="empty welcome">
      <img src={logo} alt="" width="160" height="160" />
      <h1>{name}</h1>
      <p className="tagline">for Proxmox Virtual Environment</p>
      <p>Connect to a server to see its virtual machines and containers.</p>
      <button type="button" className="primary" onClick={onConnect}>
        Connect to a server
      </button>
    </div>
  );
}
