import { useCallback, useEffect, useRef, useState, type ComponentProps, type FormEvent } from 'react';
import type { NewSnapshot, Snapshot, SnapshotList } from '../shared/snapshots.ts';
import type { Guest, Result } from '../shared/types.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { serverName } from './guestActions.ts';
import { snapshotRows } from './snapshotTree.ts';

interface Props {
  /** As it is in the list now. */
  guest: Guest;
  /** What the host is doing with the guest, if anything. */
  progress: string | undefined;
  /**
   * Runs a task on the guest and gives the reason if it fails. The task carries on if this window
   * is closed.
   */
  onWork: (guest: Guest, progress: string, label: string, task: () => Promise<Result<void>>) => Promise<string>;
  onClose: () => void;
}

const REFRESH_MS = 5000;
const NEW = 'new';
const HERE = 'here';

const when = (snapshot: Snapshot) => (snapshot.taken > 0 ? new Date(snapshot.taken).toLocaleString() : 'Unknown');

/** A name nobody has to think about, such as "snap-20261228-1830". */
function usualName(): string {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, '0');
  return `snap-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
}

/** Takes, reverts to and deletes a guest's snapshots. */
export function SnapshotsDialog({ guest, progress, onWork, onClose }: Props) {
  const { server, vmid } = guest;
  const dialog = useRef<HTMLDialogElement>(null);
  const [list, setList] = useState<SnapshotList | null>(null);
  const [error, setError] = useState('');
  /** The name of a snapshot, or NEW or HERE. */
  const [open, setOpen] = useState(HERE);
  const [asking, setAsking] = useState<ComponentProps<typeof ConfirmDialog> | null>(null);
  const busy = progress !== undefined;

  const hasList = useRef(false);
  const read = useCallback(async () => {
    const result = await window.api.snapshots(server, vmid);
    if (result.ok) {
      hasList.current = true;
      setList(result.value);
    } else if (!hasList.current) {
      // Later failures pass by themselves: a busy host can be slow to answer.
      setError(result.error);
    }
  }, [server, vmid]);

  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => {
    void read();
    const timer = window.setInterval(() => void read(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [read, busy]);

  async function work(doing: string, label: string, task: () => Promise<Result<void>>, then?: string) {
    setAsking(null);
    setError('');
    const problem = await onWork(guest, doing, label, task);
    setError(problem);
    await read();
    if (!problem && then) setOpen(then);
  }

  function askToRevert(snapshot: Snapshot, start: boolean) {
    const running = guest.status === 'running';
    const parts = [
      `Server: ${serverName(server)}.`,
      `The disks and settings go back to how they were on ${when(snapshot)}. Everything since then is lost, unless you take a snapshot first.`,
      running && 'It is running, and is cut off without shutting down.',
      snapshot.hasMemory
        ? 'It then carries on running from that moment.'
        : start
          ? 'It then starts.'
          : 'It is off afterwards.',
      "Disks added since then are kept as unused disks, and the guest's notes stay as they are now.",
    ];
    setAsking({
      title: `Revert ${vmid} ${guest.name} to "${snapshot.name}"?`,
      text: parts.filter(Boolean).join(' '),
      confirmLabel: 'Revert',
      onCancel: () => setAsking(null),
      onConfirm: () =>
        void work('reverting…', 'Revert', () => window.api.revertSnapshot(server, vmid, snapshot, start), HERE),
    });
  }

  function askToDelete(snapshot: Snapshot) {
    setAsking({
      title: `Delete the snapshot "${snapshot.name}" of ${vmid} ${guest.name}?`,
      text: `Server: ${serverName(server)}. You can't go back to ${when(snapshot)} any more. The guest and its other snapshots stay as they are.`,
      confirmLabel: 'Delete',
      onCancel: () => setAsking(null),
      onConfirm: () =>
        void work('deleting a snapshot…', 'Delete snapshot', () => window.api.deleteSnapshot(server, vmid, snapshot), HERE),
    });
  }

  const rows = list ? snapshotRows(list) : [];
  const chosen = list?.snapshots.find((item) => item.name === open);
  const cannotTake = !guest.canSnapshot
    ? 'You do not have permission to do this. It needs VM.Snapshot.'
    : (list?.problem ?? '');

  return (
    <>
      <dialog
        ref={dialog}
        className="card settings"
        aria-labelledby="snapshots-title"
        onCancel={(event) => {
          event.preventDefault();
          onClose();
        }}
      >
        <h2 id="snapshots-title">
          Snapshots of {vmid} {guest.name}
        </h2>
        <p className="muted">Server: {serverName(server)}</p>
        {error && (
          <p className="message" role="alert">
            {error}
          </p>
        )}
        <div role="status">
          {busy && (
            <p className="advice">
              This guest is {progress} This can take a while. You can close this window, and it carries on.
            </p>
          )}
        </div>
        {!list && !error && <p className="muted">Loading snapshots…</p>}
        {list && (
          <div className="sections">
            <nav aria-label="Snapshots">
              {rows.map(({ snapshot, depth }) => {
                const id = snapshot?.name ?? HERE;
                return (
                  <button
                    key={snapshot ? `snapshot-${id}` : id}
                    type="button"
                    data-snapshot={snapshot ? id : ''}
                    aria-current={(chosen?.name ?? open) === id}
                    // Deeper than this, the names would not fit.
                    className={`depth-${Math.min(depth, 5)}`}
                    onClick={() => setOpen(id)}
                  >
                    <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
                      <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        {snapshot ? (
                          <path d="M3 6h3l1.5-2h5L14 6h3v10H3zM10 8a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" />
                        ) : (
                          <path d="M10 18s5-5.500 5-9.500a5 5 0 0 0-10 0C5 12.500 10 18 10 18zM10 7a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3z" />
                        )}
                      </g>
                    </svg>
                    <span>{snapshot ? snapshot.name : 'You are here'}</span>
                    <span className="muted">
                      {snapshot ? when(snapshot) : guest.status === 'running' ? 'Running' : 'Not running'}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                className="add"
                aria-disabled={Boolean(cannotTake) || busy}
                title={cannotTake}
                onClick={() => {
                  if (!cannotTake && !busy) setOpen(NEW);
                }}
              >
                Take snapshot
              </button>
            </nav>
            <fieldset disabled={busy} key={chosen ? `snapshot-${open}` : open}>
              {open === NEW && <legend>Take snapshot</legend>}
              {open === NEW && (
                <TakeForm
                  guest={guest}
                  onTake={(snapshot) =>
                    void work('taking a snapshot…', 'Take snapshot', () => window.api.takeSnapshot(server, vmid, snapshot), snapshot.name)
                  }
                />
              )}
              {open !== NEW && !chosen && (
                <>
                  <legend>You are here</legend>
                  <p>
                    {list.snapshots.length === 0
                      ? 'This guest has no snapshots. Take one before you change something, and you can go back to it.'
                      : 'The guest as it is now. Select a snapshot to go back to it.'}
                  </p>
                  {cannotTake && <p className="muted">{cannotTake}</p>}
                  <p className="muted">
                    Snapshots stay on the same storage as the guest, so they don't replace backups.
                  </p>
                </>
              )}
              {chosen && (
                <SnapshotDetails
                  guest={guest}
                  snapshot={chosen}
                  onRevert={(start) => askToRevert(chosen, start)}
                  onDelete={() => askToDelete(chosen)}
                  onNotes={(notes) =>
                    void work('saving notes…', 'Save notes', () => window.api.noteSnapshot(server, vmid, chosen, notes))
                  }
                />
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
      {asking && <ConfirmDialog {...asking} />}
    </>
  );
}

function TakeForm({ guest, onTake }: { guest: Guest; onTake: (snapshot: NewSnapshot) => void }) {
  const [name, setName] = useState(usualName);
  const [notes, setNotes] = useState('');
  const [memory, setMemory] = useState(true);
  const running = guest.status === 'running';
  const canHaveMemory = guest.type === 'qemu' && running;
  function submit(event: FormEvent) {
    event.preventDefault();
    onTake({ name: name.trim(), notes, withMemory: canHaveMemory && memory });
  }
  return (
    <form onSubmit={submit}>
      <label>
        Name
        <input name="snapshotName" value={name} maxLength={40} onChange={(event) => setName(event.target.value)} spellCheck={false} autoFocus />
      </label>
      <label>
        Notes
        <textarea name="snapshotNotes" rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} />
      </label>
      {canHaveMemory && (
        <>
          <label className="check">
            <input type="checkbox" name="memoryToo" checked={memory} onChange={(event) => setMemory(event.target.checked)} />
            Include the memory
          </label>
          <p className="muted">
            {memory
              ? 'Reverting then carries on from this moment. It takes longer, and uses storage for the memory.'
              : 'Reverting is then like starting the VM after a power cut.'}
          </p>
        </>
      )}
      <button type="submit" className="primary">
        Take snapshot
      </button>
    </form>
  );
}

interface DetailsProps {
  guest: Guest;
  snapshot: Snapshot;
  onRevert: (start: boolean) => void;
  onDelete: () => void;
  onNotes: (notes: string) => void;
}

function SnapshotDetails({ guest, snapshot, onRevert, onDelete, onNotes }: DetailsProps) {
  const running = guest.status === 'running';
  const [start, setStart] = useState(running);
  const [notes, setNotes] = useState(snapshot.notes);
  // The host checks this too, because reverting would switch the guest on or off.
  const switches = (snapshot.hasMemory || start) !== running;
  const cannotRevert = !guest.canRevert
    ? 'You do not have permission to revert. It needs VM.Snapshot.Rollback.'
    : !snapshot.complete
      ? 'This snapshot is not complete, so you cannot revert to it.'
      : switches && !guest.canPower
        ? 'This would start or stop the guest, so it needs VM.PowerMgmt.'
        : '';
  return (
    <>
      <legend>{snapshot.name}</legend>
      <p>
        Taken: {when(snapshot)}
        {guest.type === 'qemu' && (
          <>
            <br />
            Memory: {snapshot.hasMemory ? 'included' : 'not included'}
          </>
        )}
      </p>
      {guest.canSnapshot ? (
        <label>
          Notes
          <textarea name="notes" rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} />
        </label>
      ) : (
        snapshot.notes && <p className="plain">{snapshot.notes}</p>
      )}
      {notes !== snapshot.notes && (
        <button type="button" onClick={() => onNotes(notes)}>
          Save notes
        </button>
      )}
      {!snapshot.hasMemory && (
        <label className="check">
          <input type="checkbox" name="startAfter" checked={start} onChange={(event) => setStart(event.target.checked)} />
          Start the guest after reverting
        </label>
      )}
      {cannotRevert && <p className="muted">{cannotRevert}</p>}
      <div className="choices">
        <button type="button" disabled={Boolean(cannotRevert)} onClick={() => onRevert(!snapshot.hasMemory && start)}>
          Revert to this
        </button>
        {guest.canSnapshot && (
          <button type="button" onClick={onDelete}>
            Delete
          </button>
        )}
      </div>
    </>
  );
}
