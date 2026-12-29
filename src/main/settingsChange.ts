/**
 * Turns the choices in the settings window into a request to the host. Everything from the window
 * is checked here, because a comma in the wrong place could add an option nobody chose.
 */
import { isIPv4, isIPv6 } from 'node:net';
import {
  VM_SYSTEMS,
  type Addresses,
  type DiskFolder,
  type EditableDisk,
  type EditableSettings,
  type SettingsChange,
  type UnusedDisk,
} from '../shared/edit.ts';
import type { Guest } from '../shared/types.ts';
import { isOn, labelDevice, parse, readBoot } from './guestSettings.ts';

/** GET {guest}/config: the values after a restart, and the digest of the configuration. */
export type ConfigReply = Record<string, unknown>;

const MIN_MEMORY = 16;
const MAX_NOTES = 8192;
const HOST_NAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;
/** As Proxmox VE has it. */
const TAG = /^[a-z0-9_][a-z0-9_.+-]*$/i;
const BRIDGE = /^[a-z][\w.-]*$/i;
/** A file on a storage. No commas, because they separate options. */
export const ISO_IMAGE = /^[a-z][\w.-]*:iso\/[^,\p{Cc}]+$/iu;

const MAX_MEMORY = 4_194_304;
/** In GiB. */
const MAX_DISK = 131_072;
/** How many disks fit on each bus of a virtual machine. */
const BUS_SLOTS = { scsi: 31, virtio: 16, sata: 6, ide: 4 } as const;
const MOUNT_POINTS = 256;
const STORAGE = /^[a-z][\w.-]*$/i;
/** A folder in a container, without "." or ".." parts. Commas separate options. */
const FOLDER = /^(\/(?!\.{1,2}(\/|$))[^/,\s\p{Cc}]+)+$/u;
const UNITS_IN_GIB: Record<string, number> = { '': 1024 ** -3, K: 1024 ** -2, M: 1 / 1024, G: 1, T: 1024 };

const text = (config: ConfigReply, key: string) => String(config[key] ?? '');

/** Memory is written as "4096" or "current=4096". */
function memoryOf(config: ConfigReply): number {
  const { first, options } = parse(text(config, 'memory') || '512');
  return Number(first || options.get('current'));
}

function agentIsOn(value: string): boolean {
  const { first, options } = parse(value);
  return isOn(first || options.get('enabled'));
}

/** A CD/DVD drive's image, or null for any other device. */
function imageOf(key: string, value: string): string | null {
  if (!/^(ide|sata|scsi)\d+$/.test(key)) return null;
  const { first, options } = parse(value);
  // A cloud-init drive looks like a CD/DVD drive, but the host fills it.
  if (options.get('media') !== 'cdrom' || value.includes('cloudinit')) return null;
  return first || (options.get('file') ?? 'none');
}

/** Whether consoles can share the clipboard. Null if the display cannot do it, as the host sees it. */
function clipboardOf(config: ConfigReply): boolean | null {
  const { first, options } = parse(text(config, 'vga'));
  const display = first || (options.get('type') ?? 'std');
  if (!/^(std|cirrus|vmware|virtio|qxl)/.test(display)) return null;
  return options.get('clipboard') === 'vnc';
}

const volumeOf = (value: string): string => {
  const { first, options } = parse(value);
  return first || (options.get('file') ?? options.get('volume') ?? '');
};

/** A disk that the host can enlarge, or null for anything else. */
function diskOf(type: Guest['type'], key: string, value: string): Omit<EditableDisk, 'starts'> | null {
  if (!(type === 'lxc' ? /^(rootfs|mp\d+)$/ : /^(ide|sata|scsi|virtio)\d+$/).test(key)) return null;
  const { options } = parse(value);
  if (options.get('media') === 'cdrom') return null;
  const volume = volumeOf(value);
  const storage = /^([^:/]+):/.exec(volume)?.[1];
  const [, number, unit = ''] = /^(\d+(?:\.\d+)?)([KMGT]?)$/.exec(options.get('size') ?? '') ?? [];
  if (!storage || !number) return null;
  return { id: key, label: labelDevice(type, key, value), storage, volume, size: Number(number) * UNITS_IN_GIB[unit]! };
}

/** Where each part of an adapter's addresses is kept. */
const ADDRESS_OPTIONS = { ipv4: 'ip', gateway4: 'gw', ipv6: 'ip6', gateway6: 'gw6' } as const;

export function readEditable(type: Guest['type'], config: ConfigReply): EditableSettings {
  const container = type === 'lxc';
  const digest = text(config, 'digest');
  if (!digest) throw new Error('The host did not say which version of the settings this is.');
  const least = Number(config.balloon ?? 0);
  const keys = Object.keys(config).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const disks = keys.flatMap((id) => diskOf(type, id, text(config, id)) ?? []);
  const boot = container ? null : readBoot(new Map(keys.map((key) => [key, text(config, key)])));
  const starting = boot?.order ?? ['rootfs'];
  const used = new Set(keys.filter((id) => !/^unused\d+$/.test(id)).map((id) => volumeOf(text(config, id))));
  return {
    type,
    digest,
    memory: memoryOf(config),
    leastMemory: !container && least > 0 ? least : null,
    swap: container ? Number(config.swap ?? 512) : null,
    sockets: container ? null : Number(config.sockets ?? 1),
    cores: container && config.cores === undefined ? null : Number(config.cores ?? 1),
    disks: disks
      .map((disk) => ({ ...disk, starts: starting.includes(disk.id) }))
      // The disk a container starts from goes first.
      .sort((a, b) => Number(b.id === 'rootfs') - Number(a.id === 'rootfs')),
    unused: keys.flatMap((id): UnusedDisk[] => {
      const volume = /^unused\d+$/.test(id) ? volumeOf(text(config, id)) : '';
      const storage = /^([^:/]+):/.exec(volume)?.[1];
      // One that has been attached again can stay in this list until a restart.
      if (!storage || used.has(volume)) return [];
      return [{ id, label: labelDevice(type, id, text(config, id)), storage, volume }];
    }),
    drives: keys.flatMap((id) => {
      const image = container ? null : imageOf(id, text(config, id));
      return image === null ? [] : [{ id, label: labelDevice('qemu', id, text(config, id)), image }];
    }),
    adapters: keys.filter((id) => /^net\d+$/.test(id)).map((id) => {
      const { options } = parse(text(config, id));
      const vlan = options.get('tag');
      return {
        id,
        label: labelDevice(type, id, text(config, id)),
        bridge: options.get('bridge') ?? '',
        vlan: vlan ? Number(vlan) : null,
        connected: !isOn(options.get('link_down')),
        ...(container && {
          addresses: {
            ipv4: options.get('ip') ?? '',
            gateway4: options.get('gw') ?? '',
            ipv6: options.get('ip6') ?? '',
            gateway6: options.get('gw6') ?? '',
          },
        }),
      };
    }),
    bootDevices: boot?.devices ?? [],
    bootOrder: boot?.order ?? null,
    name: text(config, container ? 'hostname' : 'name'),
    tags: text(config, 'tags').split(/[;, ]+/).filter(Boolean).join(' '),
    system: container ? null : text(config, 'ostype') || 'other',
    startAtBoot: isOn(text(config, 'onboot')),
    guestAgent: container ? null : agentIsOn(text(config, 'agent')),
    clipboard: container ? null : clipboardOf(config),
    dnsServers: container ? text(config, 'nameserver') : null,
    searchDomains: container ? text(config, 'searchdomain') : null,
    protection: isOn(text(config, 'protection')),
    notes: text(config, 'description'),
  };
}

/** Sets one option in "virtio=02:00:00:00:00:01,bridge=vmbr0", or removes it, and keeps the rest. */
function withOption(value: string, name: string, setting: string | null): string {
  const parts = value.split(',');
  const index = parts.findIndex((part) => part.startsWith(`${name}=`));
  if (setting === null) return index < 0 ? value : parts.toSpliced(index, 1).join(',');
  const option = `${name}=${setting}`;
  return (index < 0 ? [...parts, option] : parts.with(index, option)).join(',');
}

function wholeNumber(value: unknown, least: number, most: number, what: string): number {
  if (typeof value === 'number' && Number.isInteger(value) && value >= least && value <= most) {
    return value;
  }
  throw new Error(`${what} must be a whole number from ${least} to ${most}.`);
}

/** Checks a fixed address, such as "192.0.2.10/24". Proxmox VE takes no prefix below 8. */
function checkAddress(value: string, version: 4 | 6): void {
  const [address = '', prefix = '', ...more] = value.split('/');
  const right = version === 4 ? isIPv4(address) : isIPv6(address) && !address.includes('%');
  const most = version === 4 ? 32 : 128;
  if (right && /^\d{1,3}$/.test(prefix) && Number(prefix) >= 8 && Number(prefix) <= most && !more.length) return;
  throw new Error(
    `Enter an IPv${version} address with its prefix length, such as ${version === 4 ? '192.0.2.10/24' : '2001:db8::10/64'}.`,
  );
}

/** Puts new addresses into an adapter's line. A gateway stays only beside a fixed address. */
function withAddresses(value: string, now: Addresses, change: Partial<Addresses>): string {
  let line = value;
  for (const version of [4, 6] as const) {
    const [addressKey, gatewayKey] = [`ipv${version}`, `gateway${version}`] as const;
    if (change[addressKey] === undefined && change[gatewayKey] === undefined) continue;
    const address = String(change[addressKey] ?? now[addressKey]).trim();
    const words = version === 4 ? ['', 'dhcp', 'manual'] : ['', 'dhcp', 'manual', 'auto'];
    const fixed = !words.includes(address);
    if (fixed) checkAddress(address, version);
    const gateway = fixed ? String(change[gatewayKey] ?? now[gatewayKey]).trim() : '';
    if (gateway && !(version === 4 ? isIPv4(gateway) : isIPv6(gateway) && !gateway.includes('%'))) {
      throw new Error(`The IPv${version} gateway is not an IPv${version} address.`);
    }
    line = withOption(line, ADDRESS_OPTIONS[addressKey], address || null);
    line = withOption(line, ADDRESS_OPTIONS[gatewayKey], gateway || null);
  }
  return line;
}

/** Splits a list that people may type with commas or spaces, and checks each part. */
function checkedList(value: string, isRight: (part: string) => boolean, problem: string): string {
  const parts = value.split(/[\s,;]+/).filter(Boolean);
  if (!parts.every(isRight)) throw new Error(problem);
  return parts.join(' ');
}

/** The disks to enlarge, with their new sizes as the host writes them. */
export function buildResizes(
  type: Guest['type'],
  config: ConfigReply,
  change: SettingsChange,
): { disk: string; size: string }[] {
  const { disks } = readEditable(type, config);
  return Object.entries(change.disks ?? {}).flatMap(([id, size]) => {
    if (change.detach?.[id] !== undefined) return [];
    const disk = disks.find((item) => item.id === id);
    if (!disk) throw new Error('That disk is no longer there, or it cannot be enlarged.');
    if (size === disk.size) return [];
    wholeNumber(size, 1, MAX_DISK, `The size of "${disk.label}" in GiB`);
    if (size < disk.size) {
      throw new Error(`"${disk.label}" can't be made smaller. It has ${Number(disk.size.toFixed(2))} GiB now.`);
    }
    // The whole size, not the difference, so that sending it twice does no harm.
    return [{ disk: id, size: `${size}G` }];
  });
}

/**
 * Finds the first free place for a disk, and completes its line. `source` is a volume, or a
 * storage and a size. `taken` has every name in use, with those that wait for a restart.
 */
function placeDisk(
  type: Guest['type'],
  config: ConfigReply,
  source: string,
  { path, backup }: DiskFolder,
  taken: string[],
): [string, string] {
  const free = (name: string, slots: number) => {
    const used = new Set([...taken, ...Object.keys(config)]);
    const slot = Array.from({ length: slots }, (_, number) => `${name}${number}`).find((key) => !used.has(key));
    if (!slot) throw new Error('There is no room for another disk.');
    return slot;
  };
  if (type === 'lxc') {
    const folder = String(path ?? '').trim().replace(/(?<=.)\/+$/, '');
    if (!FOLDER.test(folder)) {
      throw new Error('Enter the folder where the disk appears in the container, such as "/data". It cannot have spaces or commas.');
    }
    const same = Object.keys(config).some(
      (key) => /^mp\d+$/.test(key) && parse(text(config, key)).options.get('mp')?.replace(/\/+$/, '') === folder,
    );
    if (same) throw new Error(`Another disk already appears at ${folder}.`);
    return [free('mp', MOUNT_POINTS), `${source},mp=${folder}${backup === false ? '' : ',backup=1'}`];
  }
  // The guest already has a driver for the kind of disk it uses now.
  const first = readEditable(type, config).disks[0]?.id.replace(/\d+$/, '') as keyof typeof BUS_SLOTS | undefined;
  const bus = first ?? 'scsi';
  const thread = bus === 'scsi' && text(config, 'scsihw') === 'virtio-scsi-single' ? ',iothread=1' : '';
  return [free(bus, BUS_SLOTS[bus]), source + thread];
}

/** Finds a disk that the user chose, and makes sure that it is still the same one. */
function sameDisk<T extends { id: string; volume: string }>(disks: T[], id: string, volume: unknown): T {
  const disk = disks.find((item) => item.id === id);
  if (!disk || disk.volume !== volume) {
    throw new Error('That disk is no longer there, so nothing was changed. Close this window and open it again.');
  }
  return disk;
}

/**
 * Works out what to send, apart from new sizes of disks. Holds only options whose value is new, and is empty if none is.
 * "delete" names the options to remove, as the host expects.
 */
export function buildChange(
  type: Guest['type'],
  config: ConfigReply,
  change: SettingsChange,
  taken: string[] = [],
): Record<string, string> {
  const now = readEditable(type, config);
  const form: Record<string, string> = {};
  const removed: string[] = [];
  // A part that this kind of guest does not have is null.
  for (const key of ['swap', 'sockets', 'system', 'guestAgent', 'clipboard', 'bootOrder', 'dnsServers', 'searchDomains'] as const) {
    if (change[key] !== undefined && now[key] === null) throw new Error('This guest has no such setting.');
  }
  if (change.leastMemory !== undefined && type === 'lxc') throw new Error('This guest has no such setting.');

  const memory = change.memory === undefined
    ? now.memory
    : wholeNumber(change.memory, MIN_MEMORY, MAX_MEMORY, 'Memory');
  const least = change.leastMemory === undefined
    ? now.leastMemory
    : wholeNumber(change.leastMemory, MIN_MEMORY, MAX_MEMORY, 'The least memory');
  if (memory !== now.memory) form.memory = String(memory);
  if (least !== now.leastMemory) form.balloon = String(least);
  if ((form.memory || form.balloon) && least !== null && least > memory) {
    throw new Error(`The least memory (${least} MiB) can't be more than the memory (${memory} MiB).`);
  }

  if (change.swap !== undefined) {
    const swap = wholeNumber(change.swap, 0, MAX_MEMORY, 'Swap');
    if (swap !== now.swap) form.swap = String(swap);
  }

  const sockets = change.sockets === undefined ? now.sockets : wholeNumber(change.sockets, 1, 16, 'Sockets');
  // Only a container can go without a number, to use all of the host's.
  const all = type === 'lxc' && change.cores === null;
  const cores =
    change.cores === undefined ? now.cores : all ? null : wholeNumber(change.cores, 1, 1024, 'Cores');
  if (sockets !== now.sockets) form.sockets = String(sockets);
  if (cores !== now.cores) {
    if (cores === null) removed.push('cores');
    else form.cores = String(cores);
  }
  // The host would save this, but then refuse to start the virtual machine.
  const inUse = Number(config.vcpus ?? 0);
  if ((form.sockets || form.cores) && inUse > (sockets ?? 1) * (cores ?? 1)) {
    throw new Error(
      `This virtual machine is set to use ${inUse} processors at the start, so it needs at least that many. To use fewer, change "VCPUs" in Proxmox VE first.`,
    );
  }

  // Each disk that finds a place takes it from the next one.
  const place = (source: string, folder: DiskFolder) => {
    const [slot, line] = placeDisk(type, { ...config, ...form }, source, folder, taken);
    form[slot] = line;
  };
  if (change.newDisk) {
    const { storage, size, ...folder } = change.newDisk;
    if (!STORAGE.test(String(storage))) throw new Error('Choose a storage for the new disk.');
    place(`${storage}:${wholeNumber(size, 1, MAX_DISK, 'The size of the new disk in GiB')}`, folder);
  }
  for (const [id, { volume, ...folder }] of Object.entries(change.attach ?? {})) {
    if (change.destroy?.[id] !== undefined) throw new Error('A disk cannot be attached and deleted at once.');
    place(sameDisk(now.unused, id, volume).volume, folder);
  }
  for (const [id, volume] of Object.entries(change.detach ?? {})) {
    const disk = sameDisk(now.disks, id, volume);
    if (disk.starts) {
      const advice = type === 'lxc' ? '' : ' Take it out of the boot order and save first.';
      throw new Error(`The guest starts from "${disk.label}", so it can't be detached.${advice}`);
    }
    removed.push(id);
  }
  for (const [id, volume] of Object.entries(change.destroy ?? {})) {
    removed.push(sameDisk(now.unused, id, volume).id);
  }

  for (const [id, image] of Object.entries(change.drives ?? {})) {
    const drive = now.drives.find((item) => item.id === id);
    if (!drive) throw new Error('That CD/DVD drive is no longer there.');
    if (image === drive.image) continue;
    if (image !== 'none' && !ISO_IMAGE.test(image)) throw new Error('That is not an ISO image.');
    form[id] = `${image},media=cdrom`;
  }

  for (const [id, { bridge, vlan, connected, addresses }] of Object.entries(change.adapters ?? {})) {
    const adapter = now.adapters.find((item) => item.id === id);
    if (!adapter) throw new Error('That network adapter is no longer there.');
    const before = text(config, id);
    let value = before;
    if (bridge !== undefined) {
      if (!BRIDGE.test(bridge)) throw new Error('Choose a bridge.');
      value = withOption(value, 'bridge', bridge);
    }
    if (vlan !== undefined) {
      value = withOption(value, 'tag', vlan === null ? null : String(wholeNumber(vlan, 1, 4094, 'The VLAN')));
    }
    if (connected !== undefined) value = withOption(value, 'link_down', connected ? null : '1');
    if (addresses !== undefined) {
      if (!adapter.addresses) throw new Error('This guest has no such setting.');
      value = withAddresses(value, adapter.addresses, addresses);
    }
    if (value !== before) form[id] = value;
  }

  if (change.bootOrder && change.bootOrder.join() !== now.bootOrder?.join()) {
    const order = change.bootOrder;
    if (order.length === 0) throw new Error('Choose at least one device to start from.');
    const known = order.every((id) => now.bootDevices.some((device) => device.id === id));
    if (!known || new Set(order).size < order.length || order.some((id) => change.detach?.[id] !== undefined)) {
      throw new Error('A device in the boot order is no longer there. Close this window and open it again.');
    }
    form.boot = `order=${order.join(';')}`;
  }

  if (change.name !== undefined && change.name !== now.name) {
    if (!HOST_NAME.test(change.name)) {
      throw new Error('The name can have letters, numbers, hyphens and dots only, such as "web-01".');
    }
    form[type === 'lxc' ? 'hostname' : 'name'] = change.name;
  }
  if (change.system !== undefined && change.system !== now.system) {
    if (!Object.hasOwn(VM_SYSTEMS, String(change.system))) throw new Error('Choose an operating system.');
    form.ostype = String(change.system);
  }
  const flag = (on: boolean) => (on ? '1' : '0');
  if (change.startAtBoot !== undefined && change.startAtBoot !== now.startAtBoot) {
    form.onboot = flag(change.startAtBoot);
  }
  if (change.protection !== undefined && change.protection !== now.protection) {
    form.protection = flag(change.protection);
  }
  if (change.guestAgent !== undefined && change.guestAgent !== now.guestAgent) {
    const [first = '', ...others] = text(config, 'agent').split(',');
    // Written as "1,fstrim_cloned_disks=1" or "enabled=1,...". The other options stay.
    const rest = first === '' || /^(enabled=)?\w+$/.test(first) ? others : [first, ...others];
    form.agent = [flag(change.guestAgent === true), ...rest.filter((part) => !part.startsWith('enabled='))].join(',');
  }
  if (change.clipboard !== undefined && change.clipboard !== now.clipboard) {
    const before = text(config, 'vga');
    const value = before
      ? withOption(before, 'clipboard', change.clipboard === true ? 'vnc' : null)
      : 'clipboard=vnc';
    if (value) form.vga = value;
    else removed.push('vga');
  }
  const lists = [
    ['nameserver', change.dnsServers, now.dnsServers, (part: string) => isIPv4(part) || isIPv6(part), 'Enter DNS servers as IP addresses, separated by spaces.'],
    ['searchdomain', change.searchDomains, now.searchDomains, (part: string) => HOST_NAME.test(part), 'Enter search domains such as "example.com", separated by spaces.'],
  ] as const;
  for (const [key, value, before, isRight, problem] of lists) {
    if (value === undefined || value === before) continue;
    const list = checkedList(String(value), isRight, problem);
    if (list) form[key] = list;
    else if (before) removed.push(key);
  }
  if (change.tags !== undefined && change.tags !== now.tags) {
    const tags = checkedList(
      change.tags,
      (part) => TAG.test(part),
      'A tag can have letters, numbers, and the signs _ - + . only. It must start with a letter, a number or _.',
    ).replaceAll(' ', ';');
    if (tags && tags !== now.tags.replaceAll(' ', ';')) form.tags = tags;
    else if (!tags && now.tags) removed.push('tags');
  }
  if (change.notes !== undefined && change.notes !== now.notes) {
    if (change.notes.length > MAX_NOTES) {
      throw new Error(`The notes are too long. The most is ${MAX_NOTES} characters.`);
    }
    if (change.notes) form.description = change.notes;
    else removed.push('description');
  }
  if (removed.length > 0) form.delete = removed.join(',');
  return form;
}
