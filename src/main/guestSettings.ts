import { VM_SYSTEMS, type BootDevice } from '../shared/edit.ts';
import type { DeviceKind, Guest, GuestSettings, Setting } from '../shared/types.ts';

/** One line of a guest's configuration, from GET {guest}/pending. */
export interface PendingItem {
  key: string;
  value?: string | number;
  /** The value after the next restart. */
  pending?: string | number;
  /** Not 0 if the next restart removes it. */
  delete?: number;
}

type Config = Map<string, string>;

/** A setting in words, with what it was made from, so that a change can be found. */
interface Described {
  id: string;
  kind: DeviceKind;
  label: string;
  value: string;
  raw: string;
}

const UNITS: Record<string, string> = { K: 'KiB', M: 'MiB', G: 'GiB', T: 'TiB' };
const BUSES: Record<string, string> = { scsi: 'SCSI', virtio: 'VirtIO', sata: 'SATA', ide: 'IDE' };
const DISPLAYS: Record<string, string> = {
  std: 'Standard VGA',
  cirrus: 'Cirrus',
  vmware: 'VMware compatible',
  virtio: 'VirtIO-GPU',
  'virtio-gl': 'VirtIO-GPU with OpenGL',
  none: 'None',
};
const SYSTEMS: Record<string, string> = {
  ...VM_SYSTEMS,
  alpine: 'Alpine Linux',
  archlinux: 'Arch Linux',
  centos: 'CentOS',
  debian: 'Debian',
  devuan: 'Devuan',
  fedora: 'Fedora',
  gentoo: 'Gentoo',
  nixos: 'NixOS',
  opensuse: 'openSUSE',
  ubuntu: 'Ubuntu',
  unmanaged: 'Not managed by Proxmox VE',
};
/** The order on screen. Within a kind, devices go by bus and number. */
const ORDER: DeviceKind[] = ['memory', 'processor', 'disk', 'cd', 'network', 'display', 'usb', 'pci', 'serial', 'sound', 'chip', 'unused'];

/** Splits "local-lvm:vm-101-disk-0,size=32G" into its first part and its named options. */
export function parse(text: string): { first: string; options: Map<string, string> } {
  const options = new Map<string, string>();
  let first = '';
  text.split(',').forEach((part, index) => {
    const split = part.indexOf('=');
    if (split > 0) options.set(part.slice(0, split), part.slice(split + 1));
    else if (index === 0) first = part;
  });
  return { first, options };
}

/** "32G" as "32 GiB". */
function size(text: string | undefined): string {
  const [, number, unit] = /^(\d+(?:\.\d+)?)([KMGT]?)$/.exec(text ?? '') ?? [];
  return number ? `${number} ${unit ? UNITS[unit] : 'bytes'}` : '';
}

/** Memory is given in MiB. */
function memory(mib: string): string {
  const number = Number(mib);
  if (!(number >= 1024)) return `${mib} MiB`;
  return `${Number((number / 1024).toFixed(2))} GiB`;
}

export const isOn = (value: string | undefined) => value === '1' || value === 'yes' || value === 'on';

function volume(text: string): string {
  const { first, options } = parse(text);
  const source = first || options.get('file') || options.get('volume') || '';
  const storage = /^([^:/]+):/.exec(source)?.[1];
  const room = size(options.get('size'));
  if (!storage) return [room, source].filter(Boolean).join(', ');
  return room ? `${room} on ${storage}` : `On ${storage}`;
}

function disc(text: string): string {
  const { first, options } = parse(text);
  const source = first || options.get('file') || '';
  if (source === 'none') return 'Empty';
  if (source === 'cdrom') return "The host's drive";
  return source.split(/[/:]/).pop() || source;
}

function adapter(text: string): string {
  const { options } = parse(text);
  const vlan = options.get('tag');
  const address = options.get('ip');
  return [
    options.get('bridge') ?? 'No bridge',
    vlan && `VLAN ${vlan}`,
    address && (address === 'dhcp' ? 'DHCP' : address),
    isOn(options.get('link_down')) && 'disconnected',
  ]
    .filter(Boolean)
    .join(', ');
}

function display(text: string): string {
  const { first, options } = parse(text);
  const type = first || options.get('type') || 'std';
  if (type.startsWith('serial')) return `Serial port ${type.slice(6)}`;
  const name = type.startsWith('qxl')
    ? type === 'qxl' ? 'SPICE' : `SPICE, ${type.slice(3)} screens`
    : (DISPLAYS[type] ?? type);
  return options.get('clipboard') === 'vnc' ? `${name}, clipboard sharing` : name;
}

/** A device that has its own line in the configuration, or null for anything else. */
function device(type: Guest['type'], key: string, raw: string): Described | null {
  const [, name = '', number = ''] = /^([a-z]+?)(\d*)$/.exec(key) ?? [];
  const as = (kind: DeviceKind, label: string, value: string) => ({ id: key, kind, label, value, raw });
  if (type === 'lxc') {
    if (key === 'rootfs') return as('disk', 'Root disk', volume(raw));
    if (name === 'mp') {
      const where = parse(raw).options.get('mp');
      return as('disk', `Mount point ${number}`, [volume(raw), where].filter(Boolean).join(', '));
    }
    if (name === 'net') return as('network', `Network (${parse(raw).options.get('name') ?? key})`, adapter(raw));
  } else {
    if (name in BUSES && number) {
      const label = `${BUSES[name]} ${number}`;
      if (parse(raw).options.get('media') !== 'cdrom') return as('disk', `Hard disk (${label})`, volume(raw));
      return raw.includes('cloudinit')
        ? as('cd', `Cloud-init drive (${label})`, volume(raw))
        : as('cd', `CD/DVD (${label})`, disc(raw));
    }
    if (name === 'net') return as('network', `Network adapter ${number}`, adapter(raw));
    if (key === 'efidisk0') return as('chip', 'EFI disk', volume(raw));
    if (key === 'tpmstate0') {
      const version = parse(raw).options.get('version')?.replace('v', '');
      return as('chip', 'TPM', [version && `Version ${version}`, volume(raw)].filter(Boolean).join(', '));
    }
    if (name === 'usb') {
      const { first, options } = parse(raw);
      const source = options.get('host') ?? options.get('mapping') ?? first;
      return as('usb', `USB device ${number}`, source === 'spice' ? 'SPICE' : source);
    }
    if (name === 'hostpci') {
      const { first, options } = parse(raw);
      return as('pci', `PCI device ${number}`, first || (options.get('host') ?? options.get('mapping') ?? ''));
    }
    if (name === 'serial') return as('serial', `Serial port ${number}`, raw === 'socket' ? 'Socket' : raw);
    if (key === 'audio') return as('sound', 'Sound card', parse(raw).options.get('device') ?? raw);
  }
  if (name === 'unused') return as('unused', `Unused disk ${number}`, volume(raw));
  return null;
}

/** What the screens call a device, such as "CD/DVD (IDE 2)". */
export function labelDevice(type: Guest['type'], key: string, raw: string): string {
  return device(type, key, raw)?.label ?? key;
}

/** What a virtual machine can start from, and the order in which it tries. */
export function readBoot(config: Config): { order: string[]; devices: BootDevice[] } {
  const keys = [...config.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const drives = keys.filter((key) => /^(ide|sata|scsi|virtio)\d+$/.test(key));
  const isDisc = (key: string) => parse(config.get(key)!).options.get('media') === 'cdrom';
  const disks = drives.filter((key) => !isDisc(key));
  // Nothing can start from a cloud-init drive.
  const discs = drives.filter((key) => isDisc(key) && !config.get(key)!.includes('cloudinit'));
  const adapters = keys.filter((key) => /^net\d+$/.test(key));

  const { first, options } = parse(config.get('boot') ?? '');
  const listed = options.get('order')?.split(';');
  // The older way names kinds of devices: c for one disk, d for CD/DVD drives and n for the network.
  const kinds = options.get('legacy') ?? (first || 'cdn');
  const disk = config.get('bootdisk') ?? disks[0];
  const older: Record<string, string[]> = { c: disk ? [disk] : [], d: discs, n: adapters };
  const order = [...new Set(listed ?? [...kinds].flatMap((kind) => older[kind] ?? []))].filter((key) => config.has(key));

  // USB and PCI devices are offered only if someone has put them in the order already.
  const all = new Set([...disks, ...discs, ...adapters, ...order]);
  return { order, devices: [...all].map((id) => ({ id, label: labelDevice('qemu', id, config.get(id)!) })) };
}

const OPTION_LABELS: Record<string, string> = {
  boot: 'Boot order',
  tags: 'Tags',
  memory: 'Memory',
  balloon: 'Memory',
  cores: 'Processors',
  sockets: 'Processors',
  agent: 'Guest agent',
  vga: 'Display',
  ostype: 'Operating system',
  swap: 'Swap',
  nameserver: 'DNS servers',
  searchdomain: 'Search domains',
};

/** What the screens call a line of a guest's configuration. */
export function labelSetting(type: Guest['type'], key: string, raw: string): string {
  return OPTION_LABELS[key] ?? labelDevice(type, key, raw);
}

function describeDevices(type: Guest['type'], config: Config): Described[] {
  const pick = (...keys: string[]) => keys.map((key) => config.get(key) ?? '').join('|');
  const list: Described[] = [];

  const { first, options } = parse(config.get('memory') ?? '512');
  const room = memory(first || (options.get('current') ?? '512'));
  const least = config.get('balloon');
  list.push({
    id: 'memory',
    kind: 'memory',
    label: 'Memory',
    value: least && least !== '0' && memory(least) !== room ? `${room}, at least ${memory(least)}` : room,
    raw: pick('memory', 'balloon'),
  });

  const cores = Number(config.get('cores') ?? (type === 'lxc' ? 0 : 1));
  const sockets = Number(config.get('sockets') ?? 1);
  const total = cores * sockets;
  list.push({
    id: 'processor',
    kind: 'processor',
    label: 'Processors',
    value: total === 0 ? 'All of the host' : sockets > 1 ? `${total} (${sockets} sockets)` : String(total),
    raw: pick('cores', 'sockets', 'vcpus', 'cpu', 'cpulimit', 'cpuunits', 'numa'),
  });

  if (type === 'lxc') {
    const swap = config.get('swap') ?? '512';
    list.push({ id: 'swap', kind: 'memory', label: 'Swap', value: swap === '0' ? 'None' : memory(swap), raw: swap });
  } else {
    list.push({ id: 'display', kind: 'display', label: 'Display', value: display(config.get('vga') ?? 'std'), raw: pick('vga') });
  }

  // "audio0" is the only sound card, so it goes without a number.
  for (const [key, raw] of config) {
    const found = device(type, key === 'audio0' ? 'audio' : key, raw);
    if (found) list.push(found);
  }
  return list.sort(
    (a, b) =>
      ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
      // The disk a container starts from goes before its mount points.
      Number(b.id === 'rootfs') - Number(a.id === 'rootfs') ||
      a.id.localeCompare(b.id, 'en', { numeric: true }),
  );
}

function describeOptions(type: Guest['type'], config: Config): Described[] {
  const list: Described[] = [];
  const add = (id: string, label: string, value: string) => {
    if (value) list.push({ id, kind: 'chip', label, value, raw: config.get(id) ?? '' });
  };
  const system = config.get('ostype') ?? '';
  add('ostype', 'Operating system', SYSTEMS[system] ?? system);
  if (type === 'qemu') {
    add('bios', 'Firmware', config.get('bios') === 'ovmf' ? 'UEFI' : 'BIOS');
    add('machine', 'Machine', config.get('machine') ?? '');
    const { order, devices } = readBoot(config);
    add('boot', 'Boot order', order.map((id) => devices.find((item) => item.id === id)!.label).join(', '));
    add('agent', 'Guest agent', isOn(parse(config.get('agent') ?? '').first || parse(config.get('agent') ?? '').options.get('enabled')) ? 'On' : 'Off');
  } else {
    add('hostname', 'Host name', config.get('hostname') ?? '');
    add('nameserver', 'DNS servers', config.get('nameserver') ?? '');
    add('searchdomain', 'Search domains', config.get('searchdomain') ?? '');
    add('unprivileged', 'Unprivileged', isOn(config.get('unprivileged')) ? 'Yes' : 'No');
  }
  add('onboot', 'Start at boot', isOn(config.get('onboot')) ? 'Yes' : 'No');
  add('protection', 'Protection', isOn(config.get('protection')) ? 'On' : 'Off');
  add('parent', 'Snapshot', config.get('parent') ?? '');
  return list;
}

/** Puts the settings of now beside those after a restart. */
function compare(now: Described[], next: Described[]): Setting[] {
  const later = new Map(next.map((item) => [item.id, item]));
  const settings = now.map(({ id, kind, label, value, raw }): Setting => {
    const change = later.get(id);
    later.delete(id);
    if (!change) return { id, kind, label, value, pending: 'Removed' };
    if (change.raw === raw) return { id, kind, label, value };
    // Some options are not shown, so the words can be the same.
    return { id, kind, label, value, pending: change.value === value ? 'Other options change' : change.value };
  });
  for (const { id, kind, label, value } of later.values()) {
    settings.push({ id, kind, label, value: 'Not there yet', pending: value });
  }
  return settings;
}

/**
 * Turns a guest's configuration into what the screen shows. Everything else stays in this
 * process, such as cloud-init passwords and SSH keys.
 */
export function describeSettings(type: Guest['type'], items: PendingItem[]): GuestSettings {
  const now: Config = new Map();
  const next: Config = new Map();
  for (const { key, value, pending, delete: removed } of items) {
    if (value !== undefined) now.set(key, String(value));
    if (pending !== undefined) next.set(key, String(pending));
    else if (value !== undefined && !removed) next.set(key, String(value));
  }
  const made = Number(parse(next.get('meta') ?? '').options.get('ctime'));
  return {
    devices: compare(describeDevices(type, now), describeDevices(type, next)),
    options: compare(describeOptions(type, now), describeOptions(type, next)),
    notes: (now.get('description') ?? '').trim(),
    created: made > 0 ? made * 1000 : null,
  };
}
