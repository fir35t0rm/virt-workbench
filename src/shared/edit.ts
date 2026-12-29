/** What the settings window can change, and what each part needs. */

/** The privilege that Proxmox VE asks for, by part of the window. */
export const EDIT_PRIVILEGES = {
  memory: 'VM.Config.Memory',
  processor: 'VM.Config.CPU',
  disk: 'VM.Config.Disk',
  cd: 'VM.Config.CDROM',
  network: 'VM.Config.Network',
  display: 'VM.Config.HWType',
  options: 'VM.Config.Options',
} as const;

export type EditPart = keyof typeof EDIT_PRIVILEGES;

/** The operating systems a virtual machine can be set to. */
export const VM_SYSTEMS: Record<string, string> = {
  l26: 'Linux 2.6 or later',
  l24: 'Linux 2.4',
  win11: 'Windows 11, 2022 or 2025',
  win10: 'Windows 10, 2016 or 2019',
  win8: 'Windows 8 or 2012',
  win7: 'Windows 7 or 2008 R2',
  w2k8: 'Windows 2008',
  wvista: 'Windows Vista',
  w2k3: 'Windows 2003',
  wxp: 'Windows XP',
  w2k: 'Windows 2000',
  solaris: 'Solaris',
  other: 'Other',
};

export interface EditableDisk {
  id: string;
  label: string;
  storage: string;
  /** Its name on the storage, such as "local-lvm:vm-101-disk-1". */
  volume: string;
  /** In GiB. */
  size: number;
  /** The guest starts from it, so it can't be detached here. */
  starts: boolean;
}

/** A disk that was detached. The guest does not use it, but its data is still on the storage. */
export interface UnusedDisk {
  id: string;
  label: string;
  storage: string;
  volume: string;
}

/** A device that a virtual machine can start from. */
export interface BootDevice {
  id: string;
  label: string;
}

/** Containers only: the folder a disk appears as, and whether backups include it. */
export interface DiskFolder {
  path?: string;
  backup?: boolean;
}

/** An unused disk to attach again. */
export interface AttachDisk extends DiskFolder {
  volume: string;
}

/** A disk to add. */
export interface NewDisk extends DiskFolder {
  storage: string;
  /** In GiB. */
  size: number;
}

export interface EditableDrive {
  /** Its name in the configuration, such as "ide2". */
  id: string;
  label: string;
  /** An image such as "local:iso/debian.iso", "none" when empty, or "cdrom" for the host's drive. */
  image: string;
}

export interface EditableAdapter {
  id: string;
  label: string;
  bridge: string;
  /** Null without a VLAN. */
  vlan: number | null;
  connected: boolean;
  /** Containers only, because a virtual machine sets its own addresses. */
  addresses?: Addresses;
}

/** Empty where nothing is set. */
export interface Addresses {
  /** "dhcp", "manual", or an address such as "192.0.2.10/24". */
  ipv4: string;
  gateway4: string;
  /** The same as for IPv4, or "auto" for SLAAC. */
  ipv6: string;
  gateway6: string;
}

/** Stands for a fixed address that the user has chosen to set, but not entered yet. */
export const NO_ADDRESS_YET = 'static';

/** A guest's settings as they will be after a restart, for the settings window. */
export interface EditableSettings {
  type: 'qemu' | 'lxc';
  /** Changes whenever the configuration does, so that nobody else's change is overwritten. */
  digest: string;
  /** In MiB. */
  memory: number;
  /** The least memory in MiB, or null if it has not been set. Virtual machines only. */
  leastMemory: number | null;
  /** In MiB. Null for a virtual machine. */
  swap: number | null;
  /** Null for a container. */
  sockets: number | null;
  /** Null for a container that may use all of the host's. */
  cores: number | null;
  /** Disks that can be enlarged. Leaves out folders of the host, and disks passed through whole. */
  disks: EditableDisk[];
  unused: UnusedDisk[];
  drives: EditableDrive[];
  adapters: EditableAdapter[];
  /** Empty for a container. */
  bootDevices: BootDevice[];
  /** The devices that a virtual machine tries to start from, first one first. Null for a container. */
  bootOrder: string[] | null;
  name: string;
  /** Separated by spaces. */
  tags: string;
  /** Null for a container, where it comes from its template. */
  system: string | null;
  startAtBoot: boolean;
  /** Null for a container. */
  guestAgent: boolean | null;
  /**
   * Whether the VM is set up to share its clipboard with VNC consoles. Null for a container, or for a
   * VM without a screen that can do it.
   */
  clipboard: boolean | null;
  /** Separated by spaces, and empty to use the host's. Null for a virtual machine. */
  dnsServers: string | null;
  searchDomains: string | null;
  protection: boolean;
  notes: string;
}

export interface StorageChoice {
  id: string;
  /** In bytes, or null if the host does not say. */
  free: number | null;
}

/** What the drives and adapters can be set to. Holds only what the account may see. */
export interface EditChoices {
  /** Where the account may put this guest's disks. */
  storages: StorageChoice[];
  bridges: string[];
  images: string[];
}

/** Only what the user changed. */
export interface SettingsChange
  extends Partial<Omit<EditableSettings, 'type' | 'digest' | 'disks' | 'unused' | 'drives' | 'adapters' | 'bootDevices'>> {
  /** The new size in GiB, by disk. */
  disks?: Record<string, number>;
  newDisk?: NewDisk;
  /**
   * The next three go by the disk's name in the configuration. Unused disks are numbered, and a
   * number can be used again, so the volume says which disk was meant.
   */
  detach?: Record<string, string>;
  attach?: Record<string, AttachDisk>;
  /** Deletes the disk and its data for good. */
  destroy?: Record<string, string>;
  /** The new image, by drive. */
  drives?: Record<string, string>;
  adapters?: Record<string, AdapterChange>;
}

export interface AdapterChange extends Partial<Pick<EditableAdapter, 'bridge' | 'vlan' | 'connected'>> {
  addresses?: Partial<Addresses>;
}
