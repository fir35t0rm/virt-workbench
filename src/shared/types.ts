/** Types shared by the main process, the preload bridge and the screens. */
import type { BackupList, BackupProgress, NewBackup } from './backups.ts';
import type { EditableSettings, EditChoices, EditPart, SettingsChange } from './edit.ts';
import type { Preferences } from './preferences.ts';
import type { NewSnapshot, SnapshotChoice, SnapshotList } from './snapshots.ts';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export interface Realm {
  realm: string;
  type: string;
  comment: string;
  isDefault: boolean;
}

export interface CertificateInfo {
  fingerprint: string;
  subject: string;
  issuer: string;
  validFrom: string;
  validTo: string;
}

export interface RememberedHost {
  realm?: string;
  username?: string;
}

/**
 * ready:     the certificate is trusted or matches the accepted fingerprint.
 * untrusted: not trusted and never accepted, so the user must decide.
 * changed:   differs from the fingerprint the user accepted earlier.
 */
export type HostCheck =
  | { status: 'ready'; address: string; realms: Realm[]; remembered: RememberedHost }
  | { status: 'untrusted'; address: string; certificate: CertificateInfo; reason: string }
  | {
      status: 'changed';
      address: string;
      certificate: CertificateInfo;
      previousFingerprint: string;
    };

export interface SignInRequest {
  username: string;
  realm: string;
  password: string;
  rememberUsername: boolean;
}

export type CodeKind = 'totp' | 'recovery';

/** The second factors the host offers that the app can use. At least one is true. */
export interface SecondFactors {
  totp: boolean;
  recovery: boolean;
}

/** After the password, the user is either signed in or must enter a code. */
export type SignInStep = { done: true; session: SessionInfo } | { done: false; factors: SecondFactors };

export interface SessionInfo {
  /** Host and port. Also identifies the server everywhere else in the app. */
  address: string;
  user: string;
}

export interface SessionEnded {
  address: string;
  reason: string;
}

export interface Tag {
  name: string;
  /** Such as "#ff8800". */
  colour: string;
  /** The colour of its text. */
  text: string;
}

export interface Guest {
  /** Address of the server it is on. VM IDs repeat between servers. */
  server: string;
  vmid: number;
  name: string;
  node: string;
  type: 'qemu' | 'lxc';
  status: string;
  tags: Tag[];
  canConsole: boolean;
  canPower: boolean;
  /** Take and delete snapshots. */
  canSnapshot: boolean;
  /** Go back to a snapshot. */
  canRevert: boolean;
  canBackup: boolean;
  /** The parts of its settings that the account may change. */
  canEdit: EditPart[];
}

export type DeviceKind =
  | 'memory'
  | 'processor'
  | 'disk'
  | 'cd'
  | 'network'
  | 'display'
  | 'usb'
  | 'pci'
  | 'serial'
  | 'sound'
  | 'chip'
  | 'unused';

/** One setting of a guest, in words. */
export interface Setting {
  id: string;
  kind: DeviceKind;
  label: string;
  value: string;
  /** What it becomes when the guest next restarts. Missing if nothing is waiting. */
  pending?: string;
}

export interface GuestSettings {
  devices: Setting[];
  options: Setting[];
  /**
   * Markdown, which can hold HTML. Anyone who may edit the guest can write it, so Notes.tsx decides
   * what is shown. People keep passwords in here, so it is never saved or logged.
   */
  notes: string;
  /** In milliseconds, or null if the host does not know. */
  created: number | null;
}

export type PowerAction = 'start' | 'shutdown' | 'stop' | 'reboot';

export interface ConsoleGrant {
  id: string;
  /** For the VNC viewer. Null for a container, which opens in a terminal. */
  password: string | null;
  /** Null if the VM is not set up to share its clipboard. */
  clipboard: ConsoleClipboard | null;
}

export interface ConsoleClipboard {
  /** Whether the user has agreed to share this PC's clipboard with the VM. */
  shared: boolean;
  /** Whether the VM's operating system ends lines as Windows does. */
  windows: boolean;
}

export type ConsoleEvent =
  | { id: string; type: 'open' }
  | { id: string; type: 'data'; data: ArrayBuffer }
  | { id: string; type: 'close'; code: number; reason: string };

/** Ctrl+Alt+Enter and Ctrl+Alt+Ins, as in VMware Workstation. */
export type Shortcut = 'fullScreen' | 'ctrlAltDel';

export type Link = 'docs' | 'author' | 'monitorIcon' | 'benchIcon' | 'notices';

export interface AboutInfo {
  name: string;
  version: string;
  electron: string;
  chromium: string;
}

export interface AppApi {
  appName(): Promise<string>;
  about(): Promise<AboutInfo>;
  /** Opens one of a few fixed addresses in the user's browser, or the licence notices. */
  openLink(link: Link): Promise<void>;
  /** Opens a web link from a guest's notes in the user's browser, after asking. */
  openNoteLink(address: string): Promise<void>;
  quit(): Promise<void>;
  preferences(): Promise<Preferences>;
  setPreferences(preferences: Preferences): Promise<void>;
  /** Turns the warning before an idle sign-out on or off. */
  onIdleWarning(listener: (on: boolean) => void): () => void;
  setFullScreen(on: boolean): Promise<void>;
  /** Reports every change, including ones made by the operating system. */
  onFullScreen(listener: (on: boolean) => void): () => void;
  /** Shortcuts that work even while a console has the keyboard. */
  onShortcut(listener: (shortcut: Shortcut) => void): () => void;
  /** Addresses used before, the latest first. */
  knownHosts(): Promise<string[]>;
  /** Servers the user chose to have remembered, connected or not. */
  savedServers(): Promise<SessionInfo[]>;
  /** Disconnects from a server, and deletes everything the app has saved about it. */
  forgetServer(server: string): Promise<void>;
  checkHost(address: string): Promise<Result<HostCheck>>;
  trustHost(fingerprint: string): Promise<Result<HostCheck>>;
  signIn(request: SignInRequest): Promise<Result<SignInStep>>;
  /** The second step, for an account with two-factor authentication. */
  submitCode(kind: CodeKind, code: string): Promise<Result<SessionInfo>>;
  /** Drops a connection that is still being set up. */
  cancelConnect(): Promise<void>;
  signOut(server: string): Promise<void>;
  listGuests(server: string): Promise<Result<Guest[]>>;
  /** Resolves when the host has finished the task, or with the reason it failed. */
  power(server: string, vmid: number, action: PowerAction): Promise<Result<void>>;
  guestSettings(server: string, vmid: number): Promise<Result<GuestSettings>>;
  /** For the settings window. */
  editableSettings(server: string, vmid: number): Promise<Result<EditableSettings>>;
  /** Can be slow, because the host looks through its storages. */
  editChoices(server: string, vmid: number): Promise<Result<EditChoices>>;
  /**
   * Saves changes made to the settings with this digest. Resolves with the names of saved settings
   * that wait for a restart.
   */
  changeSettings(
    server: string,
    vmid: number,
    digest: string,
    change: SettingsChange,
  ): Promise<Result<string[]>>;
  snapshots(server: string, vmid: number): Promise<Result<SnapshotList>>;
  /** These resolve when the host has finished, like `power`. */
  takeSnapshot(server: string, vmid: number, snapshot: NewSnapshot): Promise<Result<void>>;
  /** `start` is for a snapshot without memory. One with memory always runs afterwards. */
  revertSnapshot(server: string, vmid: number, snapshot: SnapshotChoice, start: boolean): Promise<Result<void>>;
  deleteSnapshot(server: string, vmid: number, snapshot: SnapshotChoice): Promise<Result<void>>;
  noteSnapshot(server: string, vmid: number, snapshot: SnapshotChoice, notes: string): Promise<Result<void>>;
  backups(server: string, vmid: number): Promise<Result<BackupList>>;
  /** Resolves when the backup is finished, or with the reason it failed. */
  backUp(server: string, vmid: number, backup: NewBackup): Promise<Result<void>>;
  /** Stops the backup that this app started. `backUp` then ends with a reason. */
  stopBackup(server: string, vmid: number): Promise<Result<void>>;
  onBackupProgress(listener: (progress: BackupProgress) => void): () => void;
  openConsole(server: string, vmid: number): Promise<Result<ConsoleGrant>>;
  connectConsole(id: string): void;
  sendConsole(id: string, data: Uint8Array): void;
  /** Terminals only. */
  resizeConsole(id: string, columns: number, rows: number): void;
  closeConsole(id: string): void;
  /** Asks the user before it turns sharing on. Gives whether the clipboard is shared afterwards. */
  shareClipboard(id: string, on: boolean): Promise<boolean>;
  /** The text on this PC's clipboard. Null if there is none, or if this console does not share it. */
  readClipboard(id: string): Promise<string | null>;
  /** Puts a guest's text on this PC's clipboard. A VM must share it. Gives whether it did. */
  writeClipboard(id: string, text: string): Promise<boolean>;
  /**
   * The text on this PC's clipboard, to put in a guest. Asks the user first, unless it is a
   * single line and they pressed Ctrl+Shift+V or the VM shares the clipboard. Null if there is nothing to paste.
   */
  pasteText(id: string): Promise<string | null>;
  onConsoleEvent(listener: (event: ConsoleEvent) => void): () => void;
  onSessionEnded(listener: (ended: SessionEnded) => void): () => void;
}
