import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
} from 'react';
import type { Guest, Result, SessionInfo } from '../shared/types.ts';
import { AboutDialog } from './AboutDialog.tsx';
import { GuideDialog } from './GuideDialog.tsx';
import { BACKING_UP, BackupsDialog } from './BackupsDialog.tsx';
import type { Session } from './App.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { ConsoleView, type ConsoleHandle } from './ConsoleView.tsx';
import { ContextMenu, type MenuItem } from './ContextMenu.tsx';
import { FullScreenBar } from './FullScreenBar.tsx';
import { GuestFacts, GuestSummary } from './GuestDetails.tsx';
import {
  consoleProblem,
  editProblem,
  guestKey,
  NO_GUEST,
  POWER_ACTIONS,
  powerProblem,
  serverName,
  shortServerName,
  type PowerActionInfo,
} from './guestActions.ts';
import { MenuBar } from './MenuBar.tsx';
import { PreferencesDialog } from './PreferencesDialog.tsx';
import { SettingsDialog } from './SettingsDialog.tsx';
import { Sidebar } from './Sidebar.tsx';
import { SnapshotsDialog } from './SnapshotsDialog.tsx';
import { TabStrip } from './TabStrip.tsx';
import { Toolbar } from './Toolbar.tsx';
import { useGuestLists } from './useGuestLists.ts';
import { useGuestSettings } from './useGuestSettings.ts';
import { Welcome } from './Welcome.tsx';

interface Props {
  sessions: Session[];
  /** Servers that stay in the sidebar while they are not connected. */
  saved: SessionInfo[];
  /** Opens the connect dialog. Given a server used before, it goes straight to the password. */
  onConnect: (previous?: SessionInfo) => void;
  onDisconnect: (address: string) => void;
  /** Disconnects, and deletes what the app has saved about the server. */
  onForget: (address: string) => void;
}

interface OpenTabs {
  /** Each guest as it was when its tab opened, in case it leaves the list. */
  tabs: Guest[];
  activeKey: string | null;
}

interface MenuState {
  label: string;
  items: MenuItem[];
  x: number;
  y: number;
}

export function Workspace({ sessions, saved, onConnect, onDisconnect, onForget }: Props) {
  const { lists, refresh } = useGuestLists(
    sessions.filter((session) => !session.ended).map((session) => session.address),
  );
  const [{ tabs, activeKey }, setOpen] = useState<OpenTabs>({ tabs: [], activeKey: null });
  /** Goes up each time the user goes to a tab to use it, so its console takes the keyboard. */
  const [enterCount, setEnterCount] = useState(0);
  const [actionError, setActionError] = useState('');
  /** Guests with an action running, and the words that describe it. */
  const [progress, setProgress] = useState<Record<string, string>>({});
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [confirming, setConfirming] = useState<{ guest: Guest; info: PowerActionInfo } | null>(null);
  /** The guest whose settings window is open. */
  const [editing, setEditing] = useState<Guest | null>(null);
  /** The guest whose snapshots are open. */
  const [snapshotsOf, setSnapshotsOf] = useState<Guest | null>(null);
  /** The guest whose backups are open. */
  const [backupsOf, setBackupsOf] = useState<Guest | null>(null);
  /** The guest whose window with longer tasks is open. */
  const latestTasksOf = useRef<Guest | null>(null);
  latestTasksOf.current = snapshotsOf ?? backupsOf;
  /** The host's log of the last backup of each guest, while the app is open. */
  const [backupLogs, setBackupLogs] = useState<Record<string, string[]>>({});
  /** Goes up with each save, so that the settings on screen are read again. */
  const [saves, setSaves] = useState(0);
  /** What the user should know after a save. */
  const [notice, setNotice] = useState('');
  /** The address of a server the user may be about to remove. */
  const [removing, setRemoving] = useState<string | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [copyKeys, setCopyKeys] = useState(true);
  useEffect(() => {
    if (!preferencesOpen) void window.api.preferences().then(({ vmCopyKeys }) => setCopyKeys(vmCopyKeys));
  }, [preferencesOpen]);
  const [sidebar, setSidebar] = useState(true);
  /** Kept here, because the sidebar goes away in full screen. */
  const [filter, setFilter] = useState('');
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [scale, setScale] = useState(true);
  /** Running guests that show their settings, with the console as a picture beside them. */
  const [consoleHidden, setConsoleHidden] = useState<Record<string, boolean>>({});
  const [fullScreen, setFullScreen] = useState(false);
  /** Consoles that are connected now, by guest. */
  const [consoles, setConsoles] = useState<Record<string, ConsoleHandle>>({});

  const onHandle = useCallback((key: string, handle: ConsoleHandle | undefined) => {
    setConsoles(({ [key]: _old, ...others }) => (handle ? { ...others, [key]: handle } : others));
  }, []);

  useEffect(() => {
    const unsubscribe = window.api.onFullScreen((on) => {
      setFullScreen(on);
      // Give the keyboard back to the console after the window changes.
      setEnterCount((count) => count + 1);
    });
    return unsubscribe;
  }, []);


  useEffect(
    () =>
      window.api.onBackupProgress(({ server, vmid, lines, percent }) => {
        const key = guestKey({ server, vmid });
        setBackupLogs((all) => ({ ...all, [key]: [...(all[key] ?? []), ...lines] }));
        if (percent === null) return;
        setProgress((all) => (key in all ? { ...all, [key]: `${BACKING_UP} ${percent}%` } : all));
      }),
    [],
  );

  const hasTabs = tabs.length > 0;
  useEffect(
    () =>
      window.api.onShortcut((shortcut) => {
        if (shortcut === 'fullScreen') {
          if (fullScreen || hasTabs) void window.api.setFullScreen(!fullScreen);
        } else if (activeKey !== null && !document.querySelector('dialog[open]')) {
          consoles[activeKey]?.sendCtrlAltDel?.();
        }
      }),
    [fullScreen, hasTabs, activeKey, consoles],
  );
  useEffect(() => {
    if (fullScreen && !hasTabs) void window.api.setFullScreen(false);
  }, [fullScreen, hasTabs]);

  const listed = (guest: Guest): Guest | undefined =>
    lists[guest.server]?.guests?.find((item) => item.vmid === guest.vmid);
  const busy = (guest: Guest) => guestKey(guest) in progress;
  const activeTab = tabs.find((tab) => guestKey(tab) === activeKey);
  const active = activeTab && listed(activeTab);
  const several = sessions.length > 1;

  async function run(guest: Guest, info: PowerActionInfo) {
    const key = guestKey(guest);
    setActionError('');
    // A guest that has just started is there to be used.
    if (info.action === 'start') showConsole(key, true);
    setProgress((current) => ({ ...current, [key]: info.progress }));
    const result = await window.api.power(guest.server, guest.vmid, info.action);
    await refresh(guest.server);
    setProgress(({ [key]: _done, ...others }) => others);
    if (!result.ok) {
      const where = `${guest.vmid} ${guest.name} on ${serverName(guest.server)}`;
      setActionError(`${info.label} did not work for ${where}. ${result.error}`);
    }
  }

  /** Runs a longer task. Its window shows a failure, or this does if that window is closed. */
  async function work(
    guest: Guest,
    doing: string,
    label: string,
    task: () => Promise<Result<void>>,
  ): Promise<string> {
    const key = guestKey(guest);
    setProgress((current) => ({ ...current, [key]: doing }));
    const result = await task();
    await refresh(guest.server);
    setProgress(({ [key]: _done, ...others }) => others);
    setSaves((count) => count + 1);
    if (result.ok) return '';
    const open = latestTasksOf.current;
    if (!open || guestKey(open) !== key) {
      setActionError(`${label} did not work for ${guest.vmid} ${guest.name} on ${serverName(guest.server)}. ${result.error}`);
    }
    return result.error;
  }

  function showConsole(key: string, on: boolean) {
    setConsoleHidden(({ [key]: _old, ...others }) => (on ? others : { ...others, [key]: true }));
    if (on) setEnterCount((count) => count + 1);
  }

  function settingsSaved(guest: Guest, waiting: string[]) {
    setEditing(null);
    setSaves((count) => count + 1);
    setNotice(
      waiting.length === 0
        ? ''
        : `Saved. These change when ${guest.vmid} ${guest.name} next starts: ${waiting.join(', ')}. Use Reboot in this app, or shut it down and start it.${
            guest.type === 'qemu' ? ' Restarting from inside the VM is not enough.' : ''
          }`,
    );
    void refresh(guest.server);
  }

  function request(guest: Guest, info: PowerActionInfo) {
    if (info.warning) setConfirming({ guest, info });
    else void run(guest, info);
  }

  function activate(key: string, enter: boolean) {
    setOpen((current) => ({ ...current, activeKey: key }));
    if (enter) setEnterCount((count) => count + 1);
  }

  /** Opens a tab for the guest, or goes to the one it already has. */
  function openTab(guest: Guest) {
    const key = guestKey(guest);
    setOpen(({ tabs: open }) => ({
      tabs: open.some((tab) => guestKey(tab) === key) ? open : [...open, guest],
      activeKey: key,
    }));
    setEnterCount((count) => count + 1);
  }

  /** Closes the other tabs. If the one on screen goes, its nearest neighbour takes over. */
  function keepTabs(keep: (tab: Guest) => boolean) {
    setOpen((current) => {
      const left = current.tabs.filter(keep);
      if (left.some((tab) => guestKey(tab) === current.activeKey)) return { ...current, tabs: left };
      const index = current.tabs.findIndex((tab) => guestKey(tab) === current.activeKey);
      const next = current.tabs.slice(index + 1).find(keep) ?? left.at(-1);
      return { tabs: left, activeKey: next ? guestKey(next) : null };
    });
  }

  /** Closes what the app shows of a server. When it is next connected, its guests show again. */
  function closeServer(address: string) {
    keepTabs((tab) => tab.server !== address);
    setFolded(({ [address]: _old, ...others }) => others);
  }

  function disconnect(address: string) {
    closeServer(address);
    onDisconnect(address);
  }

  function refreshAll() {
    for (const session of sessions) if (!session.ended) void refresh(session.address);
  }

  function openMenu(event: MouseEvent<HTMLElement>, label: string, items: MenuItem[]) {
    event.preventDefault();
    // The menu key gives no pointer position, so open below the item.
    const box = event.currentTarget.getBoundingClientRect();
    const byMouse = event.clientX > 0 || event.clientY > 0;
    setMenu({
      label,
      items,
      x: byMouse ? event.clientX : box.left + 16,
      y: byMouse ? event.clientY : box.bottom,
    });
  }

  function powerItems(guest: Guest | undefined): MenuItem[] {
    return POWER_ACTIONS.map((info) => ({
      label: info.label,
      problem: guest ? powerProblem(guest, info.action, busy(guest)) : NO_GUEST,
      onSelect: () => guest && request(guest, info),
    }));
  }

  /** Backs up as `work` does, with a new log. */
  function workWithLog(...[guest, ...rest]: Parameters<typeof work>): Promise<string> {
    setBackupLogs((all) => ({ ...all, [guestKey(guest)]: [] }));
    return work(guest, ...rest);
  }

  function backupsItem(guest: Guest | undefined): MenuItem {
    return {
      label: 'Backups',
      problem: guest ? '' : NO_GUEST,
      onSelect: () => guest && setBackupsOf(guest),
    };
  }

  function snapshotsItem(guest: Guest | undefined): MenuItem {
    return {
      label: 'Snapshots',
      problem: guest ? '' : NO_GUEST,
      separated: true,
      onSelect: () => guest && setSnapshotsOf(guest),
    };
  }

  function settingsItem(guest: Guest | undefined): MenuItem {
    return {
      label: 'Settings',
      problem: guest ? editProblem(guest) : NO_GUEST,
      onSelect: () => guest && setEditing(guest),
    };
  }

  function guestMenu(guest: Guest): MenuItem[] {
    return [
      { label: 'Open console', problem: consoleProblem(guest), onSelect: () => openTab(guest) },
      ...powerItems(guest),
      snapshotsItem(guest),
      backupsItem(guest),
      settingsItem(guest),
    ];
  }

  function tabMenu(key: string | null): MenuItem[] {
    const none = key === null ? 'No tabs are open.' : '';
    return [
      {
        label: 'Close tab',
        problem: none,
        onSelect: () => keepTabs((tab) => guestKey(tab) !== key),
      },
      {
        label: 'Close other tabs',
        problem: none || (tabs.length > 1 ? '' : 'No other tabs are open.'),
        onSelect: () => keepTabs((tab) => guestKey(tab) === key),
      },
      { label: 'Close all tabs', problem: none, onSelect: () => keepTabs(() => false) },
    ];
  }

  function serverMenu(address: string): MenuItem[] {
    const session = sessions.find((item) => item.address === address);
    const remove = {
      label: 'Remove from sidebar',
      problem: '',
      onSelect: () => setRemoving(address),
    };
    if (!session) {
      const server = saved.find((item) => item.address === address);
      return [
        { label: 'Sign in', problem: '', onSelect: () => onConnect(server) },
        { ...remove, separated: true },
      ];
    }
    return [
      session.ended
        ? { label: 'Sign in again', problem: '', onSelect: () => onConnect(session) }
        : { label: 'Refresh list', problem: '', onSelect: () => void refresh(address) },
      { label: 'Disconnect', problem: '', separated: true, onSelect: () => disconnect(address) },
      remove,
    ];
  }

  const refreshProblem = sessions.some((session) => !session.ended) ? '' : 'No server is connected.';
  const fullScreenProblem = hasTabs ? '' : 'Open a guest in a tab first.';
  const enterFullScreen = () => void window.api.setFullScreen(true);
  const activeConsole = activeKey === null ? undefined : consoles[activeKey];
  const consoleViewProblem = active ? consoleProblem(active) : NO_GUEST;
  const consoleShown = activeKey !== null && !consoleViewProblem && !consoleHidden[activeKey];
  const toggleConsole = () => activeKey !== null && showConsole(activeKey, !consoleShown);

  const noConsole = activeConsole
    ? ''
    : consoleShown || consoleViewProblem
      ? 'No console is connected in this tab.'
      : 'Show the console first.';
  const isContainer = active?.type === 'lxc';
  const clipboardProblem = activeConsole?.clipboard
    ? ''
    : isContainer
      ? 'Containers do not need this. Copy and paste work without it.'
      : 'Turn on clipboard sharing under Display in the VM\'s settings first. Then shut it down and start it.';

  const menus = [
    {
      label: 'File',
      items: [
        { label: 'Connect to server', problem: '', onSelect: () => onConnect() },
        ...sessions.map(({ address }, index) => ({
          label: `Disconnect from ${serverName(address)}`,
          problem: '',
          separated: index === 0,
          onSelect: () => disconnect(address),
        })),
        {
          label: 'Preferences',
          problem: '',
          separated: true,
          onSelect: () => setPreferencesOpen(true),
        },
        { label: 'Exit', problem: '', separated: true, onSelect: () => void window.api.quit() },
      ],
    },
    {
      label: 'View',
      items: [
        {
          label: 'Show sidebar',
          problem: '',
          checked: sidebar,
          onSelect: () => setSidebar(!sidebar),
        },
        {
          label: 'Console view',
          problem: consoleViewProblem,
          checked: consoleShown,
          onSelect: toggleConsole,
        },
        {
          label: 'Scale console to fit',
          problem: '',
          checked: scale,
          onSelect: () => setScale(!scale),
        },
        {
          label: 'Full screen',
          problem: fullScreenProblem,
          shortcut: 'Ctrl+Alt+Enter',
          onSelect: enterFullScreen,
        },
        {
          label: 'Refresh lists',
          problem: refreshProblem,
          separated: true,
          onSelect: refreshAll,
        },
      ],
    },
    {
      label: 'Guest',
      items: [
        ...powerItems(active),
        {
          label: 'Send Ctrl+Alt+Del',
          problem: noConsole || (activeConsole?.sendCtrlAltDel ? '' : 'This is only for virtual machines.'),
          shortcut: 'Ctrl+Alt+Ins',
          separated: true,
          onSelect: () => activeConsole?.sendCtrlAltDel?.(),
        },
        {
          label: 'Share clipboard',
          problem: noConsole || clipboardProblem,
          checked: activeConsole?.clipboard?.shared === true,
          onSelect: () => activeConsole?.clipboard?.share(!activeConsole.clipboard.shared),
        },
        {
          label: `Copy from ${isContainer ? 'container' : 'VM'}`,
          problem: noConsole || (activeConsole?.copy ? '' : clipboardProblem || 'Turn on Share clipboard first.'),
          shortcut: isContainer || copyKeys ? 'Ctrl+Shift+C' : undefined,
          onSelect: () => activeConsole?.copy?.(),
        },
        {
          label: `Paste into ${isContainer ? 'container' : 'VM'}`,
          problem: noConsole || (activeConsole?.paste ? '' : 'The app is still pasting.'),
          shortcut: isContainer || copyKeys ? 'Ctrl+Shift+V' : undefined,
          onSelect: () => activeConsole?.paste?.(),
        },
        snapshotsItem(active),
        backupsItem(active),
        settingsItem(active),
      ],
    },
    { label: 'Tabs', items: tabMenu(activeKey) },
    {
      label: 'Help',
      items: [
        { label: 'Quick guide', problem: '', onSelect: () => setGuideOpen(true) },
        {
          label: 'Proxmox VE documentation',
          problem: '',
          onSelect: () => void window.api.openLink('docs'),
        },
        { label: 'About and credits', problem: '', onSelect: () => setAboutOpen(true) },
      ],
    },
  ];

  const tabStrip = hasTabs && (
    <TabStrip
      tabs={tabs.map((tab) => {
        const key = guestKey(tab);
        const guest = listed(tab);
        const status = guest ? (progress[key] ?? guest.status) : 'not listed';
        return {
          key,
          vmid: tab.vmid,
          name: guest?.name ?? tab.name,
          server: several ? shortServerName(tab.server) : undefined,
          dot: guest ? (progress[key] ? 'busy' : guest.status) : 'missing',
          details: `${serverName(tab.server)}: ${status}`,
        };
      })}
      activeKey={activeKey}
      onActivate={activate}
      onClose={(key) => keepTabs((tab) => guestKey(tab) !== key)}
      onMenu={(key, event) => openMenu(event, 'Tab', tabMenu(key))}
    />
  );

  /** Why a tab's guest is not in its server's list. */
  function missing(tab: Guest): ComponentProps<typeof GuestPanel>['missing'] {
    const session = sessions.find((item) => item.address === tab.server);
    if (session?.ended) return { text: session.ended, onSignIn: () => onConnect(session) };
    if (!lists[tab.server]?.guests) return { text: 'Loading…' };
    return {
      text: 'This guest is no longer listed. It may have been removed, or your access may have changed.',
    };
  }

  // The parts around the console come and go, but the console itself must keep
  // its place here, because moving it would end its connection.
  return (
    <div className={fullScreen ? 'app full-screen' : 'app'}>
      {!fullScreen && <MenuBar menus={menus} />}
      {!fullScreen && (
        <Toolbar
          guest={active}
          label={
            active
              ? `${active.vmid} ${active.name}${several ? ` on ${shortServerName(active.server)}` : ''}`
              : 'No guest selected'
          }
          busy={active !== undefined && busy(active)}
          onAction={request}
          onConnect={() => onConnect()}
          onSnapshots={() => active && setSnapshotsOf(active)}
          onBackups={() => active && setBackupsOf(active)}
          consoleShown={consoleShown}
          consoleViewProblem={consoleViewProblem}
          onConsoleView={toggleConsole}
          fullScreenProblem={fullScreenProblem}
          onFullScreen={enterFullScreen}
        />
      )}
      {fullScreen && (
        <FullScreenBar
          onCtrlAltDel={activeConsole?.sendCtrlAltDel}
          onExit={() => void window.api.setFullScreen(false)}
        >
          {tabStrip}
        </FullScreenBar>
      )}
      <div className="workspace">
        {sidebar && !fullScreen && (
          <Sidebar
            sessions={sessions}
            saved={saved}
            lists={lists}
            activeKey={activeKey}
            progress={progress}
            folded={folded}
            onFold={(address) =>
              setFolded((current) => ({ ...current, [address]: !current[address] }))
            }
            filter={filter}
            onFilter={setFilter}
            onOpen={openTab}
            onGuestMenu={(guest, event) =>
              openMenu(event, `Actions for ${guest.name}`, guestMenu(guest))
            }
            onServerMenu={(address, event) =>
              openMenu(event, `Server ${serverName(address)}`, serverMenu(address))
            }
            refreshProblem={refreshProblem}
            onRefresh={refreshAll}
            onSignIn={onConnect}
          />
        )}
        <main>
          {!fullScreen && tabStrip}
          {actionError && (
            <div className="message banner" role="alert">
              <span>{actionError}</span>
              <button type="button" onClick={() => setActionError('')}>
                Dismiss
              </button>
            </div>
          )}
          {notice && (
            <div className="advice banner" role="status">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice('')}>
                Dismiss
              </button>
            </div>
          )}
          <div className="content">
            {sessions.length === 0 && <Welcome onConnect={() => onConnect()} />}
            {sessions.length > 0 && !hasTabs && (
              <p className="empty">Select a guest to open it in a tab.</p>
            )}
            {/* Every open tab stays in place, so its console keeps its connection. */}
            {tabs.map((tab) => {
              const key = guestKey(tab);
              return (
                <div
                  key={key}
                  id={`panel-${key}`}
                  data-panel={tab.vmid}
                  className={key === activeKey ? 'panel active' : 'panel'}
                  role="tabpanel"
                  aria-labelledby={`tab-${key}`}
                >
                  <GuestPanel
                    name={tab.name}
                    guest={listed(tab)}
                    missing={missing(tab)}
                    progress={progress[key]}
                    active={key === activeKey}
                    enterCount={enterCount}
                    scale={scale}
                    copyKeys={copyKeys}
                    // Full screen is for using the guest.
                    preview={!fullScreen && consoleHidden[key] === true}
                    onShowConsole={() => showConsole(key, true)}
                    onHandle={onHandle}
                    saves={saves}
                    onEdit={setEditing}
                    onStart={(guest) => request(guest, POWER_ACTIONS[0]!)}
                  />
                </div>
              );
            })}
          </div>
        </main>
      </div>
      {guideOpen && <GuideDialog onClose={() => setGuideOpen(false)} />}
      {aboutOpen && <AboutDialog onClose={() => setAboutOpen(false)} />}
      {preferencesOpen && <PreferencesDialog onClose={() => setPreferencesOpen(false)} />}
      {menu && (
        <ContextMenu
          key={`${menu.label}-${menu.x}-${menu.y}`}
          {...menu}
          onClose={() => setMenu(null)}
        />
      )}
      {editing && (
        <SettingsDialog
          guest={editing}
          onClose={() => setEditing(null)}
          onSaved={(waiting) => settingsSaved(editing, waiting)}
        />
      )}
      {snapshotsOf && (
        <SnapshotsDialog
          guest={listed(snapshotsOf) ?? snapshotsOf}
          progress={progress[guestKey(snapshotsOf)]}
          onWork={work}
          onClose={() => setSnapshotsOf(null)}
        />
      )}
      {backupsOf && (
        <BackupsDialog
          guest={listed(backupsOf) ?? backupsOf}
          progress={progress[guestKey(backupsOf)]}
          log={backupLogs[guestKey(backupsOf)] ?? []}
          onWork={workWithLog}
          onClose={() => setBackupsOf(null)}
        />
      )}
      {removing !== null && (
        <ConfirmDialog
          title={`Remove ${serverName(removing)}?`}
          text={`This app forgets its address, your user name and the certificate you accepted.${
            sessions.some((item) => item.address === removing)
              ? ' You are disconnected, and its tabs close.'
              : ''
          } Nothing changes on the server.`}
          confirmLabel="Remove"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            setRemoving(null);
            closeServer(removing);
            onForget(removing);
          }}
        />
      )}
      {confirming && (
        <ConfirmDialog
          title={`${confirming.info.label} ${confirming.guest.vmid} ${confirming.guest.name}?`}
          text={`Server: ${serverName(confirming.guest.server)}. ${confirming.info.warning}`}
          confirmLabel={confirming.info.label}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            setConfirming(null);
            void run(confirming.guest, confirming.info);
          }}
        />
      )}
    </div>
  );
}

interface PanelProps extends Omit<ComponentProps<typeof ConsoleView>, 'guest'> {
  name: string;
  /** Undefined while the guest is not in its server's list. */
  guest: Guest | undefined;
  missing: { text: string; onSignIn?: () => void };
  onStart: (guest: Guest) => void;
  /** Goes up when settings have been saved. */
  saves: number;
  onEdit: (guest: Guest) => void;
}

/** What a tab shows: the guest, or why it is not there. */
function GuestPanel({ name, guest, missing, onStart, saves, onEdit, ...view }: PanelProps) {
  if (guest) return <ListedGuest guest={guest} {...{ onStart, saves, onEdit }} {...view} />;
  return (
    <div className="empty">
      <h2>{name}</h2>
      <p>{view.progress ? `This guest is ${view.progress}` : missing.text}</p>
      {missing.onSignIn && (
        <button type="button" className="primary" onClick={missing.onSignIn}>
          Sign in again
        </button>
      )}
    </div>
  );
}

/** The console, or the guest's settings with its screen beside them. */
function ListedGuest({
  guest,
  onStart,
  saves,
  onEdit,
  ...view
}: ComponentProps<typeof ConsoleView> & Pick<PanelProps, 'onStart' | 'saves' | 'onEdit'>) {
  const { progress, active, preview } = view;
  const problem = consoleProblem(guest);
  const details = preview || Boolean(problem);
  const settings = useGuestSettings(guest, details && active, saves);
  const cannotEdit = editProblem(guest);

  // The console keeps its place whether or not the settings show, so it stays connected.
  return (
    <div className={details ? 'guest-view with-details' : 'guest-view'}>
      {details && (
        <div className="summary" role="region" aria-label={`Settings of ${guest.name}`}>
          <h2>{guest.name}</h2>
          <button
            type="button"
            aria-disabled={Boolean(cannotEdit)}
            title={cannotEdit}
            onClick={() => {
              if (!cannotEdit) onEdit(guest);
            }}
          >
            Change settings
          </button>
          <GuestSummary {...settings} />
        </div>
      )}
      <div className="stage">
        {problem ? (
          <div className="blank-screen">
            <p>{progress ? `This guest is ${progress}` : problem}</p>
            {!powerProblem(guest, 'start', progress !== undefined) && (
              <button type="button" className="primary" onClick={() => onStart(guest)}>
                Start
              </button>
            )}
          </div>
        ) : (
          <ConsoleView guest={guest} {...view} />
        )}
        {details && <GuestFacts guest={guest} status={progress ?? guest.status} {...settings} />}
      </div>
    </div>
  );
}
