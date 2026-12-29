import https from 'node:https';
import WebSocket from 'ws';
import type { BackupList, NewBackup } from '../shared/backups.ts';
import {
  EDIT_PRIVILEGES,
  type EditableSettings,
  type EditChoices,
  type EditPart,
  type SettingsChange,
} from '../shared/edit.ts';
import type { NewSnapshot, SnapshotChoice, SnapshotList } from '../shared/snapshots.ts';
import type {
  CodeKind,
  Guest,
  GuestSettings,
  PowerAction,
  Realm,
  SecondFactors,
} from '../shared/types.ts';
import { formatAddress, type HostTarget } from './address.ts';
import { buildBackup, disksLeftOut, readBackup, readPercent, type BackupReply, type StorageReply } from './backups.ts';
import { describeSettings, labelSetting, parse, type PendingItem } from './guestSettings.ts';
import { hasPrivilege, type PermissionMap } from './permissions.ts';
import { buildChange, buildResizes, ISO_IMAGE, readEditable, type ConfigReply } from './settingsChange.ts';
import { buildSnapshot, checkNotes, readSnapshots, type SnapshotReply } from './snapshots.ts';
import { colourTag, readTagColours, type TagColours } from './tagColours.ts';
import { VerifiedAgent } from './tls.ts';

const REQUEST_TIMEOUT_MS = 20_000;
/** The host makes or deletes a container's disk before it answers. */
const DISK_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_REPLY_BYTES = 16 * 1024 * 1024;
/** Tickets last two hours. Renewing hourly leaves room for a failed attempt. */
const RENEW_INTERVAL_MS = 60 * 60 * 1000;
const RENEW_RETRY_MS = 5 * 60 * 1000;
/** Only the guest being acted on is checked this often. */
const POWER_POLL_MS = 500;
const REBOOT_TIMEOUT_MS = 2 * 60 * 1000;
const TASK_TIMEOUT_MS = 10 * 60 * 1000;
/** Saving a lot of memory to a slow storage takes long. */
const SNAPSHOT_TIMEOUT_MS = 60 * 60 * 1000;
const BACKUP_POLL_MS = 1500;
/** How many times in a row a host may fail to answer about a backup that it is working on. */
const BACKUP_POLL_FAILURES = 20;
const LOG_LINES_AT_ONCE = 500;
const LIST_LAG_MS = 20_000;
/** How long the colours of tags are kept. They rarely change. */
const COLOURS_MS = 60_000;
const CHANGED_ELSEWHERE =
  'Someone else changed these settings while this window was open, so nothing was saved. Check them, then save again.';

export class PveError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'PveError';
    this.status = status;
  }
}

/**
 * Asks for a setting to be forgotten, not deleted, if it only waits for a restart. A host does not
 * delete one that a container does not have yet, and would still apply it at the next start.
 */
function undoWaiting(form: Record<string, string>, items: PendingItem[]): Record<string, string> {
  const { delete: removed = '', ...rest } = form;
  const waits = (key: string) => items.some((item) => item.key === key && item.value === undefined);
  const [revert, others] = [removed.split(',').filter(waits), removed.split(',').filter((key) => !waits(key))];
  return {
    ...rest,
    ...(others.length > 0 && { delete: others.join(',') }),
    ...(revert.length > 0 && { revert: revert.join(',') }),
  };
}

/** The host's own answer about a backup, as opposed to trouble with asking. */
class BackupFailed extends Error {}

interface TicketReply {
  username: string;
  ticket: string;
  CSRFPreventionToken?: string;
  NeedTFA?: number;
}

interface RealmReply {
  realm: string;
  type: string;
  comment?: string;
  default?: number;
}

interface ResourceReply {
  vmid: number;
  name?: string;
  node: string;
  type: string;
  status?: string;
  tags?: string;
  template?: number;
}

interface VncProxyReply {
  port: string | number;
  ticket: string;
  password?: string;
}

interface TermProxyReply {
  port: string | number;
  ticket: string;
  user: string;
}

export interface TerminalGrant {
  url: string;
  /** The first line to send on the websocket. Holds the ticket, so it stays in this process. */
  login: string;
}

export interface VncGrant {
  url: string;
  password: string;
}

export interface GuestClipboard {
  /** Tells the VM from another one that gets its number later. */
  uuid: string;
  /** Whether its operating system is Windows. */
  windows: boolean;
}

export class PveClient {
  readonly target: HostTarget;
  readonly #agent: VerifiedAgent;
  #ticket: string | null = null;
  #csrf: string | null = null;
  #user = '';
  /** Proof that the password was right, waiting for the second factor. Not a session. */
  #challenge: TicketReply | null = null;
  #renewTimer: NodeJS.Timeout | undefined;
  /** When each guest last had a power action. Its status is then read directly for a while. */
  readonly #recent = new Map<number, number>();
  #colours: { chosen: TagColours; until: number } = { chosen: new Map(), until: -Infinity };
  /** The tasks of backups that run, by guest. */
  readonly #backups = new Map<number, string>();
  /** Called when the host no longer accepts the session. */
  onSessionEnded: ((reason: string) => void) | undefined;

  constructor(target: HostTarget, pin: string | null) {
    this.target = target;
    this.#agent = new VerifiedAgent(target, pin);
  }

  get user(): string {
    return this.#user;
  }

  async realms(): Promise<Realm[]> {
    const data = await this.#request<RealmReply[]>('GET', '/access/domains');
    return data.map((item) => ({
      realm: item.realm,
      type: item.type,
      comment: item.comment ?? '',
      isDefault: item.default === 1,
    }));
  }

  /** Returns null once signed in, or the second factors to choose from. */
  async signIn(username: string, realm: string, password: string): Promise<SecondFactors | null> {
    this.#challenge = null;
    let reply: TicketReply;
    try {
      reply = await this.#request<TicketReply>('POST', '/access/ticket', {
        username: `${username}@${realm}`,
        password,
      });
    } catch (error) {
      if (error instanceof PveError && error.status === 401) {
        throw new PveError(
          401,
          'Sign-in was refused. Check the user name, password and realm. ' +
            'A directory account must also be added or synced to the host first.',
        );
      }
      throw error;
    }
    if (reply.NeedTFA) {
      const factors = readFactors(reply.ticket);
      if (!factors.totp && !factors.recovery) {
        throw new Error(
          'This account only offers a second factor the app does not support, such as a security ' +
            'key. Add an authenticator app or recovery keys to the account in Proxmox VE.',
        );
      }
      this.#challenge = reply;
      return factors;
    }
    this.#accept(reply);
    this.#scheduleRenewal(RENEW_INTERVAL_MS);
    return null;
  }

  /** The second step. Sends one attempt and never repeats it, as repeats can lock the factor. */
  async submitCode(kind: CodeKind, code: string): Promise<void> {
    const challenge = this.#challenge;
    if (!challenge) throw new Error('Enter your password first.');
    // Authenticator apps show codes in groups, so ignore spaces.
    const text = kind === 'totp' ? code.replace(/\s/g, '') : code.trim();
    if (kind === 'totp' && !/^\d{6,8}$/.test(text)) {
      throw new Error('Enter the digits shown in your authenticator app.');
    }
    if (!text) throw new Error('Enter a recovery key.');
    let reply: TicketReply;
    try {
      reply = await this.#request<TicketReply>('POST', '/access/ticket', {
        username: challenge.username,
        password: `${kind}:${text}`,
        'tfa-challenge': challenge.ticket,
      });
    } catch (error) {
      if (error instanceof PveError && error.status === 401) {
        throw new PveError(
          401,
          kind === 'totp'
            ? 'The code was refused. Wait for a new one and check that the clock on your phone is right. Repeated wrong codes can lock the account.'
            : 'The recovery key was refused. It may be mistyped or already used.',
        );
      }
      throw error;
    }
    this.#challenge = null;
    this.#accept(reply);
    this.#scheduleRenewal(RENEW_INTERVAL_MS);
  }

  signOut(): void {
    clearTimeout(this.#renewTimer);
    this.#ticket = null;
    this.#csrf = null;
    this.#challenge = null;
    this.onSessionEnded = undefined;
  }

  /** The colours an administrator has chosen for tags. Any account may see them. */
  async #chosenColours(): Promise<TagColours> {
    if (performance.now() < this.#colours.until) return this.#colours.chosen;
    type Reply = { 'tag-style'?: { 'color-map'?: string } };
    const reply = await this.#request<Reply>('GET', '/cluster/options').catch((): Reply => ({}));
    this.#colours = { chosen: readTagColours(reply?.['tag-style']?.['color-map']), until: performance.now() + COLOURS_MS };
    return this.#colours.chosen;
  }

  async guests(): Promise<Guest[]> {
    const [colours, resources, permissions] = await Promise.all([
      this.#chosenColours(),
      this.#request<ResourceReply[]>('GET', '/cluster/resources?type=vm'),
      this.#request<PermissionMap>('GET', '/access/permissions'),
    ]);
    const guests = resources
      .filter((item) => (item.type === 'qemu' || item.type === 'lxc') && !item.template)
      .map((item) => ({
        server: formatAddress(this.target),
        vmid: item.vmid,
        name: item.name ?? `Guest ${item.vmid}`,
        node: item.node,
        type: item.type as Guest['type'],
        status: item.status ?? 'unknown',
        tags: item.tags ? item.tags.split(/[;, ]+/).filter(Boolean).map((tag) => colourTag(tag, colours)) : [],
        canConsole: hasPrivilege(permissions, `/vms/${item.vmid}`, 'VM.Console'),
        canPower: hasPrivilege(permissions, `/vms/${item.vmid}`, 'VM.PowerMgmt'),
        canBackup: hasPrivilege(permissions, `/vms/${item.vmid}`, 'VM.Backup'),
        canSnapshot: hasPrivilege(permissions, `/vms/${item.vmid}`, 'VM.Snapshot'),
        canRevert: ['VM.Snapshot', 'VM.Snapshot.Rollback'].some((privilege) =>
          hasPrivilege(permissions, `/vms/${item.vmid}`, privilege),
        ),
        // Containers have no CD/DVD drive and no display.
        canEdit: (Object.keys(EDIT_PRIVILEGES) as EditPart[]).filter(
          (part) =>
            !(item.type === 'lxc' && (part === 'cd' || part === 'display')) &&
            hasPrivilege(permissions, `/vms/${item.vmid}`, EDIT_PRIVILEGES[part]),
        ),
      }))
      .sort((a, b) => a.vmid - b.vmid);
    return Promise.all(
      guests.map(async (guest) => ({ ...guest, status: await this.#freshStatus(guest) })),
    );
  }

  /** Reads a guest's settings, and any changes that wait for a restart. */
  async settings(guest: Pick<Guest, 'node' | 'type' | 'vmid'>): Promise<GuestSettings> {
    const path = `/nodes/${encodeURIComponent(guest.node)}/${guest.type}/${guest.vmid}/pending`;
    return describeSettings(guest.type, await this.#request<PendingItem[]>('GET', path));
  }

  /** A guest's settings for the settings window. */
  async editable(guest: Pick<Guest, 'node' | 'type' | 'vmid'>): Promise<EditableSettings> {
    return readEditable(guest.type, await this.#config(guest));
  }

  /** The bridges and ISO images the account may use. What it may not see is left out. */
  async editChoices(guest: Pick<Guest, 'node' | 'type' | 'vmid'>): Promise<EditChoices> {
    const node = `/nodes/${encodeURIComponent(guest.node)}`;
    // One storage that does not answer must not hide the others.
    const list = <T>(path: string) => this.#request<T[]>('GET', node + path).catch((): T[] => []);
    const content = guest.type === 'lxc' ? 'rootdir' : 'images';
    const [networks, storages, places, permissions] = await Promise.all([
      list<{ iface: string }>('/network?type=any_bridge'),
      guest.type === 'lxc' ? [] : list<{ storage: string }>('/storage?content=iso&enabled=1'),
      list<{ storage: string; avail?: number; active?: number }>(`/storage?content=${content}&enabled=1`),
      this.#request<PermissionMap>('GET', '/access/permissions').catch((): PermissionMap => ({})),
    ]);
    const files = await Promise.all(
      storages.map(({ storage }) =>
        list<{ volid: string }>(`/storage/${encodeURIComponent(storage)}/content?content=iso`),
      ),
    );
    return {
      storages: places
        .filter(
          ({ storage, active }) =>
            active !== 0 && hasPrivilege(permissions, `/storage/${storage}`, 'Datastore.AllocateSpace'),
        )
        .map(({ storage, avail }) => ({ id: storage, free: avail ?? null })),
      bridges: networks.map(({ iface }) => iface).sort(),
      images: files.flat().map(({ volid }) => volid).filter((volid) => ISO_IMAGE.test(volid)).sort(),
    };
  }

  /** Changes settings, unless they have changed since `digest`. Gives those that need a restart. */
  async change(
    guest: Pick<Guest, 'node' | 'type' | 'vmid'>,
    digest: string,
    change: SettingsChange,
  ): Promise<string[]> {
    let config = await this.#config(guest);
    if (config.digest !== digest) throw new Error(CHANGED_ELSEWHERE);
    const node = `/nodes/${encodeURIComponent(guest.node)}`;
    const base = `${node}/${guest.type}/${guest.vmid}`;
    const places = change.newDisk || Object.keys(change.attach ?? {}).length > 0;
    const taken = places
      ? (await this.#request<PendingItem[]>('GET', `${base}/pending`)).map(({ key }) => key)
      : [];
    // Checks everything before anything is sent.
    const resizes = buildResizes(guest.type, config, change);
    buildChange(guest.type, config, change, taken);

    // Each part goes with the newest digest, so the host refuses it if someone else gets in between.
    // A new disk goes last, so that a failure before it cannot lead to a second one.
    const finish = (task: unknown) =>
      typeof task === 'string' ? this.#waitForTask(`${node}/tasks/${encodeURIComponent(task)}/status`) : undefined;
    let form: Record<string, string>;
    try {
      for (const resize of resizes) {
        await finish(await this.#request('PUT', `${base}/resize`, { ...resize, digest: String(config.digest) }));
        config = await this.#config(guest);
      }
      form = buildChange(guest.type, config, change, taken);
      if (Object.keys(form).length === 0) return [];
      if (guest.type === 'lxc' && form.delete) {
        form = undoWaiting(form, await this.#request<PendingItem[]>('GET', `${base}/pending`));
      }
      // Work on a virtual machine's disks is done as a task. Containers have no such request.
      const slow = places || change.detach || change.destroy;
      const method = slow && guest.type === 'qemu' ? 'POST' : 'PUT';
      const timeout = slow ? DISK_TIMEOUT_MS : REQUEST_TIMEOUT_MS;
      await finish(
        await this.#request(method, `${base}/config`, { ...form, digest: String(config.digest) }, timeout),
      );
    } catch (error) {
      // The words differ between virtual machines and containers.
      if (error instanceof Error && /checksum mismatch|detected modified configuration/.test(error.message)) {
        throw new Error(CHANGED_ELSEWHERE);
      }
      throw error;
    }
    const items = await this.#request<PendingItem[]>('GET', `${base}/pending`).catch(() => []);
    const removed = form.delete?.split(',') ?? [];
    const waiting = items.filter(
      ({ key, value, pending, delete: goes }) =>
        (key in form && pending !== undefined && String(pending) !== String(value)) ||
        (removed.includes(key) && goes),
    );
    return [
      ...new Set(waiting.map(({ key, value, pending }) => labelSetting(guest.type, key, String(pending ?? value)))),
    ];
  }

  #config(guest: Pick<Guest, 'node' | 'type' | 'vmid'>): Promise<ConfigReply> {
    return this.#request('GET', `/nodes/${encodeURIComponent(guest.node)}/${guest.type}/${guest.vmid}/config`);
  }

  async snapshots(guest: Pick<Guest, 'node' | 'type' | 'vmid'>): Promise<SnapshotList> {
    const base = this.#guestPath(guest);
    const [reply, feature] = await Promise.all([
      this.#request<SnapshotReply[]>('GET', `${base}/snapshot`),
      // Only to explain it early. The host decides when a snapshot is taken.
      this.#request<{ hasFeature?: number | boolean }>('GET', `${base}/feature?feature=snapshot`).catch(() => null),
    ]);
    return readSnapshots(reply, feature === null || Boolean(feature.hasFeature));
  }

  async takeSnapshot(guest: Pick<Guest, 'node' | 'type' | 'vmid'>, snapshot: NewSnapshot): Promise<void> {
    await this.#snapshotTask(guest, 'POST', '', buildSnapshot(snapshot, guest.type));
  }

  /** Goes back to a snapshot. `start` starts a guest whose snapshot has no memory. */
  async revertSnapshot(
    guest: Pick<Guest, 'node' | 'type' | 'vmid'>,
    choice: SnapshotChoice,
    start: boolean,
  ): Promise<void> {
    const path = await this.#sameSnapshot(guest, choice);
    try {
      await this.#snapshotTask(guest, 'POST', `${path}/rollback`, start ? { start: '1' } : {});
      // The host ends that task first, then starts the guest separately.
      if (start) await this.#waitUntilRunning(guest, 'The guest went back to the snapshot, but has not started yet.');
    } finally {
      this.#recent.set(guest.vmid, Date.now());
    }
  }

  async deleteSnapshot(guest: Pick<Guest, 'node' | 'type' | 'vmid'>, choice: SnapshotChoice): Promise<void> {
    await this.#snapshotTask(guest, 'DELETE', await this.#sameSnapshot(guest, choice));
  }

  async noteSnapshot(
    guest: Pick<Guest, 'node' | 'type' | 'vmid'>,
    choice: SnapshotChoice,
    notes: string,
  ): Promise<void> {
    const { description = '' } = checkNotes(notes);
    const path = await this.#sameSnapshot(guest, choice);
    await this.#request('PUT', `${this.#guestPath(guest)}/snapshot${path}/config`, { description });
  }

  /** Lists the backups that the account may see, on every storage it may put backups on. */
  async backups(guest: Pick<Guest, 'node' | 'type' | 'vmid'>): Promise<BackupList> {
    const [storages, config] = await Promise.all([this.#backupStorages(guest), this.#config(guest)]);
    const unread: string[] = [];
    const lists = await Promise.all(
      storages.map(({ storage }) =>
        this.#request<BackupReply[]>(
          'GET',
          `/nodes/${encodeURIComponent(guest.node)}/storage/${encodeURIComponent(storage)}/content?content=backup&vmid=${guest.vmid}`,
        ).then(
          (items) => items.map((item) => readBackup(storage, item)),
          () => {
            // One storage that does not answer must not hide the others.
            unread.push(storage);
            return [];
          },
        ),
      ),
    );
    return {
      backups: lists.flat().sort((a, b) => b.taken - a.taken),
      storages: storages.map(({ storage, avail }) => ({ id: storage, free: avail ?? null })),
      unread: unread.sort(),
      leftOut: disksLeftOut(guest.type, config),
    };
  }

  async #backupStorages({ node }: Pick<Guest, 'node'>): Promise<StorageReply[]> {
    const [storages, permissions] = await Promise.all([
      this.#request<StorageReply[]>('GET', `/nodes/${encodeURIComponent(node)}/storage?content=backup&enabled=1`),
      this.#request<PermissionMap>('GET', '/access/permissions'),
    ]);
    return storages.filter(
      ({ storage, active }) =>
        active !== 0 && hasPrivilege(permissions, `/storage/${storage}`, 'Datastore.AllocateSpace'),
    );
  }

  /** Makes a backup and waits for it. Passes on the host's log as it grows. */
  async backUp(
    guest: Pick<Guest, 'node' | 'type' | 'vmid'>,
    backup: NewBackup,
    onLog: (lines: string[], percent: number | null) => void,
  ): Promise<void> {
    if (this.#backups.has(guest.vmid)) throw new Error('A backup of this guest is already running.');
    const storage = (await this.#backupStorages(guest)).find((item) => item.storage === backup.storage);
    if (!storage) throw new Error('Choose a storage for the backup.');
    const node = `/nodes/${encodeURIComponent(guest.node)}`;
    const task = await this.#request<string>('POST', `${node}/vzdump`, buildBackup(guest.vmid, backup, storage));
    // The host answers "OK" if it found nothing to back up, such as when the guest has just moved.
    if (!task.startsWith('UPID:')) throw new Error('The host did not start a backup. Refresh and try again.');
    this.#backups.set(guest.vmid, task);
    try {
      await this.#followBackup(`${node}/tasks/${encodeURIComponent(task)}`, onLog);
    } finally {
      this.#backups.delete(guest.vmid);
      // In the mode "stop", the guest has been off and on.
      this.#recent.set(guest.vmid, Date.now());
    }
  }

  async stopBackup({ node, vmid }: Pick<Guest, 'node' | 'vmid'>): Promise<void> {
    const task = this.#backups.get(vmid);
    if (!task) throw new Error('No backup of this guest is running.');
    await this.#request('DELETE', `/nodes/${encodeURIComponent(node)}/tasks/${encodeURIComponent(task)}`);
  }

  async #followBackup(task: string, onLog: (lines: string[], percent: number | null) => void): Promise<void> {
    let seen = 0;
    let failures = 0;
    let percent: number | null = null;
    const readLog = async () => {
      while (true) {
        const reply = await this.#request<{ n: number; t: string }[]>(
          'GET',
          `${task}/log?start=${seen}&limit=${LOG_LINES_AT_ONCE}`,
        );
        // The host answers with one line that says so when there is nothing new.
        const lines = reply.filter((line) => line.n > seen && line.t !== 'no content').map((line) => line.t);
        if (lines.length === 0) return;
        seen += lines.length;
        percent = readPercent(lines) ?? percent;
        onLog(lines, percent);
        if (lines.length < LOG_LINES_AT_ONCE) return;
      }
    };
    while (true) {
      try {
        const state = await this.#request<{ status: string; exitstatus?: string }>('GET', `${task}/status`);
        await readLog();
        failures = 0;
        if (state.status === 'stopped') {
          const result = state.exitstatus ?? 'no result given';
          if (result === 'OK' || result.startsWith('WARNINGS')) return;
          throw new BackupFailed(
            /interrupted by signal|unexpected status/.test(result)
              ? 'The backup was stopped before it finished.'
              : `The host reported: ${result}`,
          );
        }
      } catch (error) {
        if (error instanceof BackupFailed) throw error;
        if (!this.#ticket) {
          throw new Error('You were signed out. The backup may still be running on the host.');
        }
        if (++failures > BACKUP_POLL_FAILURES) {
          throw new Error('The host stopped answering. The backup may still be running there.');
        }
      }
      await new Promise((resolve) => setTimeout(resolve, BACKUP_POLL_MS));
    }
  }

  /** Gives the path of a snapshot, if it is still the one the user chose. */
  async #sameSnapshot(
    guest: Pick<Guest, 'node' | 'type' | 'vmid'>,
    { name, taken }: SnapshotChoice,
  ): Promise<string> {
    const reply = await this.#request<SnapshotReply[]>('GET', `${this.#guestPath(guest)}/snapshot`);
    const { snapshots } = readSnapshots(reply, true);
    if (!snapshots.some((item) => item.name === name && item.taken === taken)) {
      throw new Error('That snapshot is no longer there, so nothing was changed.');
    }
    return `/${encodeURIComponent(name)}`;
  }

  async #snapshotTask(
    guest: Pick<Guest, 'node' | 'type' | 'vmid'>,
    method: 'POST' | 'DELETE',
    path: string,
    form?: Record<string, string>,
  ): Promise<void> {
    const task = await this.#request<string>(method, `${this.#guestPath(guest)}/snapshot${path}`, form);
    await this.#waitForTask(
      `/nodes/${encodeURIComponent(guest.node)}/tasks/${encodeURIComponent(task)}/status`,
      SNAPSHOT_TIMEOUT_MS,
    );
  }

  #guestPath({ node, type, vmid }: Pick<Guest, 'node' | 'type' | 'vmid'>): string {
    return `/nodes/${encodeURIComponent(node)}/${type}/${vmid}`;
  }

  /** Runs a power action and waits for the host to finish it. */
  async power(guest: Pick<Guest, 'node' | 'type' | 'vmid'>, action: PowerAction): Promise<void> {
    const node = `/nodes/${encodeURIComponent(guest.node)}`;
    // The list may be out of date, so do not start a guest that is already running.
    if (action === 'start' && (await this.#currentStatus(guest)) === 'running') {
      this.#recent.set(guest.vmid, Date.now());
      return;
    }
    const task = await this.#request<string>(
      'POST',
      `${node}/${guest.type}/${guest.vmid}/status/${action}`,
      {},
    );
    try {
      await this.#waitForTask(`${node}/tasks/${encodeURIComponent(task)}/status`);
      if (action === 'reboot') {
        await this.#waitUntilRunning(guest, 'The guest shut down but has not started again.');
      }
    } finally {
      this.#recent.set(guest.vmid, Date.now());
    }
  }

  async #currentStatus(guest: Pick<Guest, 'node' | 'type' | 'vmid'>): Promise<string> {
    const path = `/nodes/${encodeURIComponent(guest.node)}/${guest.type}/${guest.vmid}/status/current`;
    return (await this.#request<{ status: string }>('GET', path)).status;
  }

  /** The host ends a reboot task once the guest is off, then starts the guest separately. */
  async #waitUntilRunning(guest: Pick<Guest, 'node' | 'type' | 'vmid'>, problem: string): Promise<void> {
    const deadline = Date.now() + REBOOT_TIMEOUT_MS;
    // A host can be slow to answer about a guest that it is starting, so one failure says nothing.
    const isRunning = () => this.#currentStatus(guest).then((status) => status === 'running', () => false);
    while (!(await isRunning())) {
      if (!this.#ticket) throw new Error('The session has ended.');
      if (Date.now() > deadline) throw new Error(problem);
      await new Promise((resolve) => setTimeout(resolve, POWER_POLL_MS));
    }
  }

  async #waitForTask(path: string, timeout = TASK_TIMEOUT_MS): Promise<void> {
    const deadline = Date.now() + timeout;
    while (true) {
      const task = await this.#request<{ status: string; exitstatus?: string }>('GET', path);
      if (task.status === 'stopped') {
        const result = task.exitstatus ?? 'no result given';
        // "WARNINGS: n" means the task finished, with notes in its log.
        if (result === 'OK' || result.startsWith('WARNINGS')) return;
        throw new Error(`The host reported: ${result}`);
      }
      if (Date.now() > deadline) {
        throw new Error('The task is still running on the host. Check its task log.');
      }
      await new Promise((resolve) => setTimeout(resolve, POWER_POLL_MS));
    }
  }

  /** The host's guest list lags by several seconds, so ask about a guest that just changed. */
  async #freshStatus(guest: Guest): Promise<string> {
    const changed = this.#recent.get(guest.vmid);
    if (changed === undefined) return guest.status;
    if (Date.now() - changed < LIST_LAG_MS) {
      return this.#currentStatus(guest).catch(() => guest.status);
    }
    this.#recent.delete(guest.vmid);
    return guest.status;
  }

  /** Step 1 of opening a console: ask the host for a port and one-time ticket. */
  async requestVnc(guest: Pick<Guest, 'node' | 'vmid'>): Promise<VncGrant> {
    const base = `/nodes/${encodeURIComponent(guest.node)}/qemu/${guest.vmid}`;
    const reply = await this.#request<VncProxyReply>('POST', `${base}/vncproxy`, {
      websocket: '1',
    });
    return { url: this.#consoleUrl(base, reply), password: reply.password ?? reply.ticket };
  }

  /** What the app must know to share the clipboard with a running VM. Null if the VM is not set up for it. */
  async clipboard(guest: Pick<Guest, 'node' | 'vmid'>): Promise<GuestClipboard | null> {
    const path = `/nodes/${encodeURIComponent(guest.node)}/qemu/${guest.vmid}/config?current=1`;
    // The console works without it, so a failure must not stop that.
    const config = await this.#request<ConfigReply>('GET', path).catch((): ConfigReply => ({}));
    const option = (key: string, name: string) => parse(String(config[key] ?? '')).options.get(name);
    if (option('vga', 'clipboard') !== 'vnc') return null;
    return { uuid: option('smbios1', 'uuid') ?? '', windows: String(config.ostype ?? '').startsWith('w') };
  }

  /** The same for a container's text console. */
  async requestTerminal(guest: Pick<Guest, 'node' | 'vmid'>): Promise<TerminalGrant> {
    const base = `/nodes/${encodeURIComponent(guest.node)}/lxc/${guest.vmid}`;
    const reply = await this.#request<TermProxyReply>('POST', `${base}/termproxy`, {});
    return { url: this.#consoleUrl(base, reply), login: `${reply.user}:${reply.ticket}\n` };
  }

  #consoleUrl(base: string, reply: { port: string | number; ticket: string }): string {
    const query = new URLSearchParams({ port: String(reply.port), vncticket: reply.ticket });
    return `wss://${formatAddress(this.target)}/api2/json${base}/vncwebsocket?${query}`;
  }

  /** Step 2: open the websocket. It uses the same certificate check as the API. */
  openWebSocket(url: string): WebSocket {
    const socket = new WebSocket(url, 'binary', {
      agent: this.#agent,
      headers: { Cookie: this.#cookie() },
      perMessageDeflate: false,
      handshakeTimeout: REQUEST_TIMEOUT_MS,
    });
    socket.binaryType = 'arraybuffer';
    return socket;
  }

  #cookie(): string {
    return this.#ticket ? `PVEAuthCookie=${encodeURIComponent(this.#ticket)}` : '';
  }

  #accept(reply: TicketReply): void {
    if (!reply.ticket || !reply.CSRFPreventionToken) {
      throw new Error('The host sent an incomplete sign-in reply.');
    }
    this.#ticket = reply.ticket;
    this.#csrf = reply.CSRFPreventionToken;
    this.#user = reply.username;
  }

  #scheduleRenewal(delay: number): void {
    clearTimeout(this.#renewTimer);
    this.#renewTimer = setTimeout(() => void this.#renew(), delay);
    this.#renewTimer.unref();
  }

  async #renew(): Promise<void> {
    const ticket = this.#ticket;
    if (!ticket) return;
    try {
      // The current ticket stands in for the password, so nobody is asked again.
      const reply = await this.#request<TicketReply>('POST', '/access/ticket', {
        username: this.#user,
        password: ticket,
      });
      if (this.#ticket !== ticket) return;
      this.#accept(reply);
      this.#scheduleRenewal(RENEW_INTERVAL_MS);
    } catch (error) {
      if (this.#ticket !== ticket) return;
      if (error instanceof PveError && error.status === 401) return;
      this.#scheduleRenewal(RENEW_RETRY_MS);
    }
  }

  #request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    form?: Record<string, string>,
    timeout = REQUEST_TIMEOUT_MS,
  ): Promise<T> {
    const body = form ? new URLSearchParams(form).toString() : undefined;
    const hadTicket = this.#ticket;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (hadTicket) headers.Cookie = this.#cookie();
    if (method !== 'GET' && this.#csrf) headers.CSRFPreventionToken = this.#csrf;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      headers['Content-Length'] = String(Buffer.byteLength(body));
    }

    return new Promise<T>((resolve, reject) => {
      const request = https.request(
        {
          agent: this.#agent,
          host: this.target.host,
          port: this.target.port,
          method,
          path: `/api2/json${path}`,
          headers,
        },
        (response) => {
          const chunks: Buffer[] = [];
          let size = 0;
          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_REPLY_BYTES) request.destroy(new Error('The host reply was too large.'));
            else chunks.push(chunk);
          });
          response.on('error', reject);
          response.on('end', () => {
            const status = response.statusCode ?? 0;
            const text = Buffer.concat(chunks).toString('utf8');
            if (status < 200 || status >= 300) {
              if (status === 401 && hadTicket && this.#ticket === hadTicket) {
                const ended = this.onSessionEnded;
                this.signOut();
                ended?.('Your session has ended. Sign in again.');
              }
              return reject(new PveError(status, describeFailure(status, response.statusMessage, text)));
            }
            try {
              const reply = JSON.parse(text) as { data: T };
              resolve(reply.data);
            } catch {
              reject(new Error('The host sent a reply the app could not read.'));
            }
          });
        },
      );
      request.setTimeout(timeout, () =>
        request.destroy(new Error('The host did not answer in time.')),
      );
      request.on('error', reject);
      request.end(body);
    });
  }
}

/** The challenge ticket is "PVE:!tfa!<encoded JSON>:...", listing what the account can use. */
export function readFactors(ticket: string): SecondFactors {
  try {
    const part = decodeURIComponent(ticket.split(':')[1] ?? '').replace(/^!tfa!/, '');
    const offered = JSON.parse(part) as { totp?: boolean; recovery?: string };
    return {
      totp: offered.totp === true,
      recovery: offered.recovery === 'available' || offered.recovery === 'low',
    };
  } catch {
    // Unknown format: offer the usual kind and let the host decide.
    return { totp: true, recovery: false };
  }
}

/**
 * Proxmox VE puts the cause, including any missing privilege, in the status line. If it refuses
 * particular values, the status line only says so, and the reply lists them.
 */
function describeFailure(status: number, statusMessage: string | undefined, body: string): string {
  let detail = statusMessage?.trim() || `error ${status}`;
  try {
    const { errors } = JSON.parse(body) as { errors?: Record<string, string> };
    const reasons = Object.entries(errors ?? {}).map(([key, reason]) => `${key}: ${String(reason).trim()}`);
    if (reasons.length > 0) detail = `${detail} ${reasons.join('. ')}`;
  } catch {
    // Not every failure has a reply to read.
  }
  return status === 403
    ? `You do not have permission to do this. The host said: ${detail}`
    : `The host refused the request: ${detail}`;
}
