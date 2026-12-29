import fs from 'node:fs';
import path from 'node:path';
import type { SessionInfo } from '../shared/types.ts';
import { DEFAULT_IDLE_MINUTES, DEFAULT_THEME, THEMES, type Theme } from '../shared/preferences.ts';

export interface HostSettings {
  realm?: string;
  username?: string;
  /** SHA-256 fingerprint of an untrusted certificate the user accepted. */
  pin?: string;
  /**
   * The VMs that may share this PC's clipboard: the UUID of each by its number. A number can be used
   * again for another VM, which must not take over the user's choice.
   */
  clipboard?: Record<string, string>;
}

interface SettingsFile {
  lastHost: string;
  hosts: Record<string, HostSettings>;
  idleMinutes: number;
  theme: Theme;
  vmCopyKeys: boolean;
}

/** Remembers hosts between runs. Passwords, codes and tickets are never stored. */
export class Settings {
  readonly #file: string;
  #data: SettingsFile = {
    lastHost: '',
    hosts: {},
    idleMinutes: DEFAULT_IDLE_MINUTES,
    theme: DEFAULT_THEME,
    vmCopyKeys: true,
  };

  constructor(directory: string) {
    this.#file = path.join(directory, 'hosts.json');
    try {
      const saved = JSON.parse(fs.readFileSync(this.#file, 'utf8')) as Partial<SettingsFile>;
      const minutes = Number(saved.idleMinutes);
      this.#data = {
        lastHost: saved.lastHost ?? '',
        hosts: saved.hosts ?? {},
        // A damaged value must not turn the sign-out off.
        idleMinutes: minutes > 0 && minutes <= 240 ? minutes : DEFAULT_IDLE_MINUTES,
        theme: THEMES.find((theme) => theme === saved.theme) ?? DEFAULT_THEME,
        vmCopyKeys: saved.vmCopyKeys !== false,
      };
    } catch {
      // First run or unreadable file: start empty. The user then reviews certificates again.
    }
  }

  /** Addresses used before, the latest first. */
  get knownHosts(): string[] {
    const { lastHost, hosts } = this.#data;
    return [...new Set([lastHost, ...Object.keys(hosts)])].filter(Boolean);
  }

  /** Servers that stay in the sidebar, because the user chose to have them remembered. */
  get savedServers(): SessionInfo[] {
    return Object.entries(this.#data.hosts).flatMap(([address, host]) =>
      host?.username && host.realm ? [{ address, user: `${host.username}@${host.realm}` }] : [],
    );
  }

  /** Removes everything about a server, its accepted certificate included. */
  forget(address: string): void {
    delete this.#data.hosts[address];
    if (this.#data.lastHost === address) this.#data.lastHost = '';
    this.#save();
  }

  host(address: string): HostSettings {
    return { ...this.#data.hosts[address] };
  }

  update(address: string, changes: HostSettings): void {
    this.#data.hosts[address] = { ...this.#data.hosts[address], ...changes };
    this.#data.lastHost = address;
    this.#save();
  }

  sharesClipboard(address: string, vmid: number, uuid: string): boolean {
    return this.#data.hosts[address]?.clipboard?.[vmid] === uuid;
  }

  /** Null stops sharing. */
  setClipboard(address: string, vmid: number, uuid: string | null): void {
    const host = this.#data.hosts[address] ?? {};
    const { [vmid]: _old, ...others } = host.clipboard ?? {};
    this.#data.hosts[address] = {
      ...host,
      clipboard: uuid === null ? others : { ...others, [vmid]: uuid },
    };
    this.#save();
  }

  get idleMinutes(): number {
    return this.#data.idleMinutes;
  }

  set idleMinutes(minutes: number) {
    this.#data.idleMinutes = minutes;
    this.#save();
  }

  get theme(): Theme {
    return this.#data.theme;
  }

  set theme(theme: Theme) {
    this.#data.theme = theme;
    this.#save();
  }

  get vmCopyKeys(): boolean {
    return this.#data.vmCopyKeys;
  }

  set vmCopyKeys(on: boolean) {
    this.#data.vmCopyKeys = on;
    this.#save();
  }

  #save(): void {
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    fs.writeFileSync(this.#file, JSON.stringify(this.#data, null, 2), { mode: 0o600 });
  }
}
