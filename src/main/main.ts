import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron';
import type WebSocket from 'ws';
import type { BackupProgress, NewBackup } from '../shared/backups.ts';
import type { SettingsChange } from '../shared/edit.ts';
import type { NewSnapshot, SnapshotChoice } from '../shared/snapshots.ts';
import type {
  CodeKind,
  ConsoleEvent,
  ConsoleGrant,
  Guest,
  HostCheck,
  Link,
  PowerAction,
  Result,
  SessionEnded,
  SessionInfo,
  Shortcut,
  SignInRequest,
  SignInStep,
} from '../shared/types.ts';
import { IDLE_CHOICES, THEMES, type Preferences } from '../shared/preferences.ts';
import { typingProblem } from '../shared/typing.ts';
import { formatAddress, parseHostAddress, type HostTarget } from './address.ts';
import { IdleTimer } from './idle.ts';
import { portableDataFolder } from './portable.ts';
import { PveClient } from './pveClient.ts';
import { Settings } from './settings.ts';
import {
  inputFrame,
  PING_FRAME,
  PING_INTERVAL_MS,
  readLoginReply,
  resizeFrame,
} from './terminal.ts';
import { probeCertificate } from './tls.ts';

const pageFile = path.join(app.getAppPath(), 'dist', 'renderer', 'index.html');
// Chromium always writes a Windows drive letter as a capital. Windows itself does not, so without
// this, starting the app from "c:\" would make isOwnPage refuse the app's own page.
const pageUrl = pathToFileURL(pageFile.replace(/^[a-z]:/, (drive) => drive.toUpperCase())).href;

/** The addresses are fixed here, so the screens cannot make the app open anything else. */
const LINKS: Record<Exclude<Link, 'notices'>, string> = {
  docs: 'https://pve.proxmox.com/pve-docs/',
  author: 'https://github.com/fir35t0rm',
  monitorIcon: 'https://github.com/tailwindlabs/heroicons/blob/v2.2.0/optimized/24/solid/computer-desktop.svg',
  benchIcon: 'https://pictogrammers.com/library/mdi/icon/bench/',
};
/** Pressed with Ctrl+Alt. */
const SHORTCUTS: Record<string, Shortcut | undefined> = {
  Enter: 'fullScreen',
  Insert: 'ctrlAltDel',
};
/** Characters from a VM's clipboard. The host sends no more than this at once. */
const MOST_COPIED = 1024 * 1024;
const POWER_ACTIONS: PowerAction[] = ['start', 'shutdown', 'stop', 'reboot'];

let window: BrowserWindow | null = null;
let settings: Settings;

interface Server {
  client: PveClient;
  guests: Guest[];
}
/** Signed-in servers by address. */
const servers = new Map<string, Server>();

interface Attempt {
  target: HostTarget;
  /** An untrusted certificate shown to the user and waiting for a decision. */
  untrusted: string | null;
  /** Set once the certificate is accepted, and ready to sign in. */
  client: PveClient | null;
  /** What to remember once signed in. */
  remember: { realm: string; username: string | undefined } | null;
}
/** The connection being set up. It becomes a server once signed in. */
let attempt: Attempt | null = null;

interface OpenConsole {
  owner: PveClient;
  url: string;
  socket: WebSocket | null;
  /** The login line of a container's terminal, or null for a VNC console. */
  login: string | null;
  guest: Guest;
  /** Null if it cannot share the clipboard. */
  clipboard: { address: string; guest: Guest; uuid: string } | null;
}
const consoles = new Map<string, OpenConsole>();

function send(channel: string, payload: unknown): void {
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
}

function closeConsole(id: string): void {
  const entry = consoles.get(id);
  if (!entry) return;
  consoles.delete(id);
  entry.socket?.close();
}

function disconnect(address: string): void {
  const server = servers.get(address);
  if (!server) return;
  servers.delete(address);
  for (const [id, entry] of [...consoles]) if (entry.owner === server.client) closeConsole(id);
  server.client.signOut();
  if (servers.size === 0) idle.stop();
}

/** Ends a session that the user did not end, and says why. */
function endSession(address: string, reason: string): void {
  disconnect(address);
  send('session:ended', { address, reason } satisfies SessionEnded);
}

const idle = new IdleTimer({
  limitMs: () => settings.idleMinutes * 60_000,
  warn: (on) => send('session:idleWarning', on),
  expire: () => {
    const reason = `Signed out after ${settings.idleMinutes} minutes without activity.`;
    for (const address of [...servers.keys()]) endSession(address, reason);
  },
});

/** Turns a finished sign-in into a connected server. */
function addServer(finished: Attempt, client: PveClient): SessionInfo {
  if (attempt !== finished) {
    client.signOut();
    throw new Error('Sign-in was cancelled.');
  }
  attempt = null;
  const address = formatAddress(client.target);
  client.onSessionEnded = (reason) => {
    if (servers.get(address)?.client === client) endSession(address, reason);
  };
  servers.set(address, { client, guests: [] });
  settings.update(address, finished.remember ?? {});
  idle.start();
  return { user: client.user, address };
}

async function prepareHost(target: HostTarget): Promise<HostCheck> {
  const address = formatAddress(target);
  if (servers.has(address)) throw new Error(`You are already connected to ${address}.`);
  const current: Attempt = { target, untrusted: null, client: null, remember: null };
  attempt = current;
  const saved = settings.host(address);
  const probe = await probeCertificate(target);
  const { certificate } = probe;

  if (!probe.trusted && saved.pin !== certificate.fingerprint) {
    current.untrusted = certificate.fingerprint;
    return saved.pin
      ? { status: 'changed', address, certificate, previousFingerprint: saved.pin }
      : { status: 'untrusted', address, certificate, reason: probe.reason };
  }

  const candidate = new PveClient(target, probe.trusted ? null : certificate.fingerprint);
  const realms = await candidate.realms();
  current.client = candidate;
  return {
    status: 'ready',
    address,
    realms,
    remembered: { realm: saved.realm, username: saved.username },
  };
}

function requireServer(address: string): Server {
  const server = servers.get(address);
  if (!server) throw new Error('You are not connected to this server.');
  return server;
}

function requireGuest(server: Server, vmid: number): Guest {
  const guest = server.guests.find((item) => item.vmid === vmid);
  if (!guest) throw new Error('That guest is no longer listed. Refresh and try again.');
  return guest;
}

/** Whether the user has agreed to share this PC's clipboard with a console's VM. */
function sharesClipboard(id: string): boolean {
  const entry = consoles.get(id)?.clipboard;
  return Boolean(entry && settings.sharesClipboard(entry.address, entry.guest.vmid, entry.uuid));
}

/** Asks here rather than in the screens, so that only the user can turn sharing on. */
async function shareClipboard(id: string, on: boolean): Promise<boolean> {
  const entry = consoles.get(id)?.clipboard;
  if (!entry || !window) return false;
  const { address, guest, uuid } = entry;
  if (on && !sharesClipboard(id)) {
    const { response } = await dialog.showMessageBox(window, {
      type: 'question',
      title: app.getName(),
      message: `Share this computer's clipboard with ${guest.vmid} ${guest.name}?`,
      detail:
        'When you use its console, the VM gets the text that you last copied on this computer, even if it is a password. ' +
        'So does anyone else who has its console open. Text copied in the VM replaces what is on your clipboard.\n\n' +
        'Only share it with a VM that you trust. The app remembers this for this VM until you turn it off.',
      buttons: ['Share', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    // The console can close while the question is open.
    if (response !== 0 || !consoles.has(id)) return false;
  }
  if (on !== sharesClipboard(id)) settings.setClipboard(address, guest.vmid, on ? uuid : null);
  return on;
}

/** When the user last pressed Ctrl+Shift+V. The screens can't make this up. */
let pastePressed = -Infinity;
/** The screens ask for the text well within this time after the keys. */
const PRESS_MS = 400;

/** Reads the clipboard for pasting it in a guest, once. As above, only the user can allow that. */
async function pasteText(id: string): Promise<string | null> {
  const guest = consoles.get(id)?.guest;
  if (!guest || !window) return null;
  const pressed = performance.now() - pastePressed < PRESS_MS;
  pastePressed = -Infinity;
  const container = guest.type === 'lxc';
  const copied = (await clipboard.readText().catch(() => '')).replace(/\r\n?/g, '\n');
  // A terminal takes any text. A VM gets it as key presses.
  const problem = container && copied ? (copied.length > MOST_COPIED ? 'The text is too long.' : '') : typingProblem(copied);
  if (problem) {
    await dialog.showMessageBox(window, {
      type: 'info',
      title: app.getName(),
      message: 'The app can\'t paste this',
      detail:
        copied && !container
          ? `${problem}\n\n${
              sharesClipboard(id)
                ? "The VM's clipboard is shared, so paste with the VM's own keys instead, such as Ctrl+V."
                : 'To copy it another way, use Share clipboard in the Guest menu.'
            }`
          : problem,
      buttons: ['OK'],
      noLink: true,
    });
    return null;
  }
  const lines = copied.split('\n').length;
  if (lines === 1 && (pressed || sharesClipboard(id))) return copied;
  const { response } = await dialog.showMessageBox(window, {
    type: 'question',
    title: app.getName(),
    message: `Paste into ${guest.vmid} ${guest.name}?`,
    detail:
      (container
        ? 'The container gets the text on this computer\'s clipboard: '
        : 'The app types the text on this computer\'s clipboard in the VM, key by key: ') +
      `${copied.length} ${copied.length === 1 ? 'character' : 'characters'}` +
      `${lines > 1 ? `, with Enter pressed ${lines === 2 ? 'once' : `${lines - 1} times`}` : ''}. ` +
      (lines > 1
        ? `In a command line, each Enter ${container ? 'can run' : 'runs'} what was typed before it.`
        : `It goes wherever the cursor is in the ${container ? 'container' : 'VM'}.`),
    buttons: ['Paste', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  // The console can close while the question is open.
  return response === 0 && consoles.has(id) ? copied : null;
}

function connectConsole(id: string): void {
  const entry = consoles.get(id);
  if (!entry || entry.socket) return;
  const emit = (event: ConsoleEvent) => send('console:event', event);
  const socket = entry.owner.openWebSocket(entry.url);
  entry.socket = socket;
  let failure = '';
  let ready = entry.login === null;
  let ping: NodeJS.Timeout | undefined;
  socket.on('open', () => {
    if (entry.login === null) emit({ id, type: 'open' });
    else socket.send(Buffer.from(entry.login));
  });
  socket.on('message', (message) => {
    let data = message as ArrayBuffer;
    if (!ready) {
      const rest = readLoginReply(data);
      if (!rest) {
        failure = 'The host refused the console ticket.';
        socket.close();
        return;
      }
      ready = true;
      ping = setInterval(() => socket.send(PING_FRAME), PING_INTERVAL_MS);
      emit({ id, type: 'open' });
      data = rest;
    }
    if (data.byteLength > 0) emit({ id, type: 'data', data });
  });
  socket.on('error', (error) => {
    failure = error.message;
  });
  socket.on('close', (code, reason) => {
    clearInterval(ping);
    consoles.delete(id);
    emit({ id, type: 'close', code, reason: failure || reason.toString() });
  });
}

function sendToConsole(id: string, frame: (terminal: boolean) => Uint8Array | null): void {
  const entry = consoles.get(id);
  if (entry?.socket?.readyState !== 1) return; // 1 is OPEN.
  const data = frame(entry.login !== null);
  if (data) entry.socket.send(data);
}

/** Only the app's own page may call the main process. */
function isOwnPage(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return event.senderFrame?.url.split('#')[0] === pageUrl;
}

function handle<A extends unknown[], T>(channel: string, action: (...args: A) => T | Promise<T>): void {
  ipcMain.handle(channel, async (event, ...args): Promise<T> => {
    if (!isOwnPage(event)) throw new Error('Blocked.');
    return action(...(args as A));
  });
}

function handleResult<A extends unknown[], T>(channel: string, action: (...args: A) => Promise<T>): void {
  handle<A, Result<T>>(channel, async (...args) => {
    try {
      return { ok: true, value: await action(...args) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Something went wrong.' };
    }
  });
}

function listen<A extends unknown[]>(channel: string, action: (...args: A) => void): void {
  ipcMain.on(channel, (event, ...args) => {
    if (isOwnPage(event)) action(...(args as A));
  });
}

function registerHandlers(): void {
  handle('app:name', () => app.getName());
  handle('app:about', () => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron ?? '',
    chromium: process.versions.chrome ?? '',
  }));
  handle('app:openLink', async (link: Link) => {
    if (link === 'notices') {
      const folder = app.isPackaged ? path.dirname(app.getPath('exe')) : app.getAppPath();
      await shell.openPath(path.join(folder, 'THIRD-PARTY-NOTICES.txt'));
    } else if (Object.hasOwn(LINKS, link)) {
      await shell.openExternal(LINKS[link]);
    }
  });
  // Asks here rather than in the screens, so that nothing in the notes can answer.
  handle('app:openNoteLink', async (address: string) => {
    const url = new URL(String(address));
    const web = url.protocol === 'https:' || url.protocol === 'http:';
    if (!window || !web || url.username || url.password) return;
    const { response } = await dialog.showMessageBox(window, {
      type: 'question',
      title: app.getName(),
      message: 'Open this link in your web browser?',
      detail: `${url.href}\n\nIt comes from the notes of a guest. Only open it if you trust it.`,
      buttons: ['Open', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (response === 0) await shell.openExternal(url.href);
  });
  handle('app:quit', () => window?.close());
  handle('app:preferences', (): Preferences => ({
    idleMinutes: settings.idleMinutes,
    theme: settings.theme,
    vmCopyKeys: settings.vmCopyKeys,
  }));
  handle('app:setPreferences', ({ idleMinutes, theme, vmCopyKeys }: Preferences) => {
    settings.vmCopyKeys = vmCopyKeys === true;
    if (IDLE_CHOICES.includes(idleMinutes)) settings.idleMinutes = idleMinutes;
    if (THEMES.includes(theme)) {
      settings.theme = theme;
      nativeTheme.themeSource = theme;
    }
  });
  handle('window:setFullScreen', (on: boolean) => window?.setFullScreen(on === true));
  handle('app:knownHosts', () => settings.knownHosts);
  handle('app:savedServers', () => settings.savedServers);

  handleResult('host:check', async (address: string) => prepareHost(parseHostAddress(String(address))));

  handleResult('host:trust', async (fingerprint: string) => {
    if (!attempt?.untrusted || attempt.untrusted !== fingerprint) {
      throw new Error('The certificate is no longer waiting for review. Connect again.');
    }
    const { target } = attempt;
    settings.update(formatAddress(target), { pin: fingerprint });
    return prepareHost(target);
  });

  handleResult('session:signIn', async (request: SignInRequest): Promise<SignInStep> => {
    const current = attempt;
    const client = current?.client;
    if (!current || !client) throw new Error('Connect to a host first.');
    const username = String(request.username).trim();
    const realm = String(request.realm);
    if (!username || !request.password) throw new Error('Enter your user name and password.');
    const factors = await client.signIn(username, realm, String(request.password));
    current.remember = { realm, username: request.rememberUsername ? username : undefined };
    if (factors) return { done: false, factors };
    return { done: true, session: addServer(current, client) };
  });

  handleResult('session:submitCode', async (kind: CodeKind, code: string) => {
    const current = attempt;
    const client = current?.client;
    if (!current || !client) throw new Error('Connect to a host first.');
    await client.submitCode(kind === 'recovery' ? 'recovery' : 'totp', String(code));
    return addServer(current, client);
  });

  handle('host:cancel', () => {
    attempt = null;
  });

  handle('session:signOut', (address: string) => disconnect(address));
  handle('app:forgetServer', (address: string) => {
    disconnect(address);
    settings.forget(address);
  });

  handleResult('guests:list', async (address: string) => {
    const server = requireServer(address);
    server.guests = await server.client.guests();
    return server.guests;
  });

  handleResult('guest:power', async (address: string, vmid: number, action: PowerAction) => {
    if (!POWER_ACTIONS.includes(action)) throw new Error('Unknown power action.');
    const server = requireServer(address);
    await server.client.power(requireGuest(server, vmid), action);
  });

  handleResult('guest:settings', async (address: string, vmid: number) => {
    const server = requireServer(address);
    return server.client.settings(requireGuest(server, vmid));
  });

  handleResult('guest:editable', async (address: string, vmid: number) => {
    const server = requireServer(address);
    return server.client.editable(requireGuest(server, vmid));
  });

  handleResult('guest:editChoices', async (address: string, vmid: number) => {
    const server = requireServer(address);
    return server.client.editChoices(requireGuest(server, vmid));
  });

  handleResult(
    'guest:change',
    async (address: string, vmid: number, digest: string, change: SettingsChange) => {
      const server = requireServer(address);
      return server.client.change(requireGuest(server, vmid), String(digest), change);
    },
  );

  handleResult('snapshots:list', async (address: string, vmid: number) => {
    const server = requireServer(address);
    return server.client.snapshots(requireGuest(server, vmid));
  });

  handleResult('snapshots:take', async (address: string, vmid: number, snapshot: NewSnapshot) => {
    const server = requireServer(address);
    await server.client.takeSnapshot(requireGuest(server, vmid), snapshot);
  });

  handleResult(
    'snapshots:revert',
    async (address: string, vmid: number, choice: SnapshotChoice, start: boolean) => {
      const server = requireServer(address);
      await server.client.revertSnapshot(requireGuest(server, vmid), choice, start === true);
    },
  );

  handleResult('snapshots:delete', async (address: string, vmid: number, choice: SnapshotChoice) => {
    const server = requireServer(address);
    await server.client.deleteSnapshot(requireGuest(server, vmid), choice);
  });

  handleResult(
    'snapshots:note',
    async (address: string, vmid: number, choice: SnapshotChoice, notes: string) => {
      const server = requireServer(address);
      await server.client.noteSnapshot(requireGuest(server, vmid), choice, notes);
    },
  );

  handleResult('backups:list', async (address: string, vmid: number) => {
    const server = requireServer(address);
    return server.client.backups(requireGuest(server, vmid));
  });

  handleResult('backups:make', async (address: string, vmid: number, backup: NewBackup) => {
    const server = requireServer(address);
    await server.client.backUp(requireGuest(server, vmid), backup, (lines, percent) =>
      send('backups:progress', { server: address, vmid, lines, percent } satisfies BackupProgress),
    );
  });

  handleResult('backups:stop', async (address: string, vmid: number) => {
    const server = requireServer(address);
    await server.client.stopBackup(requireGuest(server, vmid));
  });

  handleResult('console:open', async (address: string, vmid: number): Promise<ConsoleGrant> => {
    const server = requireServer(address);
    const owner = server.client;
    const guest = requireGuest(server, vmid);
    const terminal = guest.type === 'lxc' ? await owner.requestTerminal(guest) : null;
    const [vnc, support] = terminal
      ? [null, null]
      : await Promise.all([owner.requestVnc(guest), owner.clipboard(guest)]);
    if (servers.get(address) !== server) throw new Error('The session has ended.');
    const id = randomUUID();
    const { url } = (terminal ?? vnc)!;
    consoles.set(id, {
      owner,
      url,
      socket: null,
      login: terminal?.login ?? null,
      guest,
      clipboard: support && { address, guest, uuid: support.uuid },
    });
    return {
      id,
      password: vnc?.password ?? null,
      clipboard: support && { shared: sharesClipboard(id), windows: support.windows },
    };
  });

  handle('clipboard:share', (id: string, on: boolean) => shareClipboard(id, on === true));
  handle('clipboard:read', async (id: string) => {
    if (!sharesClipboard(id)) return null;
    // Something other than text is on it, or another program is using it.
    const copied = await clipboard.readText().catch(() => '');
    return copied.replaceAll('\r\n', '\n') || null;
  });
  handle('clipboard:paste', (id: string) => pasteText(id));
  handle('clipboard:write', async (id: string, copied: string) => {
    // A container can't send text by itself. The user selects and copies it in the terminal.
    const allowed = sharesClipboard(id) || consoles.get(id)?.guest.type === 'lxc';
    if (!allowed || typeof copied !== 'string' || copied.length > MOST_COPIED) return false;
    const lines = process.platform === 'win32' ? copied.replace(/\r?\n/g, '\r\n') : copied;
    return clipboard.writeText(lines).then(() => true, () => false);
  });

  listen('console:connect', (id: string) => connectConsole(id));
  listen('console:send', (id: string, data: Uint8Array) => {
    sendToConsole(id, (terminal) => (terminal ? inputFrame(data) : data));
  });
  listen('console:resize', (id: string, columns: number, rows: number) => {
    sendToConsole(id, (terminal) => (terminal ? resizeFrame(columns, rows) : null));
  });
  listen('console:close', (id: string) => closeConsole(id));
}

function createWindow(): void {
  // Not in the Windows package, because the program there has its own icon.
  const icon = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(app.getAppPath(), 'build', 'icon.png');
  const hasIcon = fs.existsSync(icon);
  window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 560,
    title: app.getName(),
    ...(hasIcon && { icon }),
    // Shown until the screens load. The same as --bg in styles.css.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1d21' : '#f4f5f7',
    webPreferences: {
      preload: path.join(app.getAppPath(), 'dist', 'preload', 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (process.platform === 'linux' && hasIcon) {
    // An AppImage has no menu entry for the taskbar to take an icon from. Wayland ignores one
    // that is set before the window is on screen.
    const setIcon = () => window?.setIcon(icon);
    setIcon();
    window.on('show', setIcon);
  }
  window.on('enter-full-screen', () => send('window:fullScreen', true));
  window.on('leave-full-screen', () => send('window:fullScreen', false));
  window.webContents.on('input-event', () => idle.activity());
  // Caught here because a console would otherwise pass every key to its guest.
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.control && input.shift && !input.alt && input.code === 'KeyV') {
      pastePressed = performance.now();
    }
    const shortcut = input.control && input.alt ? SHORTCUTS[input.key] : undefined;
    if (!shortcut) return;
    event.preventDefault();
    if (input.type === 'keyDown' && !input.isAutoRepeat) send('window:shortcut', shortcut);
  });
  window.on('closed', () => {
    window = null;
    attempt = null;
    for (const address of [...servers.keys()]) disconnect(address);
  });
  void window.loadFile(pageFile);
}

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

app.on('window-all-closed', () => app.quit());

/**
 * An AppImage starts without the sandbox if the system blocks it. The app relies on the sandbox
 * to contain a harmful server or console, so it stops instead. Only packaged programs are
 * checked, because test tools turn the sandbox off themselves.
 */
function stopIfNotSandboxed(): boolean {
  if (!app.isPackaged || !app.commandLine.hasSwitch('no-sandbox')) return false;
  const title = `${app.getName()} cannot start safely`;
  const message =
    'The sandbox that protects your computer from a harmful server or console is turned off.' +
    (process.platform === 'linux'
      ? '\n\nYour system may be blocking "unprivileged user namespaces", which the sandbox needs. ' +
        'Ask whoever manages this computer to allow them for this app.'
      : '\n\nStart the app without the --no-sandbox option.');
  console.error(`${title}. ${message}`);
  dialog.showErrorBox(title, message);
  app.exit(1);
  return true;
}

// Set by the Windows portable version to the folder that its .exe is in. This comes before
// anything that uses the settings folder.
const portableProgram = app.isPackaged && process.env.PORTABLE_EXECUTABLE_DIR;
if (portableProgram) {
  const data = portableDataFolder(portableProgram, app.getName());
  if (data) app.setPath('userData', data);
}

// Two copies would share one settings folder. The second would wait seconds for files the first
// has open, and each could overwrite what the other saved.
const isOnlyCopy = app.requestSingleInstanceLock();
if (!isOnlyCopy) {
  console.log(`${app.getName()} is already open.`);
  app.quit();
}
app.on('second-instance', () => {
  if (window?.isMinimized()) window.restore();
  window?.focus();
});

void app.whenReady().then(() => {
  if (!isOnlyCopy || stopIfNotSandboxed()) return;
  // The screens need no browser permissions. This also keeps them away from the PC's clipboard, which
  // they only reach through this process, for a VM that the user has chosen to share it with.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  Menu.setApplicationMenu(null);
  settings = new Settings(app.getPath('userData'));
  nativeTheme.themeSource = settings.theme;
  registerHandlers();
  createWindow();
});
