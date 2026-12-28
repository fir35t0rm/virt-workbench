import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Backup, BackupList, BackupMode, NewBackup } from '../shared/backups.ts';
import type { Guest, Result } from '../shared/types.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { serverName } from './guestActions.ts';

interface Props {
  /** As it is in the list now. */
  guest: Guest;
  /** What the host is doing with the guest, if anything. */
  progress: string | undefined;
  /** The host's log of the backup that runs, or of the last one made here. */
  log: string[];
  /** Runs a task on the guest, and gives the reason if it fails. */
  onWork: (guest: Guest, progress: string, label: string, task: () => Promise<Result<void>>) => Promise<string>;
  onClose: () => void;
}

const NEW = 'new';
const LOG = 'log';
export const BACKING_UP = 'backing up…';

const MODES: Record<BackupMode, { label: string; hint: string }> = {
  snapshot: { label: 'Snapshot', hint: 'The guest keeps running.' },
  suspend: { label: 'Suspend', hint: 'The guest is paused for part of the backup. Use this if Snapshot does not work.' },
  stop: {
    label: 'Stop',
    hint: 'A running guest is shut down first and started again. This is the safest copy, but its services go offline.',
  },
};

const when = (backup: Backup) => (backup.taken > 0 ? new Date(backup.taken).toLocaleString() : 'Unknown');

function inWords(bytes: number): string {
  const gib = bytes / 1024 ** 3;
  return gib >= 0.1 ? `${Number(gib.toFixed(gib >= 10 ? 1 : 2))} GiB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MiB`;
}

/** Lists a guest's backups and makes new ones. It does not restore or delete any. */
export function BackupsDialog({ guest, progress, log, onWork, onClose }: Props) {
  const { server, vmid } = guest;
  const dialog = useRef<HTMLDialogElement>(null);
  const [list, setList] = useState<BackupList | null>(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  /** The volume of a backup, or NEW or LOG. */
  const [open, setOpen] = useState('');
  const [asking, setAsking] = useState<NewBackup | null>(null);
  const busy = progress !== undefined;
  const backingUp = progress?.startsWith(BACKING_UP) ?? false;

  const read = useCallback(async () => {
    const result = await window.api.backups(server, vmid);
    if (result.ok) setList(result.value);
    else setError(result.error);
  }, [server, vmid]);

  useEffect(() => {
    dialog.current?.showModal();
    void read();
  }, [read]);

  async function backUp(backup: NewBackup) {
    setAsking(null);
    setError('');
    setDone(false);
    setOpen(LOG);
    const problem = await onWork(guest, BACKING_UP, 'Backup', () => window.api.backUp(server, vmid, backup));
    setError(problem);
    setDone(!problem);
    await read();
  }

  const backups = list?.backups ?? [];
  const chosen = backups.find((item) => item.volume === open);
  const cannot = !guest.canBackup
    ? 'You do not have permission to see or make backups. It needs VM.Backup.'
    : list?.storages.length === 0
      ? 'Your account needs Datastore.AllocateSpace on a storage for backups.'
      : '';

  return (
    <>
      <dialog
        ref={dialog}
        className="card settings"
        aria-labelledby="backups-title"
        onCancel={(event) => {
          event.preventDefault();
          onClose();
        }}
      >
        <h2 id="backups-title">
          Backups of {vmid} {guest.name}
        </h2>
        <p className="muted">Server: {serverName(server)}</p>
        {error && (
          <p className="message" role="alert">
            {error}
          </p>
        )}
        {list && list.unread.length > 0 && (
          <p className="advice">These storages did not answer, so their backups are missing here: {list.unread.join(', ')}.</p>
        )}
        <div role="status">
          {busy && (
            <p className="advice">
              This guest is {progress}{progress?.endsWith('%') && '.'} This can take a while. You can close this window, and it carries on.
            </p>
          )}
          {done && !busy && <p className="advice">The backup is finished.</p>}
        </div>
        {!list && !error && <p className="muted">Loading backups…</p>}
        {list && (
          <div className="sections">
            <nav aria-label="Backups">
              {backups.map((backup) => (
                <button
                  key={backup.volume}
                  type="button"
                  data-backup={backup.volume}
                  aria-current={backup.volume === open}
                  onClick={() => setOpen(backup.volume)}
                >
                  <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
                    <path
                      d="M3 3h14v4H3zM4.500 7v10h11V7M8 10.500h4"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <span>{when(backup)}</span>
                  <span className="muted">
                    {inWords(backup.size)} on {backup.storage}
                    {backup.isProtected && ' · protected'}
                  </span>
                </button>
              ))}
              {log.length > 0 && (
                <button type="button" className="add" aria-current={open === LOG} onClick={() => setOpen(LOG)}>
                  Log of the {backingUp ? 'running' : 'last'} backup
                </button>
              )}
              <button
                type="button"
                className="add"
                aria-disabled={Boolean(cannot) || busy}
                title={cannot}
                onClick={() => {
                  if (!cannot && !busy) setOpen(NEW);
                }}
              >
                Back up now
              </button>
            </nav>
            <fieldset key={open}>
              {open === NEW && <legend>Back up now</legend>}
              {open === NEW && (
                <BackupForm
                  guest={guest}
                  list={list}
                  busy={busy}
                  onSubmit={(backup) => {
                    if (backup.mode === 'stop' && guest.status === 'running') setAsking(backup);
                    else void backUp(backup);
                  }}
                />
              )}
              {open === LOG && (
                <>
                  <legend>Log of the {backingUp ? 'running' : 'last'} backup</legend>
                  {backingUp && (
                    <button type="button" onClick={() => void window.api.stopBackup(server, vmid)}>
                      Stop this backup
                    </button>
                  )}
                  <LogLines lines={log} />
                </>
              )}
              {chosen && (
                <>
                  <legend>{when(chosen)}</legend>
                  <dl>
                    <dt>Size</dt>
                    <dd>{inWords(chosen.size)}</dd>
                    <dt>Storage</dt>
                    <dd>{chosen.storage}</dd>
                    <dt>Protected from being deleted</dt>
                    <dd>{chosen.isProtected ? 'Yes' : 'No'}</dd>
                    <dt>Notes</dt>
                    <dd className="plain">{chosen.notes || 'None'}</dd>
                    <dt>File</dt>
                    <dd className="mono">{chosen.volume}</dd>
                  </dl>
                </>
              )}
              {open !== NEW && open !== LOG && !chosen && (
                <>
                  <legend>{backups.length === 0 ? 'No backups to show' : 'Select a backup'}</legend>
                  {cannot ? (
                    <p>{cannot}</p>
                  ) : (
                    backups.length === 0 && <p>There are none on the storages that your account can use.</p>
                  )}
                  <p className="muted">
                    To restore or delete a backup, use the Proxmox VE web page. This app does neither.
                  </p>
                </>
              )}
            </fieldset>
          </div>
        )}
        <div className="actions">
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </dialog>
      {asking && (
        <ConfirmDialog
          title={`Stop and back up ${vmid} ${guest.name}?`}
          text={`Server: ${serverName(server)}. The guest is shut down for the backup, and started again as soon as possible. Its services go offline until then.`}
          confirmLabel="Back up"
          onCancel={() => setAsking(null)}
          onConfirm={() => void backUp(asking)}
        />
      )}
    </>
  );
}

/** Follows the end of the log, unless the user scrolls up to read. */
function LogLines({ lines }: { lines: string[] }) {
  const box = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);
  return (
    <pre
      ref={box}
      className="log"
      tabIndex={0}
      onScroll={({ currentTarget: { scrollTop, clientHeight, scrollHeight } }) => {
        follow.current = scrollTop + clientHeight > scrollHeight - 20;
      }}
    >
      {lines.join('\n') || 'Waiting for the host…'}
    </pre>
  );
}

interface FormProps {
  guest: Guest;
  list: BackupList;
  busy: boolean;
  onSubmit: (backup: NewBackup) => void;
}

function BackupForm({ guest, list, busy, onSubmit }: FormProps) {
  const [backup, setBackup] = useState<NewBackup>({
    storage: list.storages.length === 1 ? list.storages[0]!.id : '',
    mode: 'snapshot',
    notes: guest.name,
    isProtected: false,
  });
  const set = (part: Partial<NewBackup>) => setBackup((old) => ({ ...old, ...part }));
  const free = list.storages.find((item) => item.id === backup.storage)?.free;
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!busy) onSubmit(backup);
  }
  return (
    <form onSubmit={submit}>
      {list.leftOut.length > 0 && (
        <p className="advice">
          Not in this backup: {list.leftOut.join(', ')}.{' '}
          {guest.type === 'lxc'
            ? 'Turn on "Backup" for them in Proxmox VE to include them. Folders of the server can never be included.'
            : 'Turn on "Backup" for them in Proxmox VE to include them.'}
        </p>
      )}
      <label>
        Storage
        <select name="backupStorage" value={backup.storage} required onChange={(event) => set({ storage: event.target.value })}>
          <option value="">Choose a storage</option>
          {list.storages.map((item) => (
            <option key={item.id}>{item.id}</option>
          ))}
        </select>
        {typeof free === 'number' && <span className="muted">{inWords(free)} free. Older backups are kept.</span>}
      </label>
      <label>
        Mode
        <select name="backupMode" value={backup.mode} onChange={(event) => set({ mode: event.target.value as BackupMode })}>
          {Object.entries(MODES).map(([mode, { label }]) => (
            <option key={mode} value={mode}>
              {label}
            </option>
          ))}
        </select>
        <span className="muted">{MODES[backup.mode].hint}</span>
      </label>
      <label>
        Notes
        <textarea name="backupNotes" rows={2} value={backup.notes} onChange={(event) => set({ notes: event.target.value })} />
      </label>
      <label className="check">
        <input
          type="checkbox"
          name="backupProtected"
          checked={backup.isProtected}
          onChange={(event) => set({ isProtected: event.target.checked })}
        />
        Protect this backup from being deleted
      </label>
      <button type="submit" className="primary" disabled={busy}>
        Back up now
      </button>
    </form>
  );
}
