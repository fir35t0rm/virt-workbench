import { useEffect, useRef, useState } from 'react';
import { author, dependencies } from '../../package.json';
import type { AboutInfo } from '../shared/types.ts';

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [about, setAbout] = useState<AboutInfo | null>(null);

  useEffect(() => {
    void window.api.about().then(setAbout);
  }, []);
  useEffect(() => {
    if (about) dialog.current?.showModal();
  }, [about]);

  if (!about) return null;

  const components = [
    {
      name: 'Electron',
      version: about.electron,
      licence: 'MIT',
      credit: 'Electron contributors; GitHub Inc.',
    },
    {
      name: 'noVNC',
      version: dependencies['@novnc/novnc'],
      licence: 'MPL-2.0',
      credit: 'The noVNC authors',
    },
    {
      name: 'xterm.js',
      version: dependencies['@xterm/xterm'],
      licence: 'MIT',
      credit: 'The xterm.js authors, SourceLair, Christopher Jeffrey',
    },
    {
      name: 'React',
      version: dependencies.react,
      licence: 'MIT',
      credit: 'Meta Platforms, Inc. and affiliates',
    },
    {
      name: 'Marked',
      version: dependencies.marked,
      licence: 'MIT',
      credit: 'MarkedJS, Christopher Jeffrey; Markdown by John Gruber',
    },
    {
      name: 'ws',
      version: dependencies.ws,
      licence: 'MIT',
      credit: 'Einar Otto Stangvik, Arnout Kazemier, Luigi Pinca and contributors',
    },
  ];

  return (
    <dialog
      ref={dialog}
      className="wide"
      aria-labelledby="about-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id="about-title">{about.name}</h2>
      <p>
        Version {about.version}, for Proxmox Virtual Environment. Not affiliated
        with or endorsed by Proxmox Server Solutions.
      </p>
      <p>
        © 2026 {author.name}.{' '}
        <button type="button" className="link" onClick={() => void window.api.openLink('author')}>
          {author.url.replace('https://', '')}
        </button>
      </p>
      <p>
        Made with AI. The code was written by Claude Opus 5.6, an AI model from Anthropic.
      </p>
      <table className="credits">
        <thead>
          <tr>
            <th scope="col">Main components</th>
            <th scope="col">Licence</th>
            <th scope="col">Credit</th>
          </tr>
        </thead>
        <tbody>
          {components.map((item) => (
            <tr key={item.name}>
              <td>
                {item.name} {item.version}
              </td>
              <td>{item.licence}</td>
              <td>{item.credit}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">Electron includes Chromium {about.chromium}.</p>
      <p>
        App icon by Harry Cox, made from{' '}
        <button type="button" className="link" onClick={() => void window.api.openLink('monitorIcon')}>
          “computer-desktop” by Heroicons
        </button>{' '}
        (MIT) and{' '}
        <button type="button" className="link" onClick={() => void window.api.openLink('benchIcon')}>
          “bench” by Material Design Icons
        </button>{' '}
        (Apache-2.0).
      </p>
      <div className="actions">
        <button type="button" onClick={() => void window.api.openLink('notices')}>
          Full licence notices
        </button>
        <button type="button" className="primary" onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  );
}
