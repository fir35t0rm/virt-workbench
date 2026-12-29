/**
 * A small stand-in for a Proxmox VE host, with a self-signed certificate. Give guests different
 * nodes to make it a cluster. As in a real one, any node takes requests for all of them, but a
 * request must name the node that holds the guest.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { WebSocketServer, type WebSocket } from 'ws';
import { probeCertificate } from '../src/main/tls.ts';

export const PASSWORD = 'p&ss=wörd+';
const TICKET = 'PVE:tester@pve:00000000::mock+ticket/=';

/** Accounts with a second factor, as a real host describes them in the challenge ticket. */
const SECOND_FACTORS: Record<string, object | undefined> = {
  'totponly@pve': { totp: true },
  'twofactor@pve': { totp: true, recovery: 'available' },
  'keyonly@pve': { webauthn: { publicKey: {} } },
};

export interface MockGuest {
  vmid: number;
  name: string;
  node: string;
  type: 'qemu' | 'lxc';
  /** The guest's real state. */
  status: string;
  /** The state in the guest list, which lags behind as it does on a real host. */
  listed: string;
  tags?: string;
  template?: number;
  /** Status reads left before a rebooting guest is running again. */
  returnsIn?: number;
}

export interface MockSnapshot {
  name: string;
  description: string;
  /** In seconds. */
  snaptime: number;
  vmstate: number;
  parent?: string;
  snapstate?: string;
  /** The settings that go back with it. */
  settings: MockSetting[];
}

/** One line of the host's reply about a guest's settings. */
export interface MockSetting {
  key: string;
  value?: string | number;
  pending?: string | number;
  delete?: number;
}

export interface Picture {
  width: number;
  height: number;
  /** Four bytes for each pixel: red, green, blue and one unused. */
  pixels: Buffer;
}

export interface MockHost {
  target: { host: string; port: number };
  pin: string;
  guests: MockGuest[];
  /** Nodes that are switched off. Requests for them fail, as on a real cluster. */
  offline: Set<string>;
  /** What the account may do, by path. */
  permissions: Record<string, Record<string, number>>;
  /** Guests' settings, by ID. */
  settings: Map<number, MockSetting[]>;
  /** What VM screens show, by ID. Others show one flat colour. */
  pictures: Map<number, Picture>;
  seen: { method: string; url: string; body: string }[];
  /** By guest, with the one that it carried on from. */
  snapshots: Map<number, { list: MockSnapshot[]; parent?: string }>;
  /** Backups, by storage. */
  backups: Record<string, { volid: string; vmid: number; size: number; ctime: number; notes?: string; protected?: number }[]>;
  /** Storages that fail when asked what is on them. */
  brokenStorages: Set<string>;
  /** The log of each backup, a line for each status read, and then how it ends. */
  backupLog: string[];
  /** Guests whose storage cannot take snapshots. */
  noSnapshots: Set<number>;
  /** How long each snapshot task takes, in status reads. */
  snapshotPolls: number;
  /** Sizes of detached disks, by volume. */
  volumeSizes: Map<string, string>;
  /** Disks whose data is gone. */
  deletedVolumes: string[];
  /** ISO images, by storage. */
  images: Record<string, string[]>;
  /** Makes the next save fail with this text. */
  failNextSave: string;
  /** Makes a running VM keep the next new disk, but report this. A real one does if it can't use it yet. */
  failNextHotplug: string;
  /** Makes the next task fail with this text. */
  failNextTask: string;
  /** Every console opened so far. */
  screens: { vmid: number; node: string; peer: WebSocket }[];
  /** What each VM has got from the viewers' clipboards. */
  pasted: { vmid: number; text: string; peer: WebSocket }[];
  /** Tags that only an administrator may give or take. */
  lockedTags: Set<string>;
  /** Colours chosen by an administrator, as the host keeps them. */
  tagColours: string;
  /** What was last copied in each VM. */
  copied: Map<number, string>;
  /** Every container terminal opened so far, with what was typed and the sizes it was given. */
  terminals: { vmid: number; node: string; peer: WebSocket; typed: string; sizes: string[] }[];
  /** Keys pressed in consoles, as "vmid:key". */
  keys: string[];
  /** VMs that take keys by their place on the keyboard, as QEMU does, and whether their Caps Lock is on. */
  capsLock: Map<number, boolean>;
  /** Those keys in order: the number of the place, and whether it went down. */
  places: { vmid: number; place: number; down: boolean; at: number }[];
  /** How many times the mouse has moved or clicked in a VM's screen. */
  pointerEvents: number;
  close(): void;
}

function findOpenssl(): string {
  const bundled = 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';
  return process.platform === 'win32' && fs.existsSync(bundled) ? bundled : 'openssl';
}

function makeCertificate(name: string): { key: Buffer; cert: Buffer } {
  // Made fresh for each run, so no private key is ever kept in the repository.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'client-test-'));
  const key = path.join(folder, 'key.pem');
  const cert = path.join(folder, 'cert.pem');
  try {
    execFileSync(
      findOpenssl(),
      ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
        '-keyout', key, '-out', cert, '-days', '2', '-subj', `/CN=${name}`],
      { stdio: 'ignore' },
    );
    return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

function settingsOf(mock: MockHost, { vmid }: MockGuest): MockSetting[] {
  let list = mock.settings.get(vmid);
  if (!list) {
    list = [{ key: 'memory', value: '2048' }, { key: 'cores', value: 1 }, { key: 'digest', value: 'first' }];
    mock.settings.set(vmid, list);
  }
  if (!list.some((item) => item.key === 'digest')) list.push({ key: 'digest', value: 'first' });
  return list;
}

/** Settings a running guest takes only when it next starts, as with a real host's usual options. */
const NEED_RESTART = {
  qemu: ['memory', 'cores', 'sockets', 'agent', 'ostype', 'vga', 'boot'],
  lxc: ['nameserver', 'searchdomain'],
};
const DISK = /^(ide|sata|scsi|virtio|mp)\d+$/;
const volumeOf = (item: MockSetting) => String(item.value).split(',')[0]!;

/** Takes a setting out. A disk stays on its storage, and becomes the first free "unused" number. */
function takeOut(mock: MockHost, list: MockSetting[], key: string): void {
  const index = list.findIndex((item) => item.key === key);
  if (index < 0) return;
  const [item] = list.splice(index, 1);
  if (/^unused/.test(key)) mock.deletedVolumes.push(volumeOf(item!));
  if (!DISK.test(key) || String(item!.value).includes('media=cdrom')) return;
  mock.volumeSizes.set(volumeOf(item!), /size=(\w+)/.exec(String(item!.value))?.[1] ?? '1G');
  let number = 0;
  while (list.some((entry) => entry.key === `unused${number}`)) number++;
  list.push({ key: `unused${number}`, value: volumeOf(item!) });
}
/** The privilege for each setting, from Proxmox VE's API2/Qemu.pm and LXC.pm. */
const SETTING_PRIVILEGES: Record<MockGuest['type'], [RegExp, string][]> = {
  qemu: [
    [/^(memory|balloon)$/, 'VM.Config.Memory'],
    [/^(cores|sockets)$/, 'VM.Config.CPU'],
    [/^vga$/, 'VM.Config.HWType'],
    [/^((ide|sata|scsi|virtio|unused)\d+|boot)$/, 'VM.Config.Disk'],
    [/^net\d+$/, 'VM.Config.Network'],
    [/^(name|ostype|onboot|protection|agent|description|tags)$/, 'VM.Config.Options'],
  ],
  lxc: [
    [/^(memory|swap)$/, 'VM.Config.Memory'],
    [/^cores$/, 'VM.Config.CPU'],
    [/^(mp|unused)\d+$/, 'VM.Config.Disk'],
    [/^(net\d+|hostname|nameserver|searchdomain)$/, 'VM.Config.Network'],
    [/^(onboot|protection|description|tags)$/, 'VM.Config.Options'],
  ],
};

/** Gives the reason if it refuses: a text, or a reason for each setting. */
function saveSettings(mock: MockHost, guest: MockGuest, form: URLSearchParams): string | object | null {
  const list = settingsOf(mock, guest);
  const digest = list.find((item) => item.key === 'digest');
  if (form.get('digest') !== digest?.value) {
    return guest.type === 'qemu'
      ? 'checksum mismatch (file change by other user?)'
      : 'detected modified configuration - file changed by other user? Try again.';
  }
  const removed = form.get('delete')?.split(',') ?? [];
  const waits = (key: string) =>
    guest.status === 'running' &&
    (NEED_RESTART[guest.type].includes(key) || (/^mp/.test(key) && removed.includes(key)));
  const isProtected = list.some((item) => item.key === 'protection' && String(item.value) === '1');
  const disk = removed.find((key) => DISK.test(key) || /^unused/.test(key));
  if (disk && isProtected) return `can't remove drive '${disk}' - protection mode enabled`;
  const reverted = form.get('revert')?.split(',') ?? [];
  const changes = [...form].filter(([key]) => !['digest', 'delete', 'revert'].includes(key));
  for (const key of [...changes.map(([name]) => name), ...removed, ...reverted]) {
    const usual = SETTING_PRIVILEGES[guest.type].find(([pattern]) => pattern.test(key))?.[1];
    const privilege = form.get(key)?.includes('media=cdrom') ? 'VM.Config.CDROM' : usual;
    if (!privilege) return { [key]: 'property is not defined in schema' };
    const path = `/vms/${guest.vmid}`;
    if (!mock.permissions[path]?.[privilege]) return `Permission check failed (${path}, ${privilege})`;
  }
  const absent = form.get('boot')?.replace('order=', '').split(';').find((key) => !list.some((item) => item.key === key));
  if (absent !== undefined) return `invalid bootorder: device '${absent}' does not exist'`;
  const tags = form.get('tags')?.split(';').find((tag) => mock.lockedTags.has(tag));
  if (tags) return `Permission check failed (/, Sys.Modify for modifying tag '${tags}')`;
  if (mock.failNextSave) {
    const reason = mock.failNextSave;
    mock.failNextSave = '';
    return { [changes[0]![0]]: `${reason}\n` };
  }
  digest!.value = `${digest!.value}+`;
  let problem: object | null = null;
  for (const change of changes) {
    // A volume that is already there goes back in with its size, and is no longer unused.
    const volume = change[1].split(',')[0]!;
    const size_ = DISK.test(change[0]) && !change[1].includes('media=cdrom') && mock.volumeSizes.get(volume);
    if (size_) {
      change[1] += `,size=${size_}`;
      const unused = list.findIndex((item) => /^unused/.test(item.key) && item.value === volume);
      if (unused >= 0) list.splice(unused, 1);
    }
    // "storage:8" makes a disk of 8 GiB.
    const [, storage, size, options = ''] = /^([^:,]+):(\d+)(,.*)?$/.exec(change[1]) ?? [];
    if (!storage) continue;
    const path = `/storage/${storage}`;
    if (!mock.permissions[path]?.['Datastore.AllocateSpace']) {
      return `Permission check failed (${path}, Datastore.AllocateSpace)`;
    }
    change[1] = `${storage}:vm-${guest.vmid}-disk-${list.length}${options},size=${size}G`;
    if (mock.failNextHotplug) problem = { [change[0]]: mock.failNextHotplug };
    mock.failNextHotplug = '';
  }
  for (const key of removed) {
    const item = list.find((entry) => entry.key === key);
    // A host forgets that it should delete what a container does not have yet, so that still waits.
    if (item && item.value === undefined && guest.type === 'lxc') continue;
    if (item && waits(key) && item.value !== undefined) item.delete = 1;
    else takeOut(mock, list, key);
    if (key === 'tags') delete guest.tags;
  }
  for (const key of reverted) {
    const index = list.findIndex((entry) => entry.key === key);
    if (index < 0) continue;
    delete list[index]!.pending;
    delete list[index]!.delete;
    if (list[index]!.value === undefined) list.splice(index, 1);
  }
  for (const [key, value] of changes) {
    let item = list.find((entry) => entry.key === key);
    if (!item) list.push((item = { key }));
    if (waits(key)) item.pending = value;
    else {
      item.value = value;
      delete item.pending;
    }
    if (key === 'name' || key === 'hostname') guest.name = value;
    if (key === 'tags') item.value = guest.tags = value.toLowerCase().split(';').sort().join(';');
  }
  return problem;
}

/** Gives the reason if it refuses. */
function resizeDisk(mock: MockHost, guest: MockGuest, form: URLSearchParams): string {
  const list = settingsOf(mock, guest);
  const digest = list.find((item) => item.key === 'digest')!;
  if (form.get('digest') !== digest.value) return 'checksum mismatch (file change by other user?)';
  const path = `/vms/${guest.vmid}`;
  if (!mock.permissions[path]?.['VM.Config.Disk']) return `Permission check failed (${path}, VM.Config.Disk)`;
  const disk = list.find((item) => item.key === form.get('disk'));
  const now = Number(/size=(\d+)G/.exec(String(disk?.value))?.[1]);
  const wanted = Number(/^(\d+)G$/.exec(form.get('size') ?? '')?.[1]);
  if (!disk || !wanted) return 'disk does not exist';
  if (wanted < now) return 'shrinking disks is not supported';
  disk.value = String(disk.value).replace(/size=\d+G/, `size=${wanted}G`);
  digest.value = `${digest.value}+`;
  return '';
}

/** A guest takes the changes that waited when it starts. */
function applyWaiting(mock: MockHost, guest: MockGuest): void {
  const list = settingsOf(mock, guest);
  for (const { key } of list.filter((item) => item.delete)) takeOut(mock, list, key);
  for (const item of list) {
    if (item.pending !== undefined) item.value = item.pending;
    delete item.pending;
  }
}

/** What a clipboard message of VNC's extended kind can say. */
const CUT = { text: 1, caps: 1 << 24, request: 1 << 25, peek: 1 << 26, notify: 1 << 27, provide: 1 << 28 };

function sendCutText(peer: WebSocket, flags: number, body = Buffer.alloc(0)): void {
  const head = Buffer.alloc(12);
  head[0] = 3;
  // A length below zero marks the extended kind.
  head.writeInt32BE(-(4 + body.length), 4);
  head.writeUInt32BE(flags, 8);
  peer.send(Buffer.concat([head, body]));
}

/** Does what QEMU does with the clipboard, for a VM that asks for each new text straight away. */
function takeCutText(peer: WebSocket, vmid: number, mock: MockHost, data: Buffer): void {
  const size = data.readInt32BE(4);
  if (size >= 0) return void mock.pasted.push({ vmid, text: 'not the extended kind', peer });
  const flags = data.readUInt32BE(8);
  if (flags & CUT.caps) return;
  if (flags & CUT.notify) sendCutText(peer, CUT.request | CUT.text);
  if (flags & CUT.provide) {
    const plain = inflateSync(data.subarray(12, 8 - size));
    mock.pasted.push({ vmid, text: plain.subarray(4, 4 + plain.readUInt32BE(0)).toString('utf8'), peer });
  }
  const copied = mock.copied.get(vmid);
  if (flags & CUT.request && copied !== undefined) {
    const text = Buffer.from(copied);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(text.length);
    sendCutText(peer, CUT.provide | CUT.text, deflateSync(Buffer.concat([length, text])));
  }
}

/** Copies text inside a VM, as its user would. */
export function copyInGuest(mock: MockHost, vmid: number, text: string): void {
  mock.copied.set(vmid, text);
  sendCutText(mock.screens.findLast((screen) => screen.vmid === vmid)!.peer, CUT.notify | CUT.text);
}

/** A tiny VNC server that shows one still picture. Anything but VNC is echoed back. */
function serveScreen(peer: WebSocket, vmid: number, mock: MockHost): void {
  const { keys, pictures } = mock;
  const { width, height, pixels } = pictures.get(vmid) ?? {
    width: 64,
    height: 40,
    pixels: Buffer.alloc(64 * 40 * 4, Buffer.from([vmid, 90, 60, 0])),
  };
  let step = 0;
  peer.send(Buffer.from('RFB 003.008\n'));
  peer.on('message', (message) => {
    const data = message as Buffer;
    if (step === 0) {
      if (!data.toString('latin1').startsWith('RFB')) return peer.send(data);
      peer.send(Buffer.from([1, 1])); // One security type: none.
    } else if (step === 1) {
      peer.send(Buffer.alloc(4)); // Security accepted.
    } else if (step === 2) {
      const init = Buffer.alloc(24);
      init.writeUInt16BE(width, 0);
      init.writeUInt16BE(height, 2);
      init.set([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 0, 8, 16], 4);
      peer.send(init);
    } else {
      if (step === 3) {
        // Text up to any size, and every action, as QEMU says it.
        sendCutText(peer, CUT.caps | CUT.request | CUT.peek | CUT.notify | CUT.provide | CUT.text, Buffer.alloc(4));
        const update = Buffer.alloc(16);
        update.writeUInt16BE(1, 2);
        update.writeUInt16BE(width, 8);
        update.writeUInt16BE(height, 10);
        const caps = mock.capsLock.get(vmid);
        if (caps === undefined) {
          peer.send(Buffer.concat([update, pixels]));
        } else {
          const [places, lights] = [Buffer.alloc(12), Buffer.alloc(13)];
          places.writeInt32BE(-258, 8);
          lights.writeInt32BE(-261, 8);
          lights[12] = caps ? 4 : 0;
          update.writeUInt16BE(3, 2);
          peer.send(Buffer.concat([update, pixels, places, lights]));
        }
      }
      if (data[0] === 6) takeCutText(peer, vmid, mock, data);
      if (data[0] === 5) mock.pointerEvents++;
      if (data[0] === 255 && data[1] === 0) {
        const [place, down] = [data.readUInt32BE(8), data[3] === 1];
        mock.places.push({ vmid, place, down, at: performance.now() });
        if (place === 0x3a && down) mock.capsLock.set(vmid, !mock.capsLock.get(vmid));
      }
      if (data[0] === 4 && data[1] === 1) keys.push(`${vmid}:${String.fromCharCode(data.readUInt32BE(4))}`);
    }
    step++;
  });
}

/** Checks the login line, then echoes what is typed, as a container's console does. */
function serveTerminal(terminal: MockHost['terminals'][number]): void {
  const { peer } = terminal;
  let loggedIn = false;
  peer.on('message', (message) => {
    const text = (message as Buffer).toString('utf8');
    if (!loggedIn) {
      if (text !== 'tester@pve:PVEVNC:abc+/=\n') return peer.close();
      loggedIn = true;
      peer.send(Buffer.from('OK'));
      return peer.send(Buffer.from('dns-01 login: '));
    }
    const size = /^1:(\d+):(\d+):$/.exec(text);
    if (size) return void terminal.sizes.push(`${size[1]}x${size[2]}`);
    const input = /^0:(\d+):([^]*)$/.exec(text);
    if (input && Buffer.byteLength(input[2]!) === Number(input[1])) {
      terminal.typed += input[2];
      // Ctrl+L stands in for a command with a lot of output.
      const long = Array.from({ length: 200 }, (_, line) => `\r\nline ${line + 1}`).join('');
      peer.send(Buffer.from(input[2] === '\f' ? long : input[2]!));
    }
  });
}

export async function startMockHost({
  name = 'mock.example.local',
  host = '127.0.0.1',
  port = 0,
} = {}): Promise<MockHost> {
  const guest = (vmid: number, name: string, type: MockGuest['type'], status: string): MockGuest => ({
    vmid, name, type, status, listed: status, node: 'n1',
  });
  const all = {
    'VM.Audit': 1, 'VM.Console': 1, 'VM.PowerMgmt': 1, 'VM.Config.Memory': 1, 'VM.Config.CPU': 1,
    'VM.Config.CDROM': 1, 'VM.Config.HWType': 1, 'VM.Config.Network': 1, 'VM.Config.Options': 1, 'VM.Config.Disk': 1, 'VM.Snapshot': 1, 'VM.Snapshot.Rollback': 1, 'VM.Backup': 1,
  };
  const mock: MockHost = {
    target: { host, port },
    pin: '',
    guests: [
      guest(102, 'win-lab', 'qemu', 'stopped'),
      { ...guest(101, 'web-01', 'qemu', 'running'), tags: 'a;b' },
      guest(103, 'expired', 'qemu', 'running'),
      guest(104, 'test-vm', 'qemu', 'stopped'),
      guest(201, 'dns-01', 'lxc', 'running'),
      { ...guest(900, 'template', 'qemu', 'stopped'), template: 1 },
    ],
    offline: new Set(),
    permissions: {
      '/vms/101': all, '/vms/102': { 'VM.Audit': 1 }, '/vms/103': all, '/vms/104': all, '/vms/201': all,
      '/storage/local-lvm': { 'Datastore.AllocateSpace': 1 }, '/storage/nas': { 'Datastore.Audit': 1 },
      '/storage/backup-store': { 'Datastore.AllocateSpace': 1 }, '/storage/pbs-store': { 'Datastore.AllocateSpace': 1 },
    },
    settings: new Map([
      [101, [
        { key: 'memory', value: '4096', pending: '8192' },
        { key: 'cores', value: 2 },
        { key: 'sockets', value: 1 },
        { key: 'ostype', value: 'l26' },
        { key: 'scsi0', value: 'local-lvm:vm-101-disk-0,iothread=1,size=32G' },
        { key: 'ide2', value: 'local:iso/debian-13.2.0-amd64-netinst.iso,media=cdrom,size=790M' },
        { key: 'net0', value: 'virtio=02:00:00:00:01:01,bridge=vmbr0,firewall=1,tag=10' },
        { key: 'onboot', value: 1 },
        { key: 'agent', value: 'enabled=1' },
        { key: 'tags', value: 'a;b' },
        { key: 'description', value: 'Web server for the lab.\n<b>Restart after updates.</b>\n' },
        { key: 'meta', value: 'creation-qemu=9.2.0,ctime=1764550000' },
        { key: 'cipassword', value: '**********' },
        { key: 'digest', value: 'abc' },
      ]],
      [201, [
        { key: 'memory', value: 512 },
        { key: 'swap', value: 512 },
        { key: 'cores', value: 1 },
        { key: 'hostname', value: 'dns-01' },
        { key: 'ostype', value: 'debian' },
        { key: 'rootfs', value: 'local-lvm:vm-201-disk-0,size=8G' },
        { key: 'net0', value: 'name=eth0,bridge=vmbr0,hwaddr=02:00:00:00:02:01,ip=dhcp,type=veth' },
        { key: 'unprivileged', value: 1 },
      ]],
    ] as [number, MockSetting[]][]),
    pictures: new Map(),
    seen: [],
    snapshots: new Map(),
    backups: { 'backup-store': [], 'pbs-store': [] },
    brokenStorages: new Set(),
    backupLog: ['INFO: starting new backup job', 'INFO:  45% (14.4 GiB of 32.0 GiB) in 3s', 'INFO: 100% (32.0 GiB of 32.0 GiB) in 6s'],
    noSnapshots: new Set(),
    snapshotPolls: 1,
    volumeSizes: new Map(),
    deletedVolumes: [],
    images: {
      local: ['local:iso/debian-13.2.0-amd64-netinst.iso', 'local:iso/virtio-win.iso'],
      nas: ['nas:iso/ubuntu-24.04.3-live-server-amd64.iso'],
    },
    failNextSave: '',
    failNextHotplug: '',
    failNextTask: '',
    screens: [],
    pasted: [],
    copied: new Map(),
    lockedTags: new Set(),
    tagColours: 'b:003366;linux:ffcc00:7a0000',
    terminals: [],
    keys: [],
    capsLock: new Map(),
    places: [],
    pointerEvents: 0,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
  const tasks = new Map<string, { polls: number; result: string; log?: string[]; finish?: () => void }>();

  const server = https.createServer(makeCertificate(name), (request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const url = request.url ?? '';
      const method = request.method ?? '';
      mock.seen.push({ method, url, body });
      const reply = (data: unknown, status = 200, message = 'OK', errors?: object) => {
        response.writeHead(status, message, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ data, errors }));
      };
      const form = new URLSearchParams(body);
      const route = url.replace('/api2/json', '');

      if (route === '/access/domains') {
        return reply([{ realm: 'pam', type: 'pam' }, { realm: 'pve', type: 'pve', default: 1 }]);
      }
      if (route === '/access/ticket') {
        const user = form.get('username') ?? '';
        const offered = SECOND_FACTORS[user];
        const challenge = `PVE:!tfa!${encodeURIComponent(JSON.stringify(offered))}:00000000::mock+/=`;
        if (offered && form.get('tfa-challenge') === null && form.get('password') === PASSWORD) {
          return reply({ username: user, ticket: challenge, CSRFPreventionToken: 'none', NeedTFA: 1 });
        }
        if (offered) {
          const right = ['totp:123456', 'recovery:aaaa-bbbb-cccc-dddd'].includes(form.get('password') ?? '');
          if (form.get('tfa-challenge') !== challenge || !right) {
            return reply(null, 401, 'authentication failure');
          }
          return reply({ username: user, ticket: TICKET, CSRFPreventionToken: 'csrf' });
        }
        if (form.get('password') !== PASSWORD) return reply(null, 401, 'authentication failure');
        return reply({ username: form.get('username'), ticket: TICKET, CSRFPreventionToken: 'csrf' });
      }
      if (request.headers.cookie !== `PVEAuthCookie=${encodeURIComponent(TICKET)}`) {
        return reply(null, 401, 'No ticket');
      }
      if (method !== 'GET' && request.headers.csrfpreventiontoken !== 'csrf') {
        return reply(null, 401, 'CSRF check failed');
      }
      if (route === '/cluster/resources?type=vm') {
        return reply(mock.guests.map(({ listed, ...item }) => ({ ...item, status: listed })));
      }
      if (route === '/access/permissions') return reply(mock.permissions);
      if (route === '/cluster/options') return reply({ 'tag-style': { 'color-map': mock.tagColours }, 'allowed-tags': [] });

      const node = /^\/nodes\/([^/]+)\//.exec(route)?.[1] ?? '';
      if (mock.offline.has(node)) return reply(null, 595, 'No route to host');

      const backupTask = /^\/nodes\/[^/]+\/tasks\/([^/]+)(?:\/(log|status)(?:\?start=(\d+)&limit=\d+)?)?$/.exec(route);
      const running = backupTask && tasks.get(decodeURIComponent(backupTask[1]!));
      if (running?.log) {
        const [, , part, start] = backupTask!;
        if (method === 'DELETE') {
          running.result = 'interrupted by signal';
          running.polls = running.log.length;
          delete running.finish;
          return reply(null);
        }
        if (part === 'log') {
          const lines = running.log.slice(0, running.polls).map((t, index) => ({ n: index + 1, t })).slice(Number(start));
          return reply(lines.length > 0 ? lines : [{ n: 1, t: 'no content' }]);
        }
        if (running.polls < running.log.length) {
          running.polls++;
          return reply({ status: 'running' });
        }
        running.finish?.();
        delete running.finish;
        return reply({ status: 'stopped', exitstatus: running.result });
      }
      if (/^\/nodes\/[^/]+\/vzdump$/.test(route) && method === 'POST') {
        const vmid = Number(form.get('vmid'));
        const target = form.get('storage') ?? '';
        if (!mock.permissions[`/vms/${vmid}`]?.['VM.Backup']) return reply(null, 403, `Permission check failed (/vms/${vmid}, VM.Backup)`);
        if (!mock.permissions[`/storage/${target}`]?.['Datastore.AllocateSpace']) return reply(null, 403, 'Permission check failed');
        const id = `UPID:${node}:0000:0000:0000:vzdump:${vmid}:tester@pve:${tasks.size}`;
        const result = mock.failNextTask || 'OK';
        mock.failNextTask = '';
        tasks.set(id, {
          polls: 0,
          result,
          log: [...mock.backupLog],
          finish: () => {
            if (result !== 'OK') return;
            const list = mock.backups[target]!;
            // As a real host does by itself, unless it is told not to.
            if (form.get('remove') !== '0') list.length = 0;
            list.push({
              volid: `${target}:backup/vzdump-${vmid}-${list.length}.zst`, vmid, size: 3 * 1024 ** 3, ctime: Math.floor(Date.now() / 1000),
              notes: form.get('notes-template')?.replaceAll('\\n', '\n').replaceAll('\\\\', '\\') ?? '', protected: Number(form.get('protected') ?? 0),
            });
          },
        });
        return reply(id);
      }
      if (/^\/nodes\/[^/]+\/storage\?content=backup&enabled=1$/.test(route)) {
        return reply([
          { storage: 'backup-store', type: 'dir', avail: 500 * 1024 ** 3, active: 1 },
          { storage: 'pbs-store', type: 'pbs', active: 1 },
          { storage: 'other-store', type: 'dir', active: 1 },
        ]);
      }
      const kept = /^\/nodes\/[^/]+\/storage\/([^/]+)\/content\?content=backup&vmid=(\d+)$/.exec(route);
      if (kept) {
        if (mock.brokenStorages.has(kept[1]!)) return reply(null, 500, 'storage is not online');
        // A real host leaves out what the account may not see.
        const allowed = mock.permissions[`/vms/${kept[2]}`]?.['VM.Backup'];
        return reply(allowed ? (mock.backups[kept[1]!] ?? []).filter((item) => item.vmid === Number(kept[2])) : []);
      }

      const task = /^\/nodes\/[^/]+\/tasks\/([^/]+)\/status$/.exec(route);
      if (task) {
        const id = decodeURIComponent(task[1]!);
        const entry = tasks.get(id);
        if (!entry || !id.startsWith(`UPID:${node}:`)) return reply(null, 500, 'no such task');
        return entry.polls++ <= 0
          ? reply({ status: 'running' })
          : reply({ status: 'stopped', exitstatus: entry.result });
      }

      if (/^\/nodes\/[^/]+\/network\?type=any_bridge$/.test(route)) {
        return reply([{ iface: 'vmbr1', type: 'bridge' }, { iface: 'vmbr0', type: 'bridge' }]);
      }
      if (/^\/nodes\/[^/]+\/storage\?content=iso&enabled=1$/.test(route)) {
        return reply(Object.keys(mock.images).map((storage) => ({ storage, content: 'iso' })));
      }
      if (/^\/nodes\/[^/]+\/storage\?content=(images|rootdir)&enabled=1$/.test(route)) {
        return reply([
          { storage: 'local-lvm', avail: 200 * 1024 ** 3, active: 1 },
          { storage: 'nas', avail: 900 * 1024 ** 3, active: 1 },
        ]);
      }
      const storage = /^\/nodes\/[^/]+\/storage\/([^/]+)\/content\?content=iso$/.exec(route)?.[1];
      if (storage) return reply((mock.images[storage] ?? []).map((volid) => ({ volid, format: 'iso' })));

      const match = /^\/nodes\/[^/]+\/(qemu|lxc)\/(\d+)\/(.+)$/.exec(route);
      const found = mock.guests.find((g) => g.vmid === Number(match?.[2]) && g.type === match?.[1]);
      if (!match || !found) return reply(null, 501, 'not implemented');
      if (found.node !== node) {
        const folder = found.type === 'lxc' ? 'lxc' : 'qemu-server';
        return reply(null, 500, `Configuration file 'nodes/${node}/${folder}/${found.vmid}.conf' does not exist`);
      }
      if (match[3] === 'termproxy') return reply({ port: '5900', ticket: 'PVEVNC:abc+/=', user: 'tester@pve' });
      if (match[3] === 'vncproxy') {
        if (found.vmid === 103) return reply(null, 401, 'expired');
        if (found.vmid === 102) {
          return reply(null, 403, 'Permission check failed (/vms/102, VM.Console)');
        }
        return reply({ port: '5900', ticket: 'PVEVNC:abc+/=' });
      }
      if (match[3] === 'pending') return reply(settingsOf(mock, found));
      // The settings that a running guest has now, without those that wait for a restart.
      if (match[3] === 'config?current=1' && method === 'GET') {
        const now = settingsOf(mock, found).filter((item) => item.value !== undefined);
        return reply(Object.fromEntries(now.map(({ key, value }) => [key, value])));
      }
      if (match[3] === 'config' && method === 'GET') {
        return reply(
          Object.fromEntries(
            settingsOf(mock, found)
              .filter((item) => !item.delete)
              .map(({ key, value, pending }) => [key, pending ?? value]),
          ),
        );
      }
      const startTask = (kind: string, result: string) => {
        const id = `UPID:${node}:0000:0000:0000:${kind}:${found.vmid}:tester@pve:${tasks.size}`;
        tasks.set(id, { polls: 0, result });
        return reply(id);
      };
      if (match[3] === 'feature?feature=snapshot') return reply({ hasFeature: mock.noSnapshots.has(found.vmid) ? 0 : 1 });
      const snapshot = /^snapshot(?:\/([^/]+)(\/rollback|\/config)?)?$/.exec(match[3]!);
      if (snapshot) {
        const [, name, part] = snapshot;
        const all = mock.snapshots.get(found.vmid) ?? { list: [] };
        mock.snapshots.set(found.vmid, all);
        const path = `/vms/${found.vmid}`;
        const may = (...privileges: string[]) => privileges.some((item) => mock.permissions[path]?.[item]);
        if (method === 'GET') {
          return reply([
            ...all.list.map(({ settings: _settings, ...item }) => item),
            { name: 'current', description: 'You are here!', running: found.status === 'running' ? 1 : 0, digest: 'x', parent: all.parent },
          ]);
        }
        if (!may('VM.Snapshot', ...(part === '/rollback' ? ['VM.Snapshot.Rollback'] : []))) {
          return reply(null, 403, `Permission check failed (${path}, VM.Snapshot)`);
        }
        const chosen = all.list.find((item) => item.name === name);
        if (name && !chosen) return reply(null, 500, `snapshot '${name}' does not exist`);
        const result = mock.failNextTask || 'OK';
        mock.failNextTask = '';
        const slowTask = (kind: string) => {
          const id = `UPID:${node}:0000:0000:0000:${kind}:${found.vmid}:tester@pve:${tasks.size}`;
          tasks.set(id, { polls: 1 - mock.snapshotPolls, result });
          return reply(id);
        };
        const copy = () => structuredClone(settingsOf(mock, found));
        if (method === 'PUT') {
          chosen!.description = form.get('description') ?? '';
          return reply(null);
        }
        if (result !== 'OK') return slowTask('failed');
        if (method === 'DELETE') {
          all.list = all.list.filter((item) => item !== chosen);
          for (const item of [...all.list, all]) if (item.parent === name) item.parent = chosen!.parent;
          return slowTask('delsnapshot');
        }
        if (part === '/rollback') {
          for (const { vmid, peer } of [...mock.screens, ...mock.terminals]) if (vmid === found.vmid) peer.close();
          found.status = chosen!.vmstate ? 'running' : 'stopped';
          // As on a real host, the task ends while the guest is still off, and its notes stay.
          if (!chosen!.vmstate && form.get('start') === '1') found.returnsIn = 3;
          const notes = settingsOf(mock, found).filter((item) => item.key === 'description');
          const others = chosen!.settings.filter((item) => item.key !== 'description');
          mock.settings.set(found.vmid, structuredClone([...others, ...notes]));
          all.parent = name;
          return slowTask('rollback');
        }
        const snapname = form.get('snapname')!;
        if (all.list.some((item) => item.name === snapname)) {
          return startTask('snapshot', `snapshot name '${snapname}' already used`);
        }
        all.list.push({
          name: snapname,
          description: form.get('description') ?? '',
          snaptime: Math.floor(Date.now() / 1000),
          vmstate: form.get('vmstate') === '1' ? 1 : 0,
          ...(all.parent && { parent: all.parent }),
          settings: copy(),
        });
        all.parent = snapname;
        return slowTask('snapshot');
      }
      // Containers have only PUT.
      if (match[3] === 'config' && (method === 'PUT' || (method === 'POST' && found.type === 'qemu'))) {
        const error = saveSettings(mock, found, form);
        if (method === 'POST' && error && typeof error === 'object') {
          return startTask('qmconfig', Object.entries(error).map((entry) => entry.join(': ')).join());
        }
        if (typeof error === 'string') return reply(null, error.startsWith('Permission') ? 403 : 500, error);
        if (error) return reply(null, 400, 'Parameter verification failed.', error);
        return method === 'POST' ? startTask('qmconfig', 'OK') : reply(null);
      }
      if (match[3] === 'resize' && method === 'PUT') {
        const error = resizeDisk(mock, found, form);
        return error ? reply(null, error.startsWith('Permission') ? 403 : 500, error) : startTask('resize', 'OK');
      }
      if (match[3] === 'status/current') {
        if (found.returnsIn !== undefined && found.returnsIn-- === 0) {
          found.status = 'running';
          delete found.returnsIn;
        }
        return reply({ status: found.status });
      }
      const action = /^status\/(start|shutdown|stop|reboot)$/.exec(match[3]!)?.[1];
      if (method === 'POST' && action) {
        if (found.vmid === 102) {
          return reply(null, 403, 'Permission check failed (/vms/102, VM.PowerMgmt)');
        }
        const id = `UPID:${node}:0000:0000:0000:${action}:${found.vmid}:tester@pve:${tasks.size}`;
        const result =
          mock.failNextTask ||
          (action === 'start' && found.status === 'running' ? 'VM already running' : 'OK');
        mock.failNextTask = '';
        if (result === 'OK') {
          found.status = action === 'start' ? 'running' : 'stopped';
          // As on a real host, the task ends while the guest is still off.
          if (action === 'reboot') found.returnsIn = 3;
          if (action === 'start' || action === 'reboot') applyWaiting(mock, found);
          if (action !== 'start') {
            for (const { vmid, peer } of [...mock.screens, ...mock.terminals]) {
              if (vmid === found.vmid) peer.close();
            }
          }
        }
        tasks.set(id, { polls: 0, result });
        return reply(id);
      }
      return reply(null, 501, 'not implemented');
    });
  });

  const sockets = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '', 'https://mock');
    const allowed =
      request.headers.cookie === `PVEAuthCookie=${encodeURIComponent(TICKET)}` &&
      url.searchParams.get('port') === '5900' &&
      url.searchParams.get('vncticket') === 'PVEVNC:abc+/=';
    if (!allowed) return void socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
    sockets.handleUpgrade(request, socket, head, (peer) => {
      const node = /\/nodes\/([^/]+)\//.exec(url.pathname)?.[1] ?? '';
      const container = /\/lxc\/(\d+)\//.exec(url.pathname);
      if (container) {
        const terminal = { vmid: Number(container[1]), node, peer, typed: '', sizes: [] as string[] };
        mock.terminals.push(terminal);
        return serveTerminal(terminal);
      }
      const vmid = Number(/\/qemu\/(\d+)\//.exec(url.pathname)?.[1]);
      mock.screens.push({ vmid, node, peer });
      serveScreen(peer, vmid, mock);
    });
  });

  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, host, resolve));
  mock.target.port = (server.address() as AddressInfo).port;
  mock.pin = (await probeCertificate(mock.target)).certificate.fingerprint;
  return mock;
}
