import type { ReactNode } from 'react';
import type { DeviceKind, Guest, Setting } from '../shared/types.ts';
import { serverName } from './guestActions.ts';
import { Notes } from './Notes.tsx';
import { TagList } from './TagList.tsx';
import type { SettingsState } from './useGuestSettings.ts';

// Drawn for this project, so no icon licence applies.
const ICONS: Record<DeviceKind, ReactNode> = {
  memory: <path d="M2 6h16v7H2zM5 13v2M8 13v2M12 13v2M15 13v2M6 9h.01M10 9h.01M14 9h.01" />,
  processor: <path d="M5 5h10v10H5zM8 8h4v4H8zM8 2v3M12 2v3M8 15v3M12 15v3M2 8h3M2 12h3M15 8h3M15 12h3" />,
  disk: <path d="M4 4h12l2 8v4H2v-4zM2 12h16M14 14h.01" />,
  cd: <path d="M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM10 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4z" />,
  network: <path d="M7 2h6v5H7zM2 13h6v5H2zM12 13h6v5h-6zM10 7v3M5 13v-3h10v3" />,
  display: <path d="M2 3h16v11H2zM7 18h6M10 14v4" />,
  usb: <path d="M10 18V3M7 6l3-3 3 3M10 14l-4-2v-2M10 12l4-2V8" />,
  pci: <path d="M3 2v16M3 5h14v8H3M6 13v3M9 13v3M12 13v3" />,
  serial: <path d="M2 6h16l-2 8H4zM7 9h.01M10 9h.01M13 9h.01M8 11h.01M12 11h.01" />,
  sound: <path d="M3 8v4h3l4 4V4L6 8zM13 7a4 4 0 0 1 0 6M15 4a8 8 0 0 1 0 12" />,
  chip: <path d="M4 4h12v12H4zM7 7h6v6H7z" />,
  unused: <path d="M4 4h12l2 8v4H2v-4zM2 12h16" strokeDasharray="2 2" />,
};

export function DeviceIcon({ kind }: { kind: DeviceKind }) {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        {ICONS[kind]}
      </g>
    </svg>
  );
}

/** A setting's value, with what it becomes after a restart. */
function Value({ value, pending }: Pick<Setting, 'pending'> & { value: ReactNode }) {
  return (
    <dd>
      {value}
      {pending !== undefined && <span className="pending">After a restart: {pending}</span>}
    </dd>
  );
}

/** The guest's devices and notes. */
export function GuestSummary({ settings, error }: SettingsState) {
  return (
    <>
      {error && (
        <p className="message" role="alert">
          The settings could not be read. {error}
        </p>
      )}
      {!settings && !error && <p className="muted">Loading settings…</p>}
      {settings && (
        <>
          <details open>
            <summary>Devices</summary>
            <dl className="devices">
              {settings.devices.map((item) => (
                <div key={item.id} data-setting={item.id}>
                  <dt>
                    <DeviceIcon kind={item.kind} />
                    {item.label}
                  </dt>
                  <Value {...item} />
                </div>
              ))}
            </dl>
          </details>
          <details open>
            <summary>Notes</summary>
            {settings.notes ? <Notes text={settings.notes} /> : <p className="notes muted">No notes.</p>}
          </details>
        </>
      )}
    </>
  );
}

/** Facts about the guest, shown below its screen. */
export function GuestFacts({ guest, status, settings }: SettingsState & { guest: Guest; status: string }) {
  const facts: (Pick<Setting, 'id' | 'label' | 'pending'> & { value: ReactNode })[] = [
    { id: 'state', label: 'State', value: status.charAt(0).toUpperCase() + status.slice(1) },
    { id: 'server', label: 'Server', value: `${serverName(guest.server)}, node ${guest.node}` },
    ...(guest.tags.length > 0 ? [{ id: 'tags', label: 'Tags', value: <TagList tags={guest.tags} /> }] : []),
    ...(settings?.options ?? []),
  ];
  if (settings?.created) {
    facts.push({ id: 'created', label: 'Created on', value: new Date(settings.created).toLocaleString() });
  }
  return (
    <details open className="facts">
      <summary>{guest.type === 'lxc' ? 'Container details' : 'Virtual machine details'}</summary>
      <dl>
        {facts.map((item) => (
          <div key={item.id} data-setting={item.id}>
            <dt>{item.label}</dt>
            <Value {...item} />
          </div>
        ))}
      </dl>
    </details>
  );
}
