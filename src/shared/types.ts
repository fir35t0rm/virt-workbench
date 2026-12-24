/** Types shared by the main process, the preload bridge and the screens. */
import type { Preferences } from './preferences.ts';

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

export interface Guest {
  /** Address of the server it is on. VM IDs repeat between servers. */
  server: string;
  vmid: number;
  name: string;
  node: string;
  type: 'qemu' | 'lxc';
  status: string;
  tags: string[];
  canConsole: boolean;
  canPower: boolean;
}

export type PowerAction = 'start' | 'shutdown' | 'stop' | 'reboot';

export interface ConsoleGrant {
  id: string;
  /** For the VNC viewer. Null for a container, which opens in a terminal. */
  password: string | null;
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
  openConsole(server: string, vmid: number): Promise<Result<ConsoleGrant>>;
  connectConsole(id: string): void;
  sendConsole(id: string, data: Uint8Array): void;
  /** Terminals only. */
  resizeConsole(id: string, columns: number, rows: number): void;
  closeConsole(id: string): void;
  onConsoleEvent(listener: (event: ConsoleEvent) => void): () => void;
  onSessionEnded(listener: (ended: SessionEnded) => void): () => void;
}
