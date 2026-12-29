import { useState, type MouseEvent } from 'react';
import type { Guest, SessionInfo } from '../shared/types.ts';
import type { Session } from './App.tsx';
import { guestKey, serverName } from './guestActions.ts';
import { SORTS, sortGuests, storedSort, storeSort, type Sort } from './guestSort.ts';
import { SidebarEdge, useSidebarWidth } from './SidebarEdge.tsx';
import type { GuestList } from './useGuestLists.ts';

interface Props {
  sessions: Session[];
  /** Servers that stay listed while they are not connected. */
  saved: SessionInfo[];
  lists: Record<string, GuestList>;
  activeKey: string | null;
  /** Guests with an action running, and the words that describe it. */
  progress: Record<string, string>;
  /** Servers whose guests are folded away. */
  folded: Record<string, boolean>;
  onFold: (address: string) => void;
  /** Shows only guests whose ID, name or tags have every word of this. */
  filter: string;
  onFilter: (text: string) => void;
  onOpen: (guest: Guest) => void;
  onGuestMenu: (guest: Guest, event: MouseEvent<HTMLElement>) => void;
  onServerMenu: (address: string, event: MouseEvent<HTMLElement>) => void;
  /** Why the lists cannot be refreshed, or an empty string. */
  refreshProblem: string;
  onRefresh: () => void;
  onSignIn: (server: SessionInfo) => void;
}

export function Sidebar(props: Props) {
  const [width, setWidth] = useSidebarWidth();
  const [sort, setSort] = useState(storedSort);
  const { sessions, saved } = props;
  // A saved server keeps its place in the list when it connects or disconnects.
  const others = sessions.filter(({ address }) => !saved.some((item) => item.address === address));
  const servers = [...saved, ...others];
  return (
    <>
      <aside aria-label="Guests" style={{ width }}>
        <input
          type="search"
          name="filter"
          aria-label="Filter guests"
          placeholder="Filter by name, ID or tag"
          value={props.filter}
          onChange={(event) => props.onFilter(event.target.value)}
          disabled={props.sessions.length === 0}
          spellCheck={false}
        />
        <header>
          <strong>Servers</strong>
          <select
            name="sort"
            aria-label="Sort guests"
            title="Sort guests"
            value={sort}
            onChange={(event) => {
              const chosen = event.target.value as Sort;
              setSort(chosen);
              storeSort(chosen);
            }}
          >
            {Object.entries(SORTS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-disabled={Boolean(props.refreshProblem)}
            title={props.refreshProblem}
            onClick={() => {
              if (!props.refreshProblem) props.onRefresh();
            }}
          >
            Refresh
          </button>
        </header>
        <div className="servers">
          {servers.length === 0 && <p className="muted pad">No servers connected.</p>}
          {servers.map((server) => {
            const session = sessions.find((item) => item.address === server.address);
            return session ? (
              <ServerGroup key={server.address} session={session} sort={sort} {...props} />
            ) : (
              <SavedServer key={server.address} server={server} {...props} />
            );
          })}
        </div>
      </aside>
      <SidebarEdge width={width} onChange={setWidth} />
    </>
  );
}

function ServerArrow() {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

/** A server that is not connected. Opening it asks the user to sign in. */
function SavedServer({
  server,
  onSignIn,
  onServerMenu,
}: Pick<Props, 'onSignIn' | 'onServerMenu'> & { server: SessionInfo }) {
  const { address, user } = server;
  return (
    <section className="server" data-server={address} aria-label={serverName(address)}>
      <button
        type="button"
        className="server-name disconnected"
        aria-expanded={false}
        title={`Sign in to ${address}`}
        onClick={() => onSignIn(server)}
        onContextMenu={(event) => onServerMenu(address, event)}
      >
        <ServerArrow />
        <strong>{serverName(address)}</strong>
        <span className="muted">disconnected · {user}</span>
      </button>
    </section>
  );
}

function ServerGroup({ session, sort, ...props }: Props & { session: Session; sort: Sort }) {
  const { address, user, ended } = session;
  const { guests = null, error = '' } = props.lists[address] ?? {};
  const words = props.filter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = sortGuests(guests ?? [], sort).filter((guest) => {
    const text = `${guest.vmid} ${guest.name} ${guest.tags.join(' ')}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  // The node says nothing new unless the server is a cluster.
  const showNode = new Set(guests?.map((guest) => guest.node)).size > 1;
  // A match must not stay hidden in a folded group.
  const open = words.length > 0 || !props.folded[address];

  return (
    <section className="server" data-server={address} aria-label={serverName(address)}>
      <button
        type="button"
        className="server-name"
        aria-expanded={open}
        title={address}
        onClick={() => props.onFold(address)}
        onContextMenu={(event) => props.onServerMenu(address, event)}
      >
        <ServerArrow />
        <strong>{serverName(address)}</strong>
        <span className="muted">{ended ? 'signed out' : user}</span>
      </button>
      {/* Problems show even when the group is folded. */}
      {ended && (
        <div className="message" role="alert">
          {ended}
          <button type="button" onClick={() => props.onSignIn(session)}>
            Sign in again
          </button>
        </div>
      )}
      {!ended && error && (
        <p className="message" role="alert">
          {error}
        </p>
      )}
      {open && !ended && (
        <>
          <ul>
            {shown.map((guest) => {
              const key = guestKey(guest);
              const busy = props.progress[key];
              return (
                <li key={key}>
                  <button
                    type="button"
                    className="guest"
                    aria-current={key === props.activeKey}
                    data-vmid={guest.vmid}
                    onClick={() => props.onOpen(guest)}
                    onContextMenu={(event) => props.onGuestMenu(guest, event)}
                  >
                    <span className={`dot ${busy ? 'busy' : guest.status}`} aria-hidden="true" />
                    <span className="name">
                      {guest.vmid} {guest.name}
                    </span>
                    <span className="muted">
                      {guest.type === 'lxc' ? 'CT' : 'VM'} · {busy ?? guest.status}
                      {showNode && ` · ${guest.node}`}
                    </span>
                    {guest.tags.length > 0 && (
                      <span className="tags" title={guest.tags.join(', ')}>
                        {guest.tags.map((tag) => (
                          <span key={tag}>{tag}</span>
                        ))}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          {!guests && !error && <p className="muted pad">Loading guests…</p>}
          {guests && guests.length > 0 && shown.length === 0 && (
            <p className="muted pad">No matching guests.</p>
          )}
          {guests?.length === 0 && (
            <p className="muted pad">
              No guests to show. Either none exist, or your account lacks VM.Audit on them.
            </p>
          )}
        </>
      )}
    </section>
  );
}
